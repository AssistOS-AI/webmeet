import { dayKey, formatChatTime, formatChatTimestamp, formatChatTooltip, formatDaySeparator, toChatDate } from './chat-time-format.js';

export const CHAT_GROUP_WINDOW_MS = 7 * 60 * 1000;

function entryKind(entry) {
    return String(entry?.kind || 'user');
}

function entryAuthor(entry) {
    return String(entry?.authorId || entry?.authorName || '').trim();
}

function isReply(entry) {
    return entry?.replyTo !== undefined && entry?.replyTo !== null && entry.replyTo !== '';
}

export function joinsPreviousGroup(previous, entry, previousDate, date) {
    if (!previous || !previousDate || !date) return false;
    if (isReply(entry) || entryKind(entry) === 'event' || entryKind(previous) === 'event') return false;
    const author = entryAuthor(entry);
    if (!author || author !== entryAuthor(previous)) return false;
    if (entryKind(entry) !== entryKind(previous)) return false;
    const elapsed = date.getTime() - previousDate.getTime();
    if (elapsed < 0 || elapsed > CHAT_GROUP_WINDOW_MS) return false;
    return dayKey(date) === dayKey(previousDate);
}

/**
 * Computes presentation data for an already filtered, ordered list of chat entries.
 * Entries without a valid timestamp are never grouped and never start a day.
 */
export function computeChatLayout(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const layout = [];
    let previous = null;
    let previousDate = null;
    let previousDay = '';
    for (const entry of list) {
        const date = toChatDate(entry?.createdAt);
        const key = date ? dayKey(date) : '';
        layout.push({
            date,
            dayKey: key,
            dayStart: Boolean(date) && key !== previousDay,
            dayLabel: date ? formatDaySeparator(date) : '',
            grouped: joinsPreviousGroup(previous, entry, previousDate, date),
            timestamp: date ? formatChatTimestamp(date) : '',
            tooltip: date ? formatChatTooltip(date) : '',
            time: date ? formatChatTime(date) : ''
        });
        previous = entry;
        previousDate = date;
        if (date) previousDay = key;
    }
    return layout;
}

export function layoutSignature(item) {
    return `${item.grouped ? 'g' : 'n'}|${item.dayStart ? item.dayKey : ''}`;
}
