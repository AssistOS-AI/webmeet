import test from 'node:test';
import assert from 'node:assert/strict';
import { computeChatLayout } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-feed-layout.js';
import { filterChatEntries } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';

const at = (h, m, day = 8) => new Date(2026, 11, day, h, m, 0).toISOString();
const msg = (id, authorId, createdAt, extra = {}) => ({ id, authorId, createdAt, message: id, ...extra });

test('same author within 7 minutes is grouped, 8 minutes is not', () => {
    const layout = computeChatLayout([msg('1', 'a', at(10, 0)), msg('2', 'a', at(10, 6)), msg('3', 'a', at(10, 14))]);
    assert.deepEqual(layout.map((item) => item.grouped), [false, true, false]);
});

test('different author is not grouped', () => {
    const layout = computeChatLayout([msg('1', 'a', at(10, 0)), msg('2', 'b', at(10, 1))]);
    assert.equal(layout[1].grouped, false);
});

test('midnight crossing starts a new day and is not grouped', () => {
    const layout = computeChatLayout([msg('1', 'a', at(23, 58, 8)), msg('2', 'a', at(0, 1, 9)), msg('3', 'a', at(0, 2, 9))]);
    assert.deepEqual(layout.map((item) => item.dayStart), [true, true, false]);
    assert.deepEqual(layout.map((item) => item.grouped), [false, false, true]);
    assert.equal(layout[0].dayLabel, 'Tuesday, 08/12/2026');
    assert.equal(layout[1].dayKey, '2026-12-09');
});

test('an event message between two user messages breaks grouping on both sides', () => {
    const layout = computeChatLayout([
        msg('1', 'a', at(10, 0)), msg('2', 'a', at(10, 1), { kind: 'event' }), msg('3', 'a', at(10, 2))
    ]);
    assert.deepEqual(layout.map((item) => item.grouped), [false, false, false]);
});

test('a reply is not grouped', () => {
    const layout = computeChatLayout([msg('1', 'a', at(10, 0)), msg('2', 'a', at(10, 1), { replyTo: '1' })]);
    assert.equal(layout[1].grouped, false);
});

test('Normal mode computes grouping on the filtered list', () => {
    const entries = [msg('1', 'a', at(10, 0)), msg('2', 'a', at(10, 1), { kind: 'event' }), msg('3', 'a', at(10, 2))];
    assert.deepEqual(computeChatLayout(entries).map((item) => item.grouped), [false, false, false]);
    const normal = filterChatEntries(entries, 'normal');
    assert.equal(normal.length, 2);
    assert.deepEqual(computeChatLayout(normal).map((item) => item.grouped), [false, true]);
});

test('entries without a valid timestamp are not grouped and start no day', () => {
    const layout = computeChatLayout([msg('1', 'a', undefined), msg('2', 'a', 'nonsense')]);
    assert.deepEqual(layout.map((item) => [item.grouped, item.dayStart]), [[false, false], [false, false]]);
});

test('time labels use dd/mm/yyyy', () => {
    const [first] = computeChatLayout([msg('1', 'a', at(9, 5))]);
    assert.equal(first.timestamp, '08/12/2026 09:05');
    assert.equal(first.time, '09:05');
    assert.equal(first.tooltip, '08/12/2026 09:05:00');
});

test('consecutive events by one author are never grouped', () => {
    const layout = computeChatLayout([
        msg('1', 'a', at(10, 0), { kind: 'event' }), msg('2', 'a', at(10, 1), { kind: 'event' })
    ]);
    assert.deepEqual(layout.map((item) => item.grouped), [false, false]);
});
