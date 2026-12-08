import { runWebMeetTool } from '../services/webmeet-api-client.js';
import {
    createChatAutocomplete,
    createEmojiShortcodeProvider,
    createExplorerSearchAdapter,
    createParticipantMentionProvider,
    createWorkspacePathsProvider,
    renderComposerMentionOverlayHtml
} from '../services/chat-autocomplete/index.js';
import { createBrowserRoboSpeechInput } from '../services/browser-robo-speech-input.js';
import { createChatFileDrop, getTransferredFiles, GUEST_MESSAGE, NOT_JOINED_MESSAGE, hasTransferredFiles } from '../services/chat/chat-file-drop.js';
import { WEBMEET_EVENT_TYPES } from '../services/webmeet-events.js';
import { toPeerChatMessage } from '../services/chat/chat-message-wire.js';
import { searchEmoji } from '../services/chat/chat-emoji-search.js';
import { replaceShortcodesOutsideCode } from '../services/chat/chat-composer-text.js';
import { ChatComposerController } from '../services/chat/chat-composer-controller.js';
import { ChatSendQueue } from '../services/chat/chat-send-queue.js';
import { ChatTextSender } from '../services/chat/chat-text-sender.js';
import { MAX_UPLOAD_BYTES } from '../services/chat/chat-upload-tray.js';
import { ChatMessageController } from './chat-message-controller.js';

const MAX_CAPTION_CHARS = 4000;
const COMMAND_PATTERN = /^\s*\/(?:robo|event)(?:\s|$)/i;

const runTool = runWebMeetTool;

async function defaultCallExplorerTool(name, args, options) {
    const client = window.webSkel?.appServices?.getClient?.('explorer');
    if (!client || typeof client.callTool !== 'function') return null;
    return client.callTool(name, args || {}, options || {});
}

async function defaultResolveWorkspaceRoot() {
    try {
        const { getWorkspaceRoot } = await import('/explorer/utils/workspaceRoot.js');
        if (typeof getWorkspaceRoot === 'function') {
            return await getWorkspaceRoot();
        }
    } catch (_) {
        // workspaceRoot module not reachable; caller will fall back gracefully.
    }
    return '';
}

export class ChatComponent {
    constructor(options = {}) {
        this.isGuestSession = options.isGuestSession || (() => false);
        this.sendPublicChat = options.sendPublicChat;
        this.getState = options.getState || (() => ({}));
        this.setState = options.setState || (() => {});
        this.setError = options.setError || console.error;
        this.getSelectedMeeting = options.getSelectedMeeting || (() => null);
        this.getSession = options.getSession || (() => null);
        this.renderFeedLists = options.renderFeedLists || (() => {});
        this.publishRealtimePayload = options.publishRealtimePayload || (() => Promise.resolve());
        this.refreshBlackboard = options.refreshBlackboard || (() => Promise.resolve());
        this.executeBlackboardClientAction = options.executeBlackboardClientAction || (() => Promise.resolve());
        this.updateRoboCommandStatus = options.updateRoboCommandStatus || (() => Promise.resolve());
        this.updateRoboDraftState = options.updateRoboDraftState || (() => {});
        this.loadMeetingDetails = options.loadMeetingDetails || (() => Promise.resolve());
        this.getRoom = options.getRoom || (() => null);
        this.getActiveBoardId = options.getActiveBoardId || (() => '');
        this.runTool = typeof options.runTool === 'function' ? options.runTool : runTool;
        this.callExplorerTool = typeof options.callExplorerTool === 'function'
            ? options.callExplorerTool
            : defaultCallExplorerTool;
        this.resolveWorkspaceRoot = typeof options.resolveWorkspaceRoot === 'function'
            ? options.resolveWorkspaceRoot
            : defaultResolveWorkspaceRoot;
        this.upsertChatMessage = typeof options.upsertChatMessage === 'function'
            ? options.upsertChatMessage
            : (message) => this.upsertLocalMessage(message);
        this.notifyTyping = typeof options.notifyTyping === 'function' ? options.notifyTyping : () => {};
        this.messages = new ChatMessageController({
            runTool: (name, args) => this.runTool(name, args),
            isGuestSession: () => this.isGuestSession(),
            getState: () => this.getState(),
            getSelectedMeeting: () => this.getSelectedMeeting(),
            getSession: () => this.getSession(),
            upsertChatMessage: (message) => this.upsertChatMessage(message),
            renderFeedLists: () => this.renderFeedLists(),
            setError: (message) => this.setError(message),
            getFeedNode: options.getFeedNode
        });
        this.elements = {};
        this.sendQueue = new ChatSendQueue({
            getState: () => this.getState(),
            render: () => this.renderFeedLists()
        });
        this.textSender = new ChatTextSender({
            queue: this.sendQueue,
            getSelectedRoomId: () => this.getSelectedMeeting()?.id || '',
            getSession: () => this.getSession(),
            isGuestSession: () => this.isGuestSession(),
            sendPublicChat: (roomId, message) => this.sendPublicChat(roomId, message),
            runTool: (name, args) => this.runTool(name, args),
            upsertChatMessage: (message) => this.upsertChatMessage(message),
            publishPeerMessage: (roomId, message, authorId) => this.publishPeerMessage(roomId, message, authorId),
            afterAuthenticatedSend: () => { void this.loadMeetingDetails().then(() => this.renderFeedLists()).catch(() => {}); },
            setError: (message) => this.setError(message)
        });
        this.composer = new ChatComposerController({
            getElements: () => this.elements,
            // The state's own id first: it can be set before the room is in `meetings`.
            getRoomId: () => this.getState()?.selectedMeetingId || this.getSelectedMeeting()?.id || '',
            getMirrors: () => [this.mentionOverlay],
            afterValueChange: () => this.updateComposerMentionOverlay(),
            // Commands and voice transcripts are not "typing a message" for the other participants.
            notifyTyping: () => {
                if (!COMMAND_PATTERN.test(String(this.elements?.chatInput?.value || ''))) this.notifyTyping();
            },
            ...(options.composerOptions || {})
        });
        this.commandInFlight = false;
        this.autocomplete = null;
        this.autocompleteInput = null;
        this.autocompleteKeydownHandler = null;
        this.mentionOverlay = null;
        this.mentionOverlayInput = null;
        this.mentionOverlayHandlers = null;
        this.selectedMentionTokens = new Set();
        this.roboSpeechInput = null;
        this.attachmentUploadHandlers = null;
        this.attachmentUploadQueue = [];
        this.attachmentUploadDrainPromise = null;
        this.rootFileDrop = null;
    }

