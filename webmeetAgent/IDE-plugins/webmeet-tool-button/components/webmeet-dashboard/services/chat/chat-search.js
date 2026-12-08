// Client-side message search. The browser already holds the whole room chat, so no tool call is made.
import { buildResultRow } from './chat-pins.js';
import { isTombstone } from './chat-reply.js';
import { isLocalEntry } from './chat-pins.js';

export const SEARCH_RESULT_LIMIT = 100;

const TOKEN = /from:"([^"]+)"|from:(\S+)|"([^"]+)"|(\S+)/giu;

const fold = (value) => String(value ?? '').toLocaleLowerCase();
// An unterminated `from:"name` or `"word` keeps its quote in the capture; drop stray quotes at the ends.
const unquote = (value) => String(value).replace(/^"+|"+$/g, '').trim();

/**
 * `from:Ana`, `from:"Ana Pop"` (any of several `from:`) plus plain words or "quoted phrases"
 * that must all occur in the message. Returns `{ from: string[], words: string[] }`.
 */
export function parseSearchQuery(query) {
    const from = [];
    const words = [];
    for (const match of String(query ?? '').matchAll(TOKEN)) {
        const author = match[1] ?? match[2];
        if (author !== undefined) from.push(fold(unquote(author)));
        else words.push(fold(unquote(match[3] ?? match[4])));
    }
    return { from: from.filter(Boolean), words: words.filter(Boolean) };
}

function searchableText(entry) {
    const attachments = Array.isArray(entry?.metadata?.attachments) ? entry.metadata.attachments : [];
    return fold([entry?.message, ...attachments.map((item) => item?.filename)].filter(Boolean).join(' '));
}

/** Matching entries, newest first. An empty query matches nothing. */
export function searchMessages(entries, query, limit = SEARCH_RESULT_LIMIT) {
    const { from, words } = parseSearchQuery(query);
    if (!from.length && !words.length) return [];
    const found = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
        if (!entry || isTombstone(entry) || isLocalEntry(entry)) continue;
        if (from.length) {
            const author = fold(entry.authorName || entry.authorId);
            if (!from.some((name) => author.includes(name))) continue;
        }
        const text = searchableText(entry);
        if (words.every((word) => text.includes(word))) found.push(entry);
    }
    return found.reverse().slice(0, limit);
}

/** Fills `list` with result rows (author, date, excerpt) or a notice. */
export function renderSearchResults(list, results, query, onJump, doc = globalThis.document) {
    list.textContent = '';
    if (!results.length) {
        const empty = doc.createElement('div');
        empty.className = 'webmeet-chat-panel-empty';
        empty.textContent = String(query ?? '').trim() ? 'No messages found.' : 'Type words, or from:Name to filter by author.';
        list.append(empty);
        return;
    }
    for (const entry of results) list.append(buildResultRow(entry, onJump, doc));
}
