import { buildChatToolCall } from '../services/chat/chat-message-tools.js';
import { applyReactionChange, isReactableEmoji, viewerHasReacted } from '../services/chat/chat-reactions.js';
import { ChatEditSession } from '../services/chat/chat-edit-session.js';
import { ChatEmojiPicker } from '../services/chat/chat-emoji-picker.js';
import { confirmDeleteMessage } from '../services/chat/chat-delete-dialog.js';
import { truncatePreview } from '../services/chat/chat-reply.js';
import { canDeleteEntry, canEditEntry, canReactToEntry, canReplyToEntry } from '../services/chat/chat-message-rules.js';
import { isLocalEntry } from '../services/chat/chat-send-queue.js';

/**
 * Edit, delete, react and reply for chat messages. Tool results are applied through
 * `upsertChatMessage`; nothing here publishes to LiveKit, because the server broadcasts a
 * reload hint after every change. A local entry (`localState`: a send that the server has not
 * confirmed) has no server id yet, so it takes no edit, delete, reaction or reply.
 */
export class ChatMessageController {
    constructor(options = {}) {
        this.runTool = options.runTool;
        this.isGuestSession = options.isGuestSession || (() => false);
        this.getState = options.getState || (() => ({}));
        this.getSelectedMeeting = options.getSelectedMeeting || (() => null);
        this.getSession = options.getSession || (() => null);
        this.upsertChatMessage = options.upsertChatMessage || (() => {});
        this.renderFeedLists = options.renderFeedLists || (() => {});
        this.setError = options.setError || console.error;
        this.getFeedNode = options.getFeedNode || (() => null);
        this.confirmDelete = options.confirmDelete || ((entry) => confirmDeleteMessage({ host: this.elements.popoverHost, entry }));
        this.elements = {};
        this.replyTarget = null;
        this.pending = new Set();
        this.picker = null;
        this.editSession = new ChatEditSession({
            onSave: (id, text) => this.commitEdit(id, text),
            onEnd: () => {
                this.renderFeedLists();
                this.elements.chatInput?.focus?.();
            },
            onError: (message) => this.setError(message)
        });
    }

    setElements(elements = {}) {
        this.picker?.close();
        this.picker = null;
        this.editSession.end();
        this.elements = elements || {};
        this.renderReplyBar();
    }

    destroy() {
        this.picker?.close();
        this.editSession.end();
        this.replyTarget = null;
    }

    isJoined() {
        return Boolean(this.getSession()?.participantIdentity);
    }

    findEntry(id) {
        const chat = this.getState()?.chat;
        return Array.isArray(chat) ? chat.find((entry) => entry?.id === id) || null : null;
    }

    async callTool(action, input) {
        const meeting = this.getSelectedMeeting();
        const session = this.getSession();
        if (!meeting) throw new Error('Select a meeting first.');
        // Signed-in callers are identified by the verified invocation, so Edit and Delete work
        // without joining the call; only the guest tools need the joined participant id.
        const { name, args } = buildChatToolCall(action, {
            ...input,
            guest: this.isGuestSession(),
            roomId: meeting.id,
            participantId: session?.participantIdentity
        });
        const result = await this.runTool(name, args);
        if (!result?.message || typeof result.message !== 'object') throw new Error('The server returned no message.');
        return result.message;
    }

    // ---- edit -------------------------------------------------------------

    startEdit(entry, node = null) {
        if (isLocalEntry(entry) || !canEditEntry(entry)) return false;
        const host = node || this.getFeedNode(entry.id);
        const textContainer = host?.querySelector?.('[data-role="chat-text"]');
        if (!textContainer) return false;
        return this.editSession.start({ id: entry.id, text: entry.message, textContainer });
    }

    /** Up-arrow in an empty composer: edit the viewer's newest editable message. */
    editLastOwn() {
        const chat = this.getState()?.chat;
        if (!Array.isArray(chat)) return false;
        for (let index = chat.length - 1; index >= 0; index -= 1) {
            const entry = chat[index];
            if (!isLocalEntry(entry) && canEditEntry(entry) && this.startEdit(entry)) return true;
        }
        return false;
    }

    async commitEdit(id, text) {
        const message = await this.callTool('edit', { messageId: id, message: text });
        this.upsertChatMessage(message);
    }

    // ---- delete -----------------------------------------------------------

