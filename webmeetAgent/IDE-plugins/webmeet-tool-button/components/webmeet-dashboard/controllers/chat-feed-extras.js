/**
 * Glue between the dashboard and the optional chat features: mention highlight, pending and failed
 * sends, pins, search, unread divider and badge, message links. `renderChatFeed` only calls the
 * small hooks exported here, so the feature code stays out of `dashboard-render-methods.js`.
 */
import { getCurrentActorDisplayName } from '../services/dashboard-utils.js';
import { entryMentionsViewer } from '../services/chat/chat-mention-highlight.js';
import { isPinned, setPinned } from '../services/chat/chat-pins.js';
import { buildMessageLink, resolvePendingMessageTarget } from '../services/chat/chat-message-link.js';
import { ChatUnreadTracker } from '../services/chat/chat-unread.js';
import { applyUnreadDivider, isNearBottom } from './chat-feed-dom.js';
import { ChatHeaderTools } from './chat-header-tools.js';
import { highlightMessage } from './chat-message-view.js';
import { closeActiveLightbox } from '../services/chat/chat-lightbox.js';
import { createChatIcon } from '../services/chat/chat-icons.js';

const states = new WeakMap();

function ownerDocument(owner) {
    return owner.chatList?.ownerDocument || globalThis.document;
}

/** The viewer's display name for mentions: the joined participant's, else the signed-in user's. */
export function viewerMentionName(owner) {
    return String(owner.state?.session?.participant?.displayName || '').trim() || getCurrentActorDisplayName();
}

function selectedRoomId(owner) {
    return String(owner.state?.selectedMeetingId || '').trim();
}

/** The loaded chat of the selected room, tombstones included, without entries of another room. */
function roomChat(owner) {
    const roomId = selectedRoomId(owner);
    const chat = Array.isArray(owner.state?.chat) ? owner.state.chat : [];
    return chat.filter((entry) => !entry?.meetingId || !roomId || entry.meetingId === roomId);
}

function isOwnEntry(owner) {
    const own = String(owner.state?.session?.participantIdentity || '').trim();
    return (entry) => entry?.viewerIsOwner === true || (Boolean(own) && String(entry?.authorId || '') === own);
}

function findNode(owner, messageId) {
    return states.get(owner.chatList)?.lookup(owner.chatList, messageId) || null;
}

/** Scrolls to and highlights a rendered message of the selected room. */
export function jumpToMessage(owner, messageId) {
    highlightMessage(findNode(owner, messageId));
}

function ensureState(owner, lookup) {
    const target = owner.chatList;
    if (!target) return null;
    let state = states.get(target);
    if (state) return state;
    state = { tracker: new ChatUnreadTracker(), tools: null, count: 0, visible: [], lookup };
    states.set(target, state);
    const sidebar = owner.chatSidebar;
    const header = sidebar?.querySelector?.('.webmeet-panel-header');
    if (sidebar && header) {
        state.tools = new ChatHeaderTools({
            sidebar, header, document: ownerDocument(owner),
            onJump: (id) => jumpToMessage(owner, id)
        });
    }
    const mark = () => markReadIfReady(owner);
    const doc = ownerDocument(owner);
    target.addEventListener?.('scroll', mark);
    doc?.addEventListener?.('visibilitychange', mark);
    const observer = typeof globalThis.ResizeObserver === 'function' ? new globalThis.ResizeObserver(mark) : null;
    observer?.observe(target);
    state.dispose = () => {
        target.removeEventListener?.('scroll', mark);
        doc?.removeEventListener?.('visibilitychange', mark);
        observer?.disconnect();
        state.tools?.close();
    };
    return state;
}

/**
 * Releases what `ensureState` registered on the document and the list (visibility listener, scroll
 * listener, ResizeObserver) and closes the lightbox. Call it when the dashboard unloads; a later
 * render builds fresh state.
 */
export function disposeChatFeed(owner) {
    const state = states.get(owner?.chatList);
    if (state) {
        state.dispose?.();
        states.delete(owner.chatList);
    }
    closeActiveLightbox();
}

function canMarkRead(owner) {
    const target = owner.chatList;
    if (!target || owner.state?.chatSidebarVisible === false) return false;
    if (ownerDocument(owner)?.visibilityState === 'hidden') return false;
    return target.clientHeight > 0 && isNearBottom(target);
}

function publishUnread(owner, roomId, count) {
    if (!roomId) return;
    const map = owner.state.chatUnreadByRoom || (owner.state.chatUnreadByRoom = {});
    const changed = (map[roomId] || 0) !== count;
    map[roomId] = count;
    if (changed) owner.renderMeetingList?.();
}

/**
 * Marks the room read while the reader is at the bottom of a visible chat. Exported so the host can
 * call it when the sidebar is shown again.
 */
export function markReadIfReady(owner) {
    const state = states.get(owner.chatList);
    if (!state || !state.tracker.roomId || !canMarkRead(owner)) return false;
    if (!state.tracker.markRead(roomChat(owner))) return false;
    state.count = 0;
    publishUnread(owner, state.tracker.roomId, 0);
    return true;
}

