import { findMentionRanges } from './chat-autocomplete/index.js';

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"`]+/gi;

function linkAndMentionRanges(text, knownTokens, trimMarkers) {
    const ranges = [];
    for (const match of text.matchAll(URL_PATTERN)) {
        let value = match[0].replace(/[.,;:!?]+$/, '');
        if (trimMarkers) value = value.replace(/[*_~|]+$/, '').replace(/[.,;:!?]+$/, '');
        for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
            while (value.endsWith(close) && value.split(close).length > value.split(open).length) value = value.slice(0, -1);
        }
        try {
            const url = new URL(/^www\./i.test(value) ? `https://${value}` : value);
            if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) continue;
            ranges.push({ start: match.index, end: match.index + value.length, type: 'link', value, href: url.href });
        } catch (_) { /* Leave malformed URLs as plain text. */ }
    }
    const known = new Set(knownTokens);
    for (const range of findMentionRanges(text)) {
        if (known.has(range.token) && !ranges.some((link) => range.start < link.end && range.end > link.start)) {
            ranges.push({ ...range, type: 'mention', value: range.token });
        }
    }
    ranges.sort((a, b) => a.start - b.start);
    return ranges;
}

export function chatTextSegments(value, knownTokens = []) {
    const text = String(value || '');
    const ranges = linkAndMentionRanges(text, knownTokens, false);
    const segments = [];
    let cursor = 0;
    for (const range of ranges) {
        if (range.start > cursor) segments.push({ type: 'text', value: text.slice(cursor, range.start) });
        segments.push({ type: range.type, value: range.value, ...(range.href ? { href: range.href } : {}) });
        cursor = range.end;
    }
    if (cursor < text.length) segments.push({ type: 'text', value: text.slice(cursor) });
    return segments;
}

function createReferenceNode(document, segment) {
    const node = document.createElement(segment.type === 'link' ? 'a' : 'strong');
    node.textContent = segment.value;
    node.className = segment.type === 'link' ? 'webmeet-chat-link' : 'webmeet-chat-mention';
    if (segment.type === 'link') {
        node.href = segment.href;
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
    }
    return node;
}

// ---------------------------------------------------------------------------
// Markdown subset. Text is tokenised once (code spans, escapes, links and
// mentions are atomic), emphasis markers are matched with a single stack pass,
// and the result is built from DOM nodes only. Unmatched markers stay literal.
// ---------------------------------------------------------------------------

const ESCAPABLE = new Set(['\\', '*', '_', '~', '|', '`']);
const MARK_TAG = { '*': 'em', '_': 'em', '**': 'strong', '~~': 's', '||': 'span' };
const WORD_CHAR = /[\p{L}\p{N}]/u;
const SPACE = /\s/;

function tokenizeInline(text, knownTokens) {
    const ranges = linkAndMentionRanges(text, knownTokens, true);
    let rangeIndex = 0;
    const tokens = [];
    const stack = [];
    const open = { '*': 0, '**': 0, '~~': 0, '||': 0, _: 0 };
    const backtickRuns = new Map();
    for (const match of text.matchAll(/`+/g)) {
        const list = backtickRuns.get(match[0].length) || { starts: [], cursor: 0 };
        list.starts.push(match.index);
        backtickRuns.set(match[0].length, list);
    }
    let literal = '';
    const flush = () => { if (literal) { tokens.push({ t: 'text', v: literal }); literal = ''; } };
    const pushMark = (kind, canOpen, canClose) => {
        const index = tokens.length;
        if (canClose && open[kind] > 0) {
            let position = stack.length - 1;
            while (stack[position].kind !== kind) position -= 1;
            const opener = stack[position];
            if (opener.index + 1 === index && tokens[opener.index].t === 'mark') {
                tokens.push({ t: 'mark', kind, v: kind, matched: false });
                return;
            }
            while (stack.length > position + 1) open[stack.pop().kind] -= 1;
            stack.pop();
            open[kind] -= 1;
            tokens[opener.index].matched = true;
            tokens.push({ t: 'mark', kind, v: kind, matched: true, closer: true });
            return;
        }
        const token = { t: 'mark', kind, v: kind, matched: false };
        tokens.push(token);
        if (canOpen) { stack.push({ kind, index }); open[kind] += 1; }
    };
    let i = 0;
    while (i < text.length) {
        while (rangeIndex < ranges.length && ranges[rangeIndex].start < i) rangeIndex += 1;
        const range = ranges[rangeIndex];
        if (range && range.start === i) {
            flush();
            tokens.push({ t: range.type, v: range.value, href: range.href });
            i = range.end;
            rangeIndex += 1;
            continue;
        }
        const ch = text[i];
        if (ch === '\\' && i + 1 < text.length && ESCAPABLE.has(text[i + 1])) {
            literal += text[i + 1];
            i += 2;
            continue;
        }
        if (ch === '`') {
            let end = i;
            while (text[end] === '`') end += 1;
            const length = end - i;
            const list = backtickRuns.get(length);
            while (list.cursor < list.starts.length && list.starts[list.cursor] <= i) list.cursor += 1;
            // A closing run must be exactly the same length and not part of a longer run;
            // runs are grouped by exact length so any later entry qualifies.
            if (list.cursor < list.starts.length) {
                const close = list.starts[list.cursor];
                const content = text.slice(end, close);
                if (content.length) {
                    flush();
                    tokens.push({ t: 'code', v: content });
                    i = close + length;
                    list.cursor += 1;
                    continue;
                }
            }
            literal += text.slice(i, end);
            i = end;
            continue;
        }
        if (ch === '*' || ch === '_' || ch === '~' || ch === '|') {
            let end = i;
            while (text[end] === ch) end += 1;
            const length = end - i;
            const run = text.slice(i, end);
            const prev = i > 0 ? text[i - 1] : '';
            const next = end < text.length ? text[end] : '';
            let canOpen = next !== '' && !SPACE.test(next);
            let canClose = prev !== '' && !SPACE.test(prev);
            if (ch === '_') {
                if (length !== 1) { literal += run; i = end; continue; }
                if (prev && WORD_CHAR.test(prev)) canOpen = false;
                if (next && WORD_CHAR.test(next)) canClose = false;
            }
            if ((ch === '~' || ch === '|') && length !== 2) { literal += run; i = end; continue; }
            if (!canOpen && !canClose) { literal += run; i = end; continue; }
            flush();
            if (ch === '*') {
                const pairs = Math.floor(length / 2);
                const single = length % 2;
                const closing = canClose && (open['*'] > 0 || open['**'] > 0);
                const kinds = closing
                    ? [...Array(pairs).fill('**'), ...(single ? ['*'] : [])]
                    : [...(single ? ['*'] : []), ...Array(pairs).fill('**')];
                for (const kind of kinds) pushMark(kind, canOpen && !closing, closing);
            } else {
                pushMark(ch === '_' ? '_' : run, canOpen, canClose);
            }
            i = end;
            continue;
        }
        literal += ch;
        i += 1;
    }
    flush();
    return tokens;
}

