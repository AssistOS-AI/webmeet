// Presentation only: a message that names the viewer as `@<display name>` is highlighted.
// Nothing here routes the text anywhere (DS008: `@word` never becomes a provider call).

const patterns = new Map();
const NAME_CHAR = '[\\p{L}\\p{N}_]';

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive `@name` that is not glued to another letter, digit or underscore on either side. */
function mentionPattern(name) {
    let pattern = patterns.get(name);
    if (!pattern) {
        pattern = new RegExp(`(?<!${NAME_CHAR})@${escapeRegExp(name).replace(/\s+/g, '\\s+')}(?!${NAME_CHAR})`, 'iu');
        if (patterns.size > 50) patterns.clear();
        patterns.set(name, pattern);
    }
    return pattern;
}

export function mentionsViewer(text, displayName) {
    const name = String(displayName ?? '').trim();
    if (!name) return false;
    const value = String(text ?? '');
    if (!value.includes('@')) return false;
    return mentionPattern(name).test(value);
}

/** Only user messages are highlighted; audit (`event`) messages and tombstones never are. */
export function entryMentionsViewer(entry, displayName) {
    if (!entry || entry.deletedAt || String(entry.kind || 'user') !== 'user') return false;
    return mentionsViewer(entry.message, displayName);
}
