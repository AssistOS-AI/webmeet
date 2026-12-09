/**
 * Initials avatar of a chat author: one or two letters and a hue, both taken from the display name
 * (the author id when there is no name). Deriving both from the name keeps a message's avatar the
 * same while it goes from pending, which carries the call identity, to saved, which carries the
 * account id. Hues come from a fixed set of well-separated colors that keep white initials readable.
 */
export const AVATAR_HUES = Object.freeze([210, 258, 300, 340, 18, 40, 140, 178]);

function hashText(value) {
    let hash = 0x811c9dc5;
    for (const char of value) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
    return hash;
}

export function chatAvatarFor(entry) {
    const name = String(entry?.authorName || entry?.authorId || '').trim();
    const words = name.replace(/@.*$/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const first = (word) => Array.from(word)[0] || '';
    const initials = words.length > 1
        ? `${first(words[0])}${first(words[words.length - 1])}`
        : first(words[0] || '?');
    const key = (name || String(entry?.authorId || '') || '?').toLowerCase();
    return { initials: initials.toUpperCase() || '?', hue: AVATAR_HUES[hashText(key) % AVATAR_HUES.length] };
}

export function applyChatAvatar(node, entry) {
    if (!node) return;
    const { initials, hue } = chatAvatarFor(entry);
    node.textContent = initials;
    node.style?.setProperty?.('--webmeet-chat-avatar-hue', String(hue));
}
