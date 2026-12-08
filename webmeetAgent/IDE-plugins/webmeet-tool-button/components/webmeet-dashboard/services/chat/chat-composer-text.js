import { replaceShortcodes } from './chat-emoji-search.js';

// Pure text and sizing helpers of the chat composer. Nothing here touches the network.

export const COMPOSER_MAX_LINES = 8;
export const COMPOSER_MIN_HEIGHT = 40;
const DEFAULT_LINE_HEIGHT = 19;
const DEFAULT_PADDING_Y = 18;

/**
 * Inserts `text` at the caret (or over the selection) and moves the caret behind it.
 * Returns the new `{ value, cursor }`. A missing selection appends.
 */
export function insertTextAtCaret(input, text) {
    const value = String(input?.value ?? '');
    const insert = String(text ?? '');
    const from = Number.isInteger(input?.selectionStart) ? input.selectionStart : value.length;
    const to = Number.isInteger(input?.selectionEnd) ? input.selectionEnd : from;
    const start = Math.max(0, Math.min(from, to, value.length));
    const end = Math.max(start, Math.min(Math.max(from, to), value.length));
    const next = value.slice(0, start) + insert + value.slice(end);
    const cursor = start + insert.length;
    if (input) {
        input.value = next;
        try { input.setSelectionRange?.(cursor, cursor); } catch (_) { /* Selection support is best effort. */ }
    }
    return { value: next, cursor };
}

/**
 * Splits text into `{ code, text }` segments. Code is a fenced block (a line that starts with
 * three backticks and no closing run on the same line, up to the next line that ends with
 * three backticks) or an inline span closed by a backtick run of the same length. The rules
 * mirror the message renderer, so `:smile:` inside what it draws as code is never rewritten.
 */
export function splitCodeSegments(text) {
    const source = String(text ?? '');
    const segments = [];
    const push = (code, value) => {
        if (!value) return;
        const last = segments[segments.length - 1];
        if (last && last.code === code) last.text += value;
        else segments.push({ code, text: value });
    };
    const lines = source.split('\n');
    let plain = [];
    // A plain run that precedes a fence keeps its newline, so the segments rebuild the text.
    const flushPlain = (beforeFence) => {
        if (!plain.length) return;
        splitInline(plain.join('\n') + (beforeFence ? '\n' : ''), push);
        plain = [];
    };
    let index = 0;
    while (index < lines.length) {
        const line = lines[index];
        const opensFence = line.startsWith('```') && !line.slice(3).trimEnd().endsWith('```');
        let close = -1;
        if (opensFence) {
            for (let next = index + 1; next < lines.length; next += 1) {
                if (lines[next].trimEnd().endsWith('```')) { close = next; break; }
            }
        }
        if (close > -1) {
            flushPlain(true);
            push(true, lines.slice(index, close + 1).join('\n') + (close + 1 < lines.length ? '\n' : ''));
            index = close + 1;
            continue;
        }
        plain.push(line);
        index += 1;
    }
    flushPlain(false);
    return segments;
}

function splitInline(text, push) {
    const runs = new Map();
    for (const match of text.matchAll(/`+/g)) {
        const entry = runs.get(match[0].length) || { starts: [], cursor: 0 };
        entry.starts.push(match.index);
        runs.set(match[0].length, entry);
    }
    let literalFrom = 0;
    let i = 0;
    while (i < text.length) {
        if (text[i] !== '`') { i += 1; continue; }
        let end = i;
        while (text[end] === '`') end += 1;
        const length = end - i;
        const entry = runs.get(length);
        while (entry.cursor < entry.starts.length && entry.starts[entry.cursor] <= i) entry.cursor += 1;
        const close = entry.cursor < entry.starts.length ? entry.starts[entry.cursor] : -1;
        if (close > -1 && close > end) {
            push(false, text.slice(literalFrom, i));
            push(true, text.slice(i, close + length));
            i = close + length;
            literalFrom = i;
            entry.cursor += 1;
            continue;
        }
        i = end;
    }
    push(false, text.slice(literalFrom));
}

/** Replaces complete `:name:` shortcodes with emoji everywhere except in code. */
export function replaceShortcodesOutsideCode(text) {
    const source = String(text ?? '');
    if (!source.includes(':')) return source;
    return splitCodeSegments(source)
        .map((segment) => (segment.code ? segment.text : replaceShortcodes(segment.text)))
        .join('');
}

/**
 * Height of a composer that shows `contentHeight` of text: it grows with the content up to
 * `maxLines` lines and then scrolls. `overflow` is what the textarea should do with the rest.
 */
export function computeComposerLayout({
    contentHeight = 0,
    lineHeight = DEFAULT_LINE_HEIGHT,
    paddingY = DEFAULT_PADDING_Y,
    maxLines = COMPOSER_MAX_LINES,
    minHeight = COMPOSER_MIN_HEIGHT
} = {}) {
    const maxHeight = Math.round(lineHeight * maxLines + paddingY);
    const wanted = Math.max(minHeight, Math.ceil(contentHeight));
    return {
        height: Math.min(wanted, maxHeight),
        maxHeight,
        overflow: wanted > maxHeight ? 'auto' : 'hidden'
    };
}

function readMetrics(input) {
    const style = typeof globalThis.getComputedStyle === 'function' && input?.ownerDocument
        ? globalThis.getComputedStyle(input)
        : null;
    const number = (value, fallback) => (Number.isFinite(parseFloat(value)) ? parseFloat(value) : fallback);
    const fontSize = number(style?.fontSize, 14);
    const lineHeight = number(style?.lineHeight, fontSize * 1.35);
    const paddingY = number(style?.paddingTop, 9) + number(style?.paddingBottom, 9);
    const borderY = number(style?.borderTopWidth, 0) + number(style?.borderBottomWidth, 0);
    return { lineHeight, paddingY, borderY, contentBox: style?.boxSizing === 'content-box' };
}

/**
 * Sizes the composer to its content (inline styles, because the stylesheet caps the height
 * below eight lines) and sizes every mirror element, such as the highlight overlay, alike.
 */
export function fitComposerHeight(input, mirrors = [], { maxLines = COMPOSER_MAX_LINES } = {}) {
    if (!input?.style) return null;
    // Collapse first so scrollHeight reports the content, not the previous height. Not 'auto':
    // that keeps the textarea's `rows` and would never shrink below them.
    input.style.height = '0px';
    const metrics = readMetrics(input);
    const layout = computeComposerLayout({
        contentHeight: Number(input.scrollHeight) || 0,
        lineHeight: metrics.lineHeight,
        paddingY: metrics.paddingY + metrics.borderY,
        maxLines
    });
    const subtract = metrics.contentBox ? metrics.paddingY + metrics.borderY : 0;
    input.style.height = `${layout.height - subtract}px`;
    input.style.maxHeight = `${layout.maxHeight - subtract}px`;
    input.style.overflowY = layout.overflow;
    for (const mirror of mirrors) {
        if (!mirror?.style) continue;
        mirror.style.height = `${layout.height}px`;
        mirror.style.maxHeight = `${layout.maxHeight}px`;
    }
    return layout;
}
