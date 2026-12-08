// Reply previews. A reply stores only `replyTo: { id }`; the preview is resolved from the
// loaded chat on every render, so an edit or delete of the original shows up at once.

export const REPLY_PREVIEW_MAX = 100;
export const REPLY_DELETED_TEXT = 'Original message was deleted';
export const REPLY_MISSING_TEXT = 'Original message is unavailable';

export function replyToIdOf(entry) {
    const id = entry?.replyTo?.id;
    return typeof id === 'string' ? id.trim() : '';
}

export function isTombstone(entry) {
    return Boolean(entry?.deletedAt);
}

/** Collapses whitespace and keeps at most `max` characters (code points), adding an ellipsis. */
export function truncatePreview(text, max = REPLY_PREVIEW_MAX) {
    const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
    const points = Array.from(flat);
    return points.length > max ? `${points.slice(0, max).join('').trimEnd()}…` : flat;
}

export function indexMessagesById(entries) {
    const index = new Map();
    for (const entry of Array.isArray(entries) ? entries : []) {
        const id = String(entry?.id || '').trim();
        if (id && !index.has(id)) index.set(id, entry);
    }
    return index;
}

/**
 * Returns null for a message that is not a reply, otherwise
 * `{ id, state: 'ok' | 'deleted' | 'missing', authorName, text }`.
 */
export function resolveReplyPreview(entry, index) {
    const id = replyToIdOf(entry);
    if (!id) return null;
    const original = index?.get(id);
    if (!original) return { id, state: 'missing', authorName: '', text: REPLY_MISSING_TEXT };
    if (isTombstone(original)) return { id, state: 'deleted', authorName: '', text: REPLY_DELETED_TEXT };
    return {
        id,
        state: 'ok',
        authorName: String(original.authorName || original.authorId || 'unknown'),
        text: truncatePreview(original.message)
    };
}
