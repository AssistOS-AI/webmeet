const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function pad2(value) {
    return String(value).padStart(2, '0');
}

export function toChatDate(value) {
    if (value === null || value === undefined || value === '') return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDayMonthYear(date) {
    return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatChatTime(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatChatTimestamp(date) {
    return `${formatDayMonthYear(date)} ${formatChatTime(date)}`;
}

export function formatChatTooltip(date) {
    return `${formatChatTimestamp(date)}:${pad2(date.getSeconds())}`;
}

export function formatDaySeparator(date) {
    return `${WEEKDAY_NAMES[date.getDay()]}, ${formatDayMonthYear(date)}`;
}

export function dayKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
