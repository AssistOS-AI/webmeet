// Reaction state helpers and chips. The server owns the truth; `applyReactionChange`
// only produces the optimistic copy shown until the tool result replaces it.

export const REACTION_MAX_UNITS = 16;
// Same rule as `normalizeReactionEmoji` in lib/services/roomMessageActions.mjs.
const REACTABLE = /^\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\u{FE0F}|\u{20E3})*(?:\u{200D}\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\u{FE0F})*)*$/u;
const SEGMENTER = typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

/** One pictographic grapheme (skin tone, ZWJ, VS16) of at most 16 UTF-16 units; flags and keycaps are refused. */
export function isReactableEmoji(value) {
    const text = String(value ?? '');
    if (!text || text.length > REACTION_MAX_UNITS || !REACTABLE.test(text)) return false;
    return !SEGMENTER || [...SEGMENTER.segment(text)].length === 1;
}

export function findReaction(entry, emoji) {
    return (Array.isArray(entry?.reactions) ? entry.reactions : []).find((reaction) => reaction?.emoji === emoji) || null;
}

export function viewerHasReacted(entry, emoji) {
    return findReaction(entry, emoji)?.viewerReacted === true;
}

/** Returns a new entry with the viewer's reaction added or removed; the input is never mutated. */
export function applyReactionChange(entry, emoji, action, viewerName = 'You') {
    const current = Array.isArray(entry?.reactions) ? entry.reactions : [];
    const existing = current.find((reaction) => reaction?.emoji === emoji);
    const name = String(viewerName || 'You');
    if (action === 'add') {
        if (existing?.viewerReacted) return entry;
        const reactions = existing
            ? current.map((reaction) => (reaction === existing
                ? { ...reaction, count: Number(reaction.count || 0) + 1, viewerReacted: true, names: [...(reaction.names || []), name] }
                : reaction))
            : [...current, { emoji, count: 1, viewerReacted: true, names: [name] }];
        return { ...entry, reactions };
    }
    if (!existing?.viewerReacted) return entry;
    const reactions = [];
    for (const reaction of current) {
        if (reaction !== existing) {
            reactions.push(reaction);
            continue;
        }
        const count = Math.max(0, Number(reaction.count || 0) - 1);
        if (!count) continue;
        const names = [...(reaction.names || [])];
        const at = names.indexOf(name);
        if (at >= 0) names.splice(at, 1);
        reactions.push({ ...reaction, count, viewerReacted: false, names });
    }
    return { ...entry, reactions };
}

function chipTitle(reaction) {
    const names = Array.isArray(reaction.names) ? reaction.names.filter(Boolean) : [];
    return names.length ? names.join(', ') : `${reaction.count} reaction${reaction.count === 1 ? '' : 's'}`;
}

/**
 * Builds the reaction row of a message from DOM nodes only. Returns null without reactions.
 * `onToggle(emoji)` and `onAdd(button)` are only wired when `canReact` is true.
 */
export function renderReactionChips(entry, { canReact = false, onToggle, onAdd, document: doc = globalThis.document } = {}) {
    const reactions = (Array.isArray(entry?.reactions) ? entry.reactions : []).filter((reaction) => reaction?.emoji && reaction.count > 0);
    if (!reactions.length) return null;
    const row = doc.createElement('div');
    row.className = 'webmeet-chat-reactions';
    for (const reaction of reactions) {
        const chip = doc.createElement('button');
        chip.type = 'button';
        chip.className = reaction.viewerReacted ? 'webmeet-chat-reaction webmeet-chat-reaction-active' : 'webmeet-chat-reaction';
        chip.title = chipTitle(reaction);
        chip.setAttribute?.('aria-pressed', reaction.viewerReacted ? 'true' : 'false');
        chip.setAttribute?.('aria-label', `${reaction.emoji} ${reaction.count}: ${chipTitle(reaction)}`);
        chip.setAttribute?.('data-reaction-emoji', reaction.emoji);
        const glyph = doc.createElement('span');
        glyph.className = 'webmeet-chat-reaction-emoji';
        glyph.textContent = reaction.emoji;
        const count = doc.createElement('span');
        count.className = 'webmeet-chat-reaction-count';
        count.textContent = String(reaction.count);
        chip.append(glyph);
        chip.append(count);
        if (canReact && typeof onToggle === 'function') chip.addEventListener?.('click', () => onToggle(reaction.emoji));
        else chip.disabled = true;
        row.append(chip);
    }
    if (canReact && typeof onAdd === 'function') {
        const add = doc.createElement('button');
        add.type = 'button';
        add.className = 'webmeet-chat-reaction webmeet-chat-reaction-add';
        add.textContent = '+';
        add.title = 'Add reaction';
        add.setAttribute?.('aria-label', 'Add reaction');
        add.addEventListener?.('click', () => onAdd(add));
        row.append(add);
    }
    return row;
}