/** Runs before a feed render. Returns the `extras` option of `renderChatFeed`, or null without a chat list. */
export function prepareChatFeed(owner, lookup) {
    const state = ensureState(owner, lookup);
    if (!state) return null;
    const roomId = selectedRoomId(owner);
    const all = roomChat(owner);
    const { tracker } = state;
    if (roomId !== tracker.roomId) state.tools?.reset();
    // A reader at the bottom sees new messages arrive, so they are read at once; the first load of a
    // room is compared with the stored marker instead.
    if (tracker.roomId === roomId && tracker.loaded && canMarkRead(owner)) tracker.markRead(all);
    const { dividerId, count } = tracker.update(roomId, all, isOwnEntry(owner));
    state.count = count;
    const roomLink = typeof owner.buildRoomLink === 'function' && roomId ? () => owner.buildRoomLink(roomId) : null;
    return {
        dividerId,
        mentionName: viewerMentionName(owner),
        isAdmin: () => owner.canManageRooms?.() === true,
        local: () => [owner.chatComponent, owner].find((host) => typeof host?.retryChatSend === 'function') || null,
        localDiscard: () => [owner.chatComponent, owner].find((host) => typeof host?.discardFailedChat === 'function') || null,
        pinDeps: () => ({
            runTool: owner.chatComponent?.messages?.runTool,
            roomId,
            upsert: (message) => owner.upsertChatMessage?.(message),
            notify: (message) => owner.setError?.(message)
        }),
        messageLink: roomLink ? (entry) => buildMessageLink(roomLink(), entry?.id) : null,
        notify: (message) => owner.setError?.(message),
        all
    };
}

/** Runs after a feed render: panels, read marker, badge and a pending message link. */
export function finishChatFeed(owner, extras, visible) {
    const state = states.get(owner.chatList);
    if (!state || !extras) return;
    state.tools?.update(visible, extras.all);
    markReadIfReady(owner);
    publishUnread(owner, state.tracker.roomId, state.tracker.roomId && state.count ? state.count : 0);
    resolvePendingMessageTarget(selectedRoomId(owner), (id) => findNode(owner, id), (node) => highlightMessage(node));
}

// ---- per-entry hooks used by renderChatFeed ---------------------------------------------------

/** Extra fields of the action-bar context. `isAdmin` is read when the menu opens, never cached. */
export function entryActionContext(extras, entry) {
    if (!extras) return {};
    return {
        isAdmin: extras.isAdmin,
        isPinned: isPinned(entry),
        pinMessage: (target, pinned) => setPinned(extras.pinDeps(), target, pinned),
        messageLink: extras.messageLink,
        notify: extras.notify
    };
}

function localButton(label, className, onClick, localId) {
    const button = document.createElement('button');
    button.type = 'button';
    if (button.dataset) button.dataset.localId = String(localId);
    button.className = className;
    button.textContent = label;
    button.addEventListener?.('click', (event) => {
        event?.preventDefault?.();
        onClick();
    });
    return button;
}

/** Pending/failed styling, the failed row with Retry and Discard, and the pin icon of a new node. */
export function decorateEntryExtras({ item, chatEntry, entry, extras }) {
    const state = entry?.localState;
    chatEntry.classList?.toggle('webmeet-chat-entry-pending', state === 'pending');
    chatEntry.classList?.toggle('webmeet-chat-entry-failed', state === 'failed');
    if (state === 'pending') chatEntry.title = 'Sending…';
    const content = item.querySelector?.('.webmeet-chat-message-content') || chatEntry;
    if (state === 'failed') {
        const row = document.createElement('div');
        row.className = 'webmeet-chat-send-failed';
        row.setAttribute?.('role', 'alert');
        const label = document.createElement('span');
        label.className = 'webmeet-chat-send-failed-label';
        label.textContent = 'Failed to send.';
        row.append(label);
        row.append(localButton('Retry', 'webmeet-chat-send-retry', () => extras?.local()?.retryChatSend(entry.id), entry.id));
        row.append(localButton('Discard', 'webmeet-chat-send-discard', () => extras?.localDiscard()?.discardFailedChat(entry.id), entry.id));
        content.append(row);
    }
    if (isPinned(entry)) {
        const pin = document.createElement('span');
        pin.className = 'webmeet-chat-pin-icon';
        const pinIcon = createChatIcon('pin', { size: 13 });
        if (pinIcon) pin.append(pinIcon);
        pin.title = 'Pinned message';
        pin.setAttribute?.('role', 'img');
        pin.setAttribute?.('aria-label', 'Pinned message');
        // Outside the meta row: grouped messages hide that row but keep their pin.
        chatEntry.append(pin);
    }
}

/** In-place state of a rendered node (new or cached): mention highlight and the NEW divider. */
export function applyRecordExtras(record, entry, isDivider, extras) {
    const chatEntry = record.node.querySelector?.('.webmeet-chat-entry');
    chatEntry?.classList?.toggle('webmeet-chat-entry-mention', Boolean(extras) && entryMentionsViewer(entry, extras.mentionName));
    applyUnreadDivider(record, isDivider);
}