function toggleSpoiler(node) {
    const revealed = !node.classList.contains('webmeet-chat-spoiler-revealed');
    node.classList.toggle('webmeet-chat-spoiler-revealed', revealed);
    node.setAttribute?.('aria-expanded', revealed ? 'true' : 'false');
}

function makeSpoiler(document) {
    const node = document.createElement('span');
    node.className = 'webmeet-chat-spoiler';
    node.tabIndex = 0;
    node.setAttribute?.('role', 'button');
    node.setAttribute?.('aria-expanded', 'false');
    node.addEventListener?.('click', (event) => {
        if (event?.target?.closest?.('a')) return;
        toggleSpoiler(node);
    });
    node.addEventListener?.('keydown', (event) => {
        if (event?.target !== node || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault?.();
        toggleSpoiler(node);
    });
    return node;
}

function appendInline(container, text, knownTokens) {
    const document = container.ownerDocument;
    const tokens = tokenizeInline(text, knownTokens);
    const parents = [container];
    const append = (node) => parents[parents.length - 1].append(node);
    let pending = '';
    const flush = () => { if (pending) { append(document.createTextNode(pending)); pending = ''; } };
    for (const token of tokens) {
        if (token.t === 'text') { pending += token.v; continue; }
        if (token.t === 'mark') {
            if (!token.matched) { pending += token.v; continue; }
            flush();
            if (token.closer) { parents.pop(); continue; }
            const node = token.kind === '||' ? makeSpoiler(document) : document.createElement(MARK_TAG[token.kind]);
            append(node);
            parents.push(node);
            continue;
        }
        flush();
        if (token.t === 'code') {
            const node = document.createElement('code');
            node.className = 'webmeet-chat-code';
            node.textContent = token.v;
            append(node);
        } else {
            append(createReferenceNode(document, { type: token.t, value: token.v, href: token.href }));
        }
    }
    flush();
}

function fenceStart(line) {
    if (!line.startsWith('```')) return null;
    const rest = line.slice(3);
    if (rest.trimEnd().endsWith('```')) return null; // single-line span handled inline
    const lang = /^\s*([\w+#.-]{1,30})(?:\s|$)/.exec(rest);
    return { lang: lang ? lang[1] : '' };
}

function appendBlocks(container, text, knownTokens) {
    const document = container.ownerDocument;
    const lines = text.split('\n');
    let plain = [];
    const flushPlain = () => {
        if (plain.length) appendInline(container, plain.join('\n'), knownTokens);
        plain = [];
    };
    let index = 0;
    while (index < lines.length) {
        const line = lines[index];
        const fence = fenceStart(line);
        if (fence) {
            let close = -1;
            for (let j = index + 1; j < lines.length; j += 1) {
                if (lines[j].trimEnd().endsWith('```')) { close = j; break; }
            }
            if (close > -1) {
                flushPlain();
                const body = lines.slice(index + 1, close + 1);
                const last = body[body.length - 1].trimEnd();
                body[body.length - 1] = last.slice(0, -3);
                if (body[body.length - 1] === '') body.pop();
                const pre = document.createElement('pre');
                pre.className = 'webmeet-chat-code-block';
                const code = document.createElement('code');
                if (fence.lang) code.className = `language-${fence.lang}`;
                code.textContent = body.join('\n');
                pre.append(code);
                container.append(pre);
                index = close + 1;
                continue;
            }
        }
        if (line.startsWith('> ')) {
            flushPlain();
            const quoted = [];
            while (index < lines.length && lines[index].startsWith('> ')) { quoted.push(lines[index].slice(2)); index += 1; }
            const quote = document.createElement('blockquote');
            quote.className = 'webmeet-chat-quote';
            appendInline(quote, quoted.join('\n'), knownTokens);
            container.append(quote);
            continue;
        }
        plain.push(line);
        index += 1;
    }
    flushPlain();
}

export function appendChatText(container, value, knownTokens = []) {
    appendBlocks(container, String(value || ''), knownTokens);
}
