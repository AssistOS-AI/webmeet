import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    dayKey,
    formatChatTime,
    formatChatTimestamp,
    formatChatTooltip,
    formatDayMonthYear,
    formatDaySeparator,
    toChatDate
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-time-format.js';
import { formatDate } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/dashboard-utils.js';

test('formats timestamps as dd/mm/yyyy HH:mm in 24-hour local time', () => {
    assert.equal(formatChatTimestamp(new Date(2026, 10, 26, 10, 0, 22)), '26/11/2026 10:00');
    assert.equal(formatChatTimestamp(new Date(2026, 0, 5, 9, 7)), '05/01/2026 09:07');
    assert.equal(formatChatTimestamp(new Date(2026, 11, 8, 22, 2)), '08/12/2026 22:02');
    assert.equal(formatDayMonthYear(new Date(2026, 10, 26, 10)), '26/11/2026');
    assert.equal(formatChatTime(new Date(2026, 10, 26, 0, 5)), '00:05');
});

test('tooltip includes seconds', () => {
    assert.equal(formatChatTooltip(new Date(2026, 11, 8, 22, 2, 0)), '08/12/2026 22:02:00');
    assert.equal(formatChatTooltip(new Date(2026, 10, 26, 10, 0, 22)), '26/11/2026 10:00:22');
});

test('day separator uses fixed English weekday names', () => {
    assert.equal(formatDaySeparator(new Date(2026, 10, 26, 10)), 'Thursday, 26/11/2026');
    assert.equal(formatDaySeparator(new Date(2026, 11, 6, 23, 59)), 'Sunday, 06/12/2026');
});

test('dayKey is the zero-padded local day', () => {
    assert.equal(dayKey(new Date(2026, 10, 26, 23, 59)), '2026-11-26');
    assert.equal(dayKey(new Date(2026, 0, 5, 0, 0)), '2026-01-05');
});

test('toChatDate accepts Date, number and string, and rejects empty or invalid input', () => {
    const date = new Date(2026, 10, 26, 10, 0, 22);
    assert.equal(toChatDate(date).getTime(), date.getTime());
    assert.equal(toChatDate(date.getTime()).getTime(), date.getTime());
    assert.equal(toChatDate(date.toISOString()).getTime(), date.getTime());
    assert.equal(toChatDate(''), null);
    assert.equal(toChatDate(null), null);
    assert.equal(toChatDate(undefined), null);
    assert.equal(toChatDate('not a date'), null);
    assert.equal(toChatDate(new Date('x')), null);
});

test('formatDate renders dd/mm/yyyy HH:mm and an empty string for bad input', () => {
    const date = new Date(2026, 10, 26, 10, 0, 22);
    assert.equal(formatDate(date.toISOString()), '26/11/2026 10:00');
    assert.equal(formatDate(date.getTime()), '26/11/2026 10:00');
    assert.equal(formatDate('not a date'), '');
    assert.equal(formatDate(undefined), '');
    assert.equal(formatDate(''), '');
});
