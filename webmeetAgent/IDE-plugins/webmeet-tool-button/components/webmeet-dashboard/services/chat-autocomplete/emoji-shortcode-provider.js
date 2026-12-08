const SHORTCODE_TOKEN = /^[a-z0-9_+-]{2,}$/i;
const MAX_SUGGESTIONS = 8;

/**
 * `:smi` suggests emoji. The trigger needs two or more shortcode characters, so a colon in
 * ordinary text (":)", "note: ...") never opens the menu. Selecting inserts the emoji itself.
 */
export function applyEmojiSelection(value, char, triggerInfo) {
    const text = typeof value === 'string' ? value : '';
    const start = Number.isInteger(triggerInfo?.triggerIndex) ? triggerInfo.triggerIndex : -1;
    if (start < 0 || text.charAt(start) !== ':' || !char) return null;
    const end = start + 1 + String(triggerInfo?.token || '').length;
    const tail = text.slice(end);
    const spacer = /^\s/.test(tail) ? '' : ' ';
    const insert = `${char}${spacer}`;
    return {
        value: text.slice(0, start) + insert + tail,
        cursor: start + insert.length
    };
}

export function createEmojiShortcodeProvider({ searchEmoji } = {}) {
    if (typeof searchEmoji !== 'function') return null;
    return {
        trigger: ':',
        groupLabel: 'Emoji',
        getSuggestions(value, caret, triggerInfo) {
            const token = String(triggerInfo?.token || '');
            if (triggerInfo?.trigger !== ':' || !SHORTCODE_TOKEN.test(token)) return [];
            return searchEmoji(token, { limit: MAX_SUGGESTIONS }).map((entry) => ({
                label: `${entry.char} :${entry.name}:`,
                description: '',
                group: 'Emoji',
                applySelection: (current, currentTriggerInfo) => applyEmojiSelection(current, entry.char, currentTriggerInfo)
            }));
        }
    };
}
