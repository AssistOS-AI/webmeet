// Per-browser read state: the id of the last message the viewer has seen in each room.
import { isLocalEntry } from './chat-pins.js';
import { isTombstone } from './chat-reply.js';

export const LAST_READ_PREFIX = 'webmeet.chat.lastRead.';

function defaultStorage() {
    try {
        return globalThis.localStorage || null;
    } catch {
        return null;
    }
}

export function readLastRead(roomId, storage = defaultStorage()) {
    try {
        return String(storage?.getItem(`${LAST_READ_PREFIX}${roomId}`) || '');
    } catch {
        return '';
    }
}

export function writeLastRead(roomId, messageId, storage = defaultStorage()) {
    try {
        storage?.setItem(`${LAST_READ_PREFIX}${roomId}`, String(messageId));
        return true;
    } catch {
        return false;
    }
}

function isCountable(entry, isOwn) {
    return Boolean(entry) && !isTombstone(entry) && !isLocalEntry(entry)
        && String(entry.kind || 'user') === 'user' && !isOwn(entry);
}

function isLiveEntry(entries, id) {
    const entry = (Array.isArray(entries) ? entries : []).find((item) => item?.id === id);
    return Boolean(entry) && !isTombstone(entry);
}

/**
 * Entries after `lastReadId` that count as unread: other people's messages, never audit messages,
 * tombstones or unsent local entries. A missing or unknown marker means nothing is unread
 * (first visit, or the marked message is gone), so a whole history is never flagged at once.
 */
export function unreadEntries(entries, lastReadId, isOwn = () => false) {
    const list = Array.isArray(entries) ? entries : [];
    if (!lastReadId) return [];
    const at = list.findIndex((entry) => entry?.id === lastReadId);
    if (at < 0) return [];
    return list.slice(at + 1).filter((entry) => isCountable(entry, isOwn));
}

export function latestReadableId(entries) {
    const list = Array.isArray(entries) ? entries : [];
    for (let index = list.length - 1; index >= 0; index -= 1) {
        const entry = list[index];
        if (entry?.id && !isTombstone(entry) && !isLocalEntry(entry)) return String(entry.id);
    }
    return '';
}

/**
 * Tracks the divider and unread count of the selected room. The divider is chosen when unread
 * messages first appear and then stays until the room changes, so scrolling to the bottom
 * (which marks the room read) does not erase it.
 */
export class ChatUnreadTracker {
    constructor({ storage = defaultStorage() } = {}) {
        this.storage = storage;
        this.roomId = '';
        this.lastReadId = '';
        this.dividerId = '';
        this.dividerBaseId = '';
        this.loaded = false;
    }

    /** `entries`: the whole loaded chat of `roomId`, tombstones included. */
    update(roomId, entries, isOwn) {
        if (roomId !== this.roomId) {
            this.roomId = roomId;
            this.lastReadId = roomId ? readLastRead(roomId, this.storage) : '';
            this.dividerId = '';
            this.dividerBaseId = '';
            this.loaded = false;
        }
        const unread = roomId ? unreadEntries(entries, this.lastReadId, isOwn) : [];
        if (!this.dividerId) {
            if (unread.length) {
                this.dividerId = String(unread[0].id);
                this.dividerBaseId = this.lastReadId;
            }
        } else if (!isLiveEntry(entries, this.dividerId)) {
            // The divider message was deleted or is gone: the divider moves to the first message of
            // other people after the marker it was set against, or disappears when none is left.
            const next = unreadEntries(entries, this.dividerBaseId, isOwn)[0];
            this.dividerId = next ? String(next.id) : '';
        }
        if (Array.isArray(entries) && entries.length) this.loaded = true;
        return { dividerId: this.dividerId, count: unread.length };
    }

    /** Stores the newest readable message as read. Returns true when the marker moved. */
    markRead(entries) {
        const id = latestReadableId(entries);
        if (!this.roomId || !id || id === this.lastReadId) return false;
        this.lastReadId = id;
        writeLastRead(this.roomId, id, this.storage);
        return true;
    }
}
