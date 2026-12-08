// Pinned messages: who may pin, the tool call, and the "Pinned messages" list.
import { formatChatTimestamp, toChatDate } from './chat-time-format.js';
import { isTombstone, truncatePreview } from './chat-reply.js';

export const PIN_TOOL = 'webmeet_chat_pin';
export const PIN_EXCERPT_MAX = 140;

export function isPinned(entry) {
    return Boolean(entry?.pinnedAt) && !isTombstone(entry);
}

export function isLocalEntry(entry) {
    return Boolean(entry?.localState) || String(entry?.id || '').startsWith('local-');
}

/** Admins only (decision Q7). Audit messages, tombstones and unsent local entries cannot be pinned. */
export function canPinEntry(entry, isAdmin) {
    return isAdmin === true
        && Boolean(String(entry?.id || '').trim())
        && String(entry?.kind || 'user') === 'user'
        && !isTombstone(entry)
        && !isLocalEntry(entry);
}

/** Pinned user messages, most recently pinned first. */
export function pinnedEntries(entries) {
    return (Array.isArray(entries) ? entries : [])
        .filter((entry) => isPinned(entry) && String(entry?.kind || 'user') === 'user')
        .sort((left, right) => String(right.pinnedAt).localeCompare(String(left.pinnedAt)));
}

const inFlight = new Set();

/**
 * Calls `webmeet_chat_pin` and applies the returned message with `upsert`.
 * `deps`: { runTool, roomId, upsert, notify }. Resolves true when the server accepted the change.
 */
export async function setPinned(deps, entry, pinned) {
    const { runTool, roomId, upsert, notify } = deps || {};
    const messageId = String(entry?.id || '').trim();
    const key = `${roomId}:${messageId}`;
    if (!messageId || !roomId || typeof runTool !== 'function' || inFlight.has(key)) return false;
    inFlight.add(key);
    try {
        const result = await runTool(PIN_TOOL, { roomId, messageId, pinned: pinned === true });
        if (!result?.message || typeof result.message !== 'object') throw new Error('The server returned no message.');
        upsert?.(result.message);
        return true;
    } catch (error) {
        notify?.(`Failed to ${pinned ? 'pin' : 'unpin'} message: ${error?.message || error}`);
        return false;
    } finally {
        inFlight.delete(key);
    }
}

/** One clickable result row (shared by the pinned list and search): author, time, excerpt. */
export function buildResultRow(entry, onJump, doc = globalThis.document) {
    const row = doc.createElement('button');
    row.type = 'button';
    row.className = 'webmeet-chat-result';
    row.setAttribute?.('data-message-id', String(entry.id));
    const head = doc.createElement('span');
    head.className = 'webmeet-chat-result-head';
    const author = doc.createElement('strong');
    author.className = 'webmeet-chat-result-author';
    author.textContent = String(entry.authorName || entry.authorId || 'unknown');
    const time = doc.createElement('span');
    time.className = 'webmeet-chat-result-time';
    const date = toChatDate(entry.createdAt);
    time.textContent = date ? formatChatTimestamp(date) : '';
    head.append(author);
    head.append(time);
    const text = doc.createElement('span');
    text.className = 'webmeet-chat-result-text';
    const attachments = Array.isArray(entry.metadata?.attachments) ? entry.metadata.attachments : [];
    text.textContent = truncatePreview(entry.message || attachments.map((item) => item?.filename).filter(Boolean).join(', '), PIN_EXCERPT_MAX);
    row.append(head);
    row.append(text);
    row.addEventListener?.('click', () => onJump?.(String(entry.id)));
    return row;
}

/** Fills `list` with the pinned messages; an empty chat shows a notice. DOM nodes only. */
export function renderPinnedList(list, entries, onJump, doc = globalThis.document) {
    list.textContent = '';
    const pinned = pinnedEntries(entries);
    if (!pinned.length) {
        const empty = doc.createElement('div');
        empty.className = 'webmeet-chat-panel-empty';
        empty.textContent = 'No pinned messages in this room.';
        list.append(empty);
        return pinned;
    }
    for (const entry of pinned) list.append(buildResultRow(entry, onJump, doc));
    return pinned;
}