    /** Replace-or-insert by id; the dashboard supplies its own re-rendering version. */
    upsertLocalMessage(message) {
        const state = this.getState();
        state.chat = Array.isArray(state.chat) ? state.chat : [];
        const index = message?.id ? state.chat.findIndex((entry) => entry?.id === message.id) : -1;
        if (index >= 0) state.chat[index] = message;
        else state.chat.push(message);
        this.renderFeedLists();
    }

    /**
     * Republishes a stored message to the LiveKit call. Only the wire function's allow-listed
     * copy leaves the browser (no viewer flags); a message it rejects is not published.
     */
    async publishPeerMessage(meetingId, message, authorId = '') {
        if (!this.getRoom()?.localParticipant) return;
        const peer = toPeerChatMessage(message);
        if (!peer) return;
        if (authorId) peer.authorId = authorId;
        try {
            await this.publishRealtimePayload({ type: WEBMEET_EVENT_TYPES.CHAT_REALTIME, meetingId, message: peer });
        } catch (_) {
            // Persisted chat already succeeded; realtime delivery is best effort.
        }
    }

    getKnownAgentTokens() {
        return [];
    }

    async resolveActiveBoardId(meeting, session) {
        const current = String(this.getActiveBoardId() || '').trim();
        if (current) return current;
        const response = await this.runTool('webmeet_blackboard_workspace_get', {
            roomId: String(meeting?.id || '').trim(),
            participantId: String(session?.participantIdentity || '').trim(),
        });
        return String(response?.workspace?.activeBoardId || response?.blackboard?.boardId || '').trim();
    }

    getComposerMentionTokens() {
        return [
            ...this.getKnownAgentTokens(),
            ...this.selectedMentionTokens
        ];
    }

    setElements(elements) {
        this.destroyAttachmentUpload();
        this.destroyRoboSpeechInput();
        this.elements = elements;
        this.messages.setElements(elements);
        this.syncRoboDraftState();
        this.initChatAutocomplete();
        this.initRoboSpeechInput();
        this.initAttachmentUpload();
        this.composer.bind(elements);
        this.setAttachmentUploadBusy(Boolean(this.attachmentUploadDrainPromise));
    }

