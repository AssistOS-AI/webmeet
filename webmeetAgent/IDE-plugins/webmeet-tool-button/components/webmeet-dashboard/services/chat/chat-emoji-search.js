import { EMOJI_LIST } from './chat-emoji-data.js';

export const RECENT_EMOJI_KEY = 'webmeet.chat.recentEmoji';
export const RECENT_EMOJI_MAX = 24;
const DEFAULT_LIMIT = 24;

const BY_SHORTCODE = new Map();
for (const entry of EMOJI_LIST) {
    for (const name of [entry.name, ...entry.aliases]) BY_SHORTCODE.set(name, entry);
}
const BY_CHAR = new Map(EMOJI_LIST.map((entry) => [entry.char, entry]));

function normalizeQuery(query) {
    return String(query ?? '').trim().toLowerCase().replace(/^:+|:+$/g, '').replace(/\s+/g, '_');
}

export function emojiForShortcode(name) {
    return BY_SHORTCODE.get(normalizeQuery(name))?.char || null;
}

/**
 * Ranked search: shortcode prefix, alias prefix, shortcode substring, alias substring.
 * An empty query returns [] (the picker shows categories instead).
 */
export function searchEmoji(query, { limit = DEFAULT_LIMIT } = {}) {
    const needle = normalizeQuery(query);
    if (!needle) return [];
    const tiers = [[], [], [], []];
    for (const entry of EMOJI_LIST) {
        if (entry.name.startsWith(needle)) tiers[0].push(entry);
        else if (entry.aliases.some((alias) => alias.startsWith(needle))) tiers[1].push(entry);
        else if (entry.name.includes(needle)) tiers[2].push(entry);
        else if (entry.aliases.some((alias) => alias.includes(needle))) tiers[3].push(entry);
    }
    // Exact name first inside the first tier, then shorter names; the sort is stable.
    tiers[0].sort((a, b) => (b.name === needle) - (a.name === needle) || a.name.length - b.name.length);
    const max = Math.max(0, Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_LIMIT);
    return tiers.flat().slice(0, max);
}

const BEFORE_OPENING_COLON = /[\s(\[{<"'\u201c\u2018]/;
const AFTER_CLOSING_COLON = /[\s.,;!?)\]}>"'\u201d\u2019:]/;

// A URL or similar token (`https://h/a:fire:b`, `www.x.test/:fire:`, `mailto:a:fire:`) is never rewritten.
function insideUrlToken(source, index) {
    let start = index;
    while (start > 0 && !/\s/.test(source[start - 1])) start -= 1;
    let end = index;
    while (end < source.length && !/\s/.test(source[end])) end += 1;
    const token = source.slice(start, end);
    return token.includes('://') || /^(?:www\.|mailto:)/i.test(token);
}

/**
 * Turns complete `:name:` tokens into emoji and leaves unknown tokens untouched. A token must
 * stand alone: the opening colon follows the start of the text, whitespace, an opening bracket
 * or quote (or the previous emoji), and the closing colon is followed by the end, whitespace,
 * punctuation or the next token. So `urn:key:1`, `std::vector:key:` and URLs are never rewritten.
 */
export function replaceShortcodes(text) {
    const source = String(text ?? '');
    if (!source.includes(':')) return source;
    const pattern = /:([a-z0-9_+-]+):/gi;
    let result = '';
    let cursor = 0;
    let lastEmojiEnd = -1;
    let match;
    while ((match = pattern.exec(source))) {
        const char = BY_SHORTCODE.get(match[1].toLowerCase())?.char;
        const end = match.index + match[0].length;
        const before = match.index === 0 ? '' : source[match.index - 1];
        const after = end >= source.length ? '' : source[end];
        const standsAlone = (!before || BEFORE_OPENING_COLON.test(before) || lastEmojiEnd === match.index)
            && (!after || AFTER_CLOSING_COLON.test(after))
            && !insideUrlToken(source, match.index);
        if (char && standsAlone) {
            result += source.slice(cursor, match.index) + char;
            cursor = pattern.lastIndex;
            lastEmojiEnd = pattern.lastIndex;
        } else {
            // The closing colon may open the next token, e.g. `:a: :smile:`.
            pattern.lastIndex = end - 1;
        }
    }
    return result + source.slice(cursor);
}

export function getRecentEmoji(storage) {
    try {
        const parsed = JSON.parse(storage?.getItem?.(RECENT_EMOJI_KEY) || '[]');
        if (!Array.isArray(parsed)) return [];
        return [...new Set(parsed)].filter((char) => BY_CHAR.has(char)).slice(0, RECENT_EMOJI_MAX);
    } catch (_) {
        return [];
    }
}

export function recordRecentEmoji(storage, char) {
    const current = getRecentEmoji(storage);
    if (!BY_CHAR.has(char)) return current;
    const next = [char, ...current.filter((item) => item !== char)].slice(0, RECENT_EMOJI_MAX);
    try { storage?.setItem?.(RECENT_EMOJI_KEY, JSON.stringify(next)); } catch (_) { /* Storage may be full or blocked. */ }
    return next;
}