    async requestDelete(entry, { skipConfirm = false } = {}) {
        if (isLocalEntry(entry) || !canDeleteEntry(entry) || this.pending.has(`delete:${entry.id}`)) return false;
        if (!skipConfirm && !(await this.confirmDelete(entry))) return false;
        return this.deleteMessage(entry.id);
    }

    async deleteMessage(id) {
        const key = `delete:${id}`;
        if (this.pending.has(key)) return false;
        this.pending.add(key);
        try {
            const message = await this.callTool('delete', { messageId: id });
            if (this.replyTarget?.id === id) this.clearReply();
            this.upsertChatMessage(message);
            return true;
        } catch (error) {
            this.setError(`Failed to delete message: ${error?.message || error}`);
            return false;
        } finally {
            this.pending.delete(key);
        }
    }

    // ---- reactions --------------------------------------------------------

    viewerName() {
        return String(this.getSession()?.participant?.displayName || '').trim() || 'You';
    }

    /** mode 'toggle' (chip click) flips the viewer's reaction; 'add' (picker) never removes. */
    async changeReaction(id, emoji, mode = 'toggle') {
        // Chip clicks reuse an emoji the server already stored; only a picked emoji is validated here.
        if (!emoji || !this.isJoined() || (mode === 'add' && !isReactableEmoji(emoji))) return false;
        const key = `react:${id}:${emoji}`;
        if (this.pending.has(key)) return false;
        const entry = this.findEntry(id);
        if (isLocalEntry(entry) || !canReactToEntry(entry, true)) return false;
        const reacted = viewerHasReacted(entry, emoji);
        if (mode === 'add' && reacted) return false;
        const reaction = reacted ? 'remove' : 'add';
        const optimistic = applyReactionChange(entry, emoji, reaction, this.viewerName());
        this.pending.add(key);
        this.upsertChatMessage(optimistic);
        try {
            const message = await this.callTool('react', { messageId: id, emoji, reaction });
            this.upsertChatMessage(message);
            return true;
        } catch (error) {
            // Roll back only when nothing newer replaced the optimistic copy.
            if (this.findEntry(id) === optimistic) this.upsertChatMessage(entry);
            this.setError(`Failed to update reaction: ${error?.message || error}`);
            return false;
        } finally {
            this.pending.delete(key);
        }
    }

    toggleReaction(entry, emoji) {
        return this.changeReaction(entry.id, emoji, 'toggle');
    }

    openReactionPicker(entry, anchor) {
        if (isLocalEntry(entry) || !canReactToEntry(entry, this.isJoined())) return false;
        if (!this.picker) this.picker = new ChatEmojiPicker({ host: this.elements.popoverHost });
        return this.picker.open(anchor, (emoji) => { void this.changeReaction(entry.id, emoji, 'add'); });
    }

    // ---- reply ------------------------------------------------------------

    getReplyToId() {
        return this.replyTarget?.id || '';
    }

    setReplyTarget(entry) {
        if (isLocalEntry(entry) || !canReplyToEntry(entry, this.isJoined())) return false;
        this.replyTarget = {
            id: entry.id,
            meetingId: String(this.getSelectedMeeting()?.id || ''),
            authorName: String(entry.authorName || entry.authorId || 'unknown'),
            text: truncatePreview(entry.message)
        };
        this.renderReplyBar();
        this.elements.chatInput?.focus?.();
        return true;
    }

    clearReply({ focus = false } = {}) {
        if (!this.replyTarget) return false;
        this.replyTarget = null;
        this.renderReplyBar();
        if (focus) this.elements.chatInput?.focus?.();
        return true;
    }

    /** Drops the reply target when its message was deleted or the room changed. */
    reconcile(entries) {
        const target = this.replyTarget;
        if (!target) return;
        const original = Array.isArray(entries) ? entries.find((entry) => entry?.id === target.id) : null;
        const sameRoom = target.meetingId === String(this.getSelectedMeeting()?.id || '');
        if (!sameRoom || !original || original.deletedAt) this.clearReply();
    }

    renderReplyBar() {
        const { chatReplyBar, chatReplyName, chatReplyText } = this.elements;
        if (chatReplyName) chatReplyName.textContent = this.replyTarget?.authorName || '';
        if (chatReplyText) chatReplyText.textContent = this.replyTarget?.text || '';
        if (chatReplyBar) chatReplyBar.hidden = !this.replyTarget;
    }

    /** Escape: closes the picker first, then cancels the reply. Returns true when it did something. */
    cancelTransient() {
        if (this.picker?.isOpen) {
            this.picker.close();
            return true;
        }
        return this.clearReply();
    }
}