    /**
     * Follows the dashboard's selected room: the composer parks the old room's draft and shows
     * the new room's. The id is observed on the state object so every assignment is caught,
     * wherever in the dashboard it happens.
     */
    observeRoomSelection(state) {
        if (!state || typeof state !== 'object') return;
        let current = String(state.selectedMeetingId || '');
        Object.defineProperty(state, 'selectedMeetingId', {
            configurable: true,
            enumerable: true,
            get: () => current,
            set: (value) => {
                current = value;
                this.composer.switchRoom(String(value || ''));
            }
        });
    }

    initAttachmentUpload() {
        const input = this.elements?.chatFileInput;
        const composer = this.elements?.chatComposer
            || this.elements?.chatInput?.closest?.('.webmeet-compose')
            || null;
        if (!input || !composer) return;
        const onChange = () => {
            const files = Array.from(input.files || []);
            input.value = '';
            if (files.length) this.addToUploadTray(files);
        };
        const onPaste = (event) => {
            const files = this.getTransferredFiles(event.clipboardData);
            if (!files.length) return;
            event.preventDefault();
            this.addToUploadTray(files);
        };
        input.addEventListener('change', onChange);
        composer.addEventListener('paste', onPaste);
        this.attachmentUploadHandlers = {
            input,
            composer,
            onChange,
            onPaste
        };
    }

    destroyAttachmentUpload() {
        const handlers = this.attachmentUploadHandlers;
        handlers?.input?.removeEventListener?.('change', handlers.onChange);
        handlers?.composer?.removeEventListener?.('paste', handlers.onPaste);
        this.attachmentUploadHandlers = null;
    }

    getTransferredFiles(transfer = null) {
        return getTransferredFiles(transfer);
    }

    hasTransferredFiles(transfer = null) {
        return hasTransferredFiles(transfer);
    }

    canShareFiles() {
        return !this.isGuestSession() && Boolean(this.getSession()?.participantIdentity);
    }

    /** Why files cannot be shared right now, or an empty string. */
    getUploadBlockedMessage() {
        if (this.isGuestSession()) return GUEST_MESSAGE;
        return this.getSession()?.participantIdentity ? '' : NOT_JOINED_MESSAGE;
    }

    /**
     * Drop-anywhere, paste and the file picker stage files in the tray instead of uploading.
     * The 15 MB limit is checked here, naming each refused file.
     */
    addToUploadTray(files = []) {
        const blocked = this.getUploadBlockedMessage();
        if (blocked) {
            this.setError(blocked);
            return { added: [], rejected: [] };
        }
        const result = this.composer.tray.add(files);
        if (result.rejected.length) {
            const limit = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
            this.setError(`Not added, larger than ${limit} MB: ${result.rejected.join(', ')}`);
        }
        if (result.added.length) this.elements?.chatInput?.focus?.();
        return result;
    }

    removeUpload(id) {
        return this.composer.tray.remove(String(id || ''));
    }

    toggleEmojiPicker() {
        return this.composer.toggleEmojiPicker();
    }

    attachRootFileDrop({ root, getOverlay = () => null, windowTarget, setTimer, clearTimer, silenceMs } = {}) {
        this.destroyRootFileDrop();
        this.rootFileDrop = createChatFileDrop({
            root,
            getOverlay,
            windowTarget,
            setTimer,
            clearTimer,
            silenceMs,
            getRoomName: () => {
                const meeting = this.getSelectedMeeting();
                return meeting?.title || meeting?.name || '';
            },
            getBlockedMessage: () => this.getUploadBlockedMessage(),
            onFiles: (files) => { this.addToUploadTray(files); },
            onDenied: (message) => this.setError(message)
        });
        return this.rootFileDrop;
    }

    destroyRootFileDrop() {
        this.rootFileDrop?.destroy?.();
        this.rootFileDrop = null;
    }

    setAttachmentUploadBusy(busy) {
        const button = this.elements?.chatAttachmentButton;
        if (!button) return;
        button.disabled = busy === true;
        button.classList.toggle('is-loading', busy === true);
        button.setAttribute('aria-busy', busy === true ? 'true' : 'false');
    }

    /**
     * Publishes files in order through the shared queue. `caption` becomes the message text of
     * the FIRST file only. `onFailed(file, { caption })` runs for a file that did not publish.
     */
    publishAttachments(files = [], {boardId = '', position = null, caption = '', onFailed = null, roomId = ''} = {}) {
        const nextFiles = Array.from(files || []).filter(Boolean);
        if (!nextFiles.length) return Promise.resolve();
        nextFiles.forEach((file, index) => this.attachmentUploadQueue.push({
            file,
            boardId: String(boardId || '').trim(),
            caption: index === 0 ? String(caption || '') : '',
            onFailed,
            roomId: String(roomId || ''),
            position: position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))
                ? {x: Number(position.x) + index * 24, y: Number(position.y) + index * 24}
                : null
        }));
        if (!this.attachmentUploadDrainPromise) {
            this.attachmentUploadDrainPromise = this.drainAttachmentUploadQueue()
                .finally(() => {
                    this.attachmentUploadDrainPromise = null;
                });
        }
        return this.attachmentUploadDrainPromise;
    }

    async drainAttachmentUploadQueue() {
        this.setAttachmentUploadBusy(true);
        try {
            while (this.attachmentUploadQueue.length) {
                const upload = this.attachmentUploadQueue.shift();
                let published = false;
                try {
                    published = await this.publishAttachmentFile(upload.file, upload) !== false;
                } catch (error) {
                    this.setError(`Failed to publish file: ${error.message}`);
                }
                if (!published) {
                    try { upload.onFailed?.(upload.file, { caption: upload.caption }); } catch (_) { /* Reporting is best effort. */ }
                }
            }
        } finally {
            this.setAttachmentUploadBusy(false);
        }
    }

    /** Returns true only when the file was published; every failure is reported and returns false. */
    async publishAttachmentFile(file, {boardId: requestedBoardId = '', position = null, caption = '', roomId = ''} = {}) {
        const meeting = this.getSelectedMeeting();
        const session = this.getSession();
        if (!meeting || !session?.participantIdentity) {
            this.setError('Join the meeting before uploading a file.');
            return false;
        }
        // Staged files belong to the room they were staged in; a room change mid-queue stops them.
        if (roomId && String(meeting.id || '') !== roomId) {
            this.setError(`${file?.name || 'File'} was not sent because the room changed.`);
            return false;
        }
        if (Number(file?.size || 0) > MAX_UPLOAD_BYTES) {
            this.setError(`${file?.name || 'File'} may not exceed 15 MB.`);
            return false;
        }
        try {
            const boardId = requestedBoardId || await this.resolveActiveBoardId(meeting, session);
            if (!boardId) throw new Error('The active Blackboard workspace is unavailable.');
            const upload = await fetch('/blobs/explorer', {
                method: 'POST',
                headers: {
                    'Content-Type': file.type || 'application/octet-stream',
                    'X-Mime-Type': file.type || 'application/octet-stream',
                    'X-File-Name': encodeURIComponent(file.name || 'file')
                },
                body: file
            });
            if (!upload.ok) throw new Error((await upload.text().catch(() => '')) || `File upload failed (${upload.status}).`);
            const staged = await upload.json();
            const result = await this.runTool('webmeet_attachment_publish', {
                roomId: meeting.id,
                boardId,
                participantId: session.participantIdentity,
                blobRef: {
                    id: staged.id,
                    agent: staged.agent,
                    localPath: staged.localPath
                },
                ...(position ? {position} : {}),
                ...(caption ? {caption} : {})
            });
            if (!result?.message || !result?.blackboard) throw new Error('File publishing returned an incomplete result.');
            this.upsertChatMessage(result.message);
            try {
                await this.refreshBlackboard(result, { ensureVisible: true });
            } catch (error) {
                this.setError(`File was published, but Blackboard could not be opened: ${error.message}`);
            }
            this.renderFeedLists();
            if (this.getRoom()?.localParticipant) {
                await this.publishPeerMessage(meeting.id, result.message);
                await this.publishRealtimePayload({
                    type: WEBMEET_EVENT_TYPES.BLACKBOARD_UPDATED,
                    meetingId: meeting.id,
                    boardId,
                    blackboardRevision: Number(result.blackboard.revision || 0),
                    changeType: 'create'
                }).catch(() => {});
            }
            return true;
        } catch (error) {
            this.setError(`Failed to publish file: ${error.message}`);
            return false;
        }
    }

    initRoboSpeechInput() {
        const input = this.elements?.chatInput;
        const button = this.elements?.chatActionButton;
        if (!input || !button) return;
        this.roboSpeechInput = createBrowserRoboSpeechInput({
            input,
            button,
            status: this.elements?.chatSpeechStatus || null,
            getLanguage: () => this.getState()?.mediaSettings?.speechRecognitionLanguage,
            onSubmit: () => this.sendChat(),
            onError: (message) => this.setError(message)
        });
    }

    destroyRoboSpeechInput() {
        this.roboSpeechInput?.destroy?.();
        this.roboSpeechInput = null;
    }

    async prepareRoboMicrophonePermission() {
        const result = await this.roboSpeechInput?.prepareMicrophonePermission?.();
        if (result?.status === 'denied') {
            this.setError('Microphone access was not granted. Push-to-talk will remain unavailable until microphone access is allowed.');
        } else if (result?.status === 'error') {
            this.setError('WebMeet could not prepare microphone access for push-to-talk. You can still join the room.');
        }
        return result || { status: 'unsupported', requested: false };
    }

    /**
     * Failed messages cannot outlive the component: park each text in its room's draft, where
     * the viewer finds it again, before the queue stops answering reloads.
     */
    parkFailedSends() {
        for (const record of this.sendQueue.records.values()) {
            if (record.inFlight || record.localState !== 'failed') continue;
            const existing = this.composer.drafts.load(record.roomId);
            this.composer.drafts.write(record.roomId, existing ? `${existing}\n${record.text}` : record.text);
        }
    }

    destroy() {
        // The composer saves its own draft first, so the parked text is appended to it.
        this.composer.destroy();
        this.parkFailedSends();
        this.sendQueue.dispose();
        this.destroyRootFileDrop();
        this.destroyAttachmentUpload();
        this.destroyRoboSpeechInput();
        this.destroyChatAutocomplete();
        this.messages.destroy();
    }

    syncRoboDraftState() {
        const value = String(this.elements?.chatInput?.value || '');
        this.updateRoboDraftState(/^\s*\/robo(?:\s|$)/i.test(value));
    }

    initChatAutocomplete() {
        this.destroyChatAutocomplete();
        const input = this.elements?.chatInput;
        if (!input || typeof window === 'undefined' || typeof document === 'undefined') return;
        const composer = input.closest('.webmeet-compose') || input.parentElement || null;
        const inputShell = this.ensureChatInputShell(input, composer);
        // People are listed first under '@' (plain text, never a routing instruction); guests
        // see them too, because a roster name is the same display name everyone already sees.
        const providers = [];
        const peopleProvider = createParticipantMentionProvider({ getParticipants: () => this.getRosterParticipants() });
        if (peopleProvider) providers.push(peopleProvider);
        if (!this.isGuestSession()) {
            const searchAdapter = createExplorerSearchAdapter({
                callExplorerTool: (name, args, options) => this.callExplorerTool(name, args, options),
                resolveWorkspaceRoot: () => this.resolveWorkspaceRoot()
            });
            if (searchAdapter) {
                const pathsProvider = createWorkspacePathsProvider({
                    searchPaths: (query) => searchAdapter.searchPaths(query)
                });
                if (pathsProvider) providers.push(pathsProvider);
            }
        }
        const emojiProvider = createEmojiShortcodeProvider({ searchEmoji });
        if (emojiProvider) providers.push(emojiProvider);

        if (composer && typeof getComputedStyle === 'function' && getComputedStyle(composer).position === 'static') {
            composer.style.position = 'relative';
        }
        this.initComposerMentionOverlay(input, inputShell);

        this.autocomplete = createChatAutocomplete({
            input,
            menuContainer: inputShell || composer,
            providers,
            onSelectionApplied: ({ next }) => {
                this.recordSelectedMention(next?.token);
                this.updateComposerMentionOverlay();
            }
        });
        this.autocompleteInput = input;
        this.autocompleteKeydownHandler = (event) => {
            this.autocomplete?.handleKeydown(event);
        };
        // Keydown listener in capture phase keeps autocomplete from being preempted
        // by the chat send-on-Enter shortcut wired in webmeet-dashboard.
        input.addEventListener('keydown', this.autocompleteKeydownHandler, true);
    }

    /** The visible room roster as `{ id, name, isAgent }`; the provider drops agents and id-only rows. */
    getRosterParticipants() {
        const roomId = String(this.getSelectedMeeting()?.id || '');
        const roster = this.getState()?.meetingParticipantsById?.[roomId];
        return Array.isArray(roster) ? roster : [];
    }

    ensureChatInputShell(input, composer) {
        if (!input) return composer || null;
        return input.closest?.('.webmeet-chat-input-shell') || composer || input.parentElement || null;
    }

    recordSelectedMention(token) {
        const value = String(token || '').trim();
        if (!value.startsWith('@') || /\s/.test(value)) return;
        this.selectedMentionTokens.add(value);
    }

    pruneSelectedMentionTokens() {
        const value = String(this.mentionOverlayInput?.value || '');
        for (const token of Array.from(this.selectedMentionTokens)) {
            if (!value.includes(token)) {
                this.selectedMentionTokens.delete(token);
            }
        }
    }

    initComposerMentionOverlay(input, inputShell) {
        this.destroyComposerMentionOverlay();
        if (!input || !inputShell || typeof document === 'undefined') return;
        const overlay = document.createElement('div');
        overlay.className = 'webmeet-chat-input-highlights';
        overlay.setAttribute('aria-hidden', 'true');
        inputShell.insertBefore(overlay, input);
        input.classList.add('webmeet-chat-input-highlighted');
        this.mentionOverlay = overlay;
        this.mentionOverlayInput = input;

        const update = () => this.updateComposerMentionOverlay();
        const syncScroll = () => this.syncComposerMentionOverlayScroll();
        input.addEventListener('input', update);
        input.addEventListener('scroll', syncScroll);
        this.mentionOverlayHandlers = { update, syncScroll };
        this.updateComposerMentionOverlay();
    }

    updateComposerMentionOverlay() {
        this.syncRoboDraftState();
        this.roboSpeechInput?.sync?.();
        if (!this.mentionOverlay || !this.mentionOverlayInput) return;
        this.pruneSelectedMentionTokens();
        this.mentionOverlay.innerHTML = renderComposerMentionOverlayHtml(
            this.mentionOverlayInput.value || '',
            this.getComposerMentionTokens()
        );
        this.syncComposerMentionOverlayScroll();
    }

    syncComposerMentionOverlayScroll() {
        if (!this.mentionOverlay || !this.mentionOverlayInput) return;
        this.mentionOverlay.scrollTop = this.mentionOverlayInput.scrollTop || 0;
        this.mentionOverlay.scrollLeft = this.mentionOverlayInput.scrollLeft || 0;
    }

    destroyComposerMentionOverlay() {
        if (this.mentionOverlayInput && this.mentionOverlayHandlers) {
            this.mentionOverlayInput.removeEventListener('input', this.mentionOverlayHandlers.update);
            this.mentionOverlayInput.removeEventListener('scroll', this.mentionOverlayHandlers.syncScroll);
        }
        if (this.mentionOverlayInput) {
            this.mentionOverlayInput.classList.remove('webmeet-chat-input-highlighted');
        }
        if (this.mentionOverlay) {
            this.mentionOverlay.remove();
        }
        this.mentionOverlay = null;
        this.mentionOverlayInput = null;
        this.mentionOverlayHandlers = null;
    }

    destroyChatAutocomplete() {
        if (this.autocompleteInput && this.autocompleteKeydownHandler) {
            this.autocompleteInput.removeEventListener('keydown', this.autocompleteKeydownHandler, true);
        }
        if (this.autocomplete) {
            this.autocomplete.destroy();
        }
        this.autocomplete = null;
        this.autocompleteInput = null;
        this.autocompleteKeydownHandler = null;
        this.destroyComposerMentionOverlay();
    }

    async sendChat() {
        const meeting = this.getSelectedMeeting();
        if (!meeting) {
            this.setError('Select a meeting first.');
            return;
        }
        const session = this.getSession();
        if (!session?.participantIdentity) {
            this.setError('Join the meeting before sending chat messages.');
            return;
        }
        const message = String(this.elements.chatInput?.value || '').trim();
        const isCommand = COMMAND_PATTERN.test(message);
        // Command text always runs the command (push-to-talk ends here) and leaves the tray
        // alone; otherwise staged files go out and the composer text becomes their caption.
        if (!isCommand && this.composer.hasUploads) {
            await this._sendUploads(meeting, message);
            return;
        }
        if (!message) return;

        if (isCommand) {
            if (this.commandInFlight) return;
            this.commandInFlight = true;
            try {
                await this._sendEventCommand(meeting, message, session);
            } finally {
                this.commandInFlight = false;
            }
            return;
        }

        const replyToId = this.messages.getReplyToId();
        const localId = this.sendQueue.add({
            roomId: meeting.id,
            text: replaceShortcodesOutsideCode(message),
            replyToId,
            authorId: session.participantIdentity,
            authorName: String(session.participant?.displayName || '').trim() || 'You'
        });
        // The text now lives in the pending entry: the composer is free for the next message.
        this.messages.clearReply();
        this.composer.clearAfterSend();
        await this.textSender.deliver(localId);
    }

    retryChatSend(localId) {
        return this.textSender.retry(localId);
    }

    discardFailedChat(localId) {
        return this.textSender.discard(localId);
    }

    /**
     * Publishes the staged files in order. The composer text is the caption of the first file's
     * message only. Files that fail go back to the tray, and a failed caption back to the
     * composer when it is still empty, so nothing the viewer typed is lost.
     */
    async _sendUploads(meeting, message) {
        // A caption that returned with a failed upload is sent first, then what was typed since.
        const stored = this.composer.tray.items.find((item) => item.caption)?.caption || '';
        const caption = [stored, replaceShortcodesOutsideCode(message).trim()].filter(Boolean).join('\n');
        if (caption.length > MAX_CAPTION_CHARS) {
            this.setError(`A caption may have at most ${MAX_CAPTION_CHARS} characters.`);
            return;
        }
        const files = this.composer.tray.files;
        this.composer.tray.clear();
        this.composer.clearAfterSend();
        const onFailed = (file, { caption: lost = '' } = {}) => {
            if (!this.textSender.isSelectedRoom(meeting.id)) {
                // The tray is not this room's any more: keep the caption in the room's draft.
                if (lost) {
                    const existing = this.composer.drafts.load(meeting.id);
                    this.composer.drafts.write(meeting.id, existing ? `${existing}\n${lost}` : lost);
                }
                return;
            }
            this.composer.tray.add([file], { caption: lost });
        };
        await this.publishAttachments(files, { caption, onFailed, roomId: String(meeting.id || '') });
    }

    async _sendEventCommand(meeting, message, session) {
        const isRobo = /^\/robo(?:\s|$)/i.test(message);
        const commandId = `command_${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(16).slice(2)}`}`;
        const participantId = String(session.participantIdentity || '').trim();
        let boardId = '';
        const notifyStatus = (state, errorMessage = '') => {
            if (!isRobo || !boardId) return;
            try {
                void Promise.resolve(this.updateRoboCommandStatus({
                    meetingId: meeting.id,
                    boardId,
                    commandId,
                    participantId,
                    state,
                    ...(errorMessage ? { errorMessage } : {})
                })).catch(() => {});
            } catch (_) {}
        };
        try {
            boardId = await this.resolveActiveBoardId(meeting, session);
            if (!boardId) throw new Error('The active Blackboard workspace is unavailable.');
            notifyStatus('started');
            const eventInput = isRobo ? message : message.replace(/^\/event\s*/i, '').trim();
            const result = await this.runTool('webmeet_event_command', {
                roomId: meeting.id,
                boardId,
                event: eventInput,
                source: isRobo ? 'robo' : 'event',
                commandSource: 'chat',
                participantId,
                commandId
            });
            if (result?.auditMessage) {
                this.upsertChatMessage(result.auditMessage);
                await this.publishPeerMessage(meeting.id, result.auditMessage);
            }
            if (result?.ok === false) throw new Error(result?.error?.message || 'Blackboard event failed.');
            // The command is kept in the composer until the call has succeeded, so a failure loses nothing.
            if (String(this.elements.chatInput?.value || '').trim() === message) this.composer.clearAfterSend();
            if (result?.clientAction) await this.executeBlackboardClientAction(result.clientAction);
            if (result?.visibilityPayload || result?.blackboard) {
                await this.refreshBlackboard(result).catch(() => {});
            }
            if (result?.blackboard) {
                if (this.getRoom()?.localParticipant) {
                    await this.publishRealtimePayload({
                        type: WEBMEET_EVENT_TYPES.BLACKBOARD_UPDATED,
                        meetingId: meeting.id,
                        boardId,
                        blackboardRevision: Number(result.blackboard.revision || 0),
                        changeType: 'update'
                    }).catch(() => {});
                }
            }
            this.renderFeedLists();
            notifyStatus('success');
        } catch (error) {
            notifyStatus('error', error?.message || 'The blackboard command failed.');
            this.setError(`Failed to run blackboard event: ${error.message}`);
        }
    }
}
