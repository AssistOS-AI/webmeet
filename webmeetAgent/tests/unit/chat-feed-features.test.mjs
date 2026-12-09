import test from 'node:test';
import assert from 'node:assert/strict';
import { renderChatFeed, getChatFeedNode } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';
import { disposeChatFeed, finishChatFeed, prepareChatFeed } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-feed-extras.js';
import { setPendingMessageTarget, getPendingMessageTarget } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-message-link.js';
import { openImageLightbox } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-lightbox.js';
import { feedOwner, installLocalStorage, installNavigator, ROOM } from './chat-feed-fixture.mjs';

const at = (minute) => new Date(2026, 11, 8, 10, minute, 0).toISOString();
const entry = (id, minute, extra = {}) => ({
    id, meetingId: ROOM, authorId: `u-${id}`, authorName: `User ${id}`, kind: 'user', message: `text ${id}`,
    createdAt: at(minute), viewerIsOwner: false, viewerCanDelete: false, reactions: [], ...extra
});

/** One dashboard render pass, like renderFeedLists: prepare, render, finish. */
function render(f, chat, extra = {}) {
    f.owner.state.chat = chat;
    const extras = prepareChatFeed(f.owner, getChatFeedNode);
    renderChatFeed(f.owner, f.target, chat.filter((item) => !item.deletedAt), {
        knownTokens: [], participantId: f.owner.state.session.participantIdentity, emptyMessage: 'Empty',
        lookup: chat, handlers: f.owner.chatComponent.messages, extras, ...extra
    });
    finishChatFeed(f.owner, extras, chat.filter((item) => !item.deletedAt));
    return extras;
}
const node = (f, id) => getChatFeedNode(f.target, id);
const entryOf = (f, id) => node(f, id).querySelector('.webmeet-chat-entry');
const barIds = (f, id) => node(f, id).querySelectorAll('[data-chat-action]').map((b) => b.getAttribute('data-chat-action'));

test('a message that mentions the viewer is highlighted; look-alikes and audit messages are not', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [
        entry('1', 1, { message: 'hello @ana  pop, lunch?' }),
        entry('2', 2, { message: 'hello @Ana Popescu' }),
        entry('3', 3, { message: 'mail ana@ana pop.test' }),
        entry('4', 4, { message: 'no mention here' }),
        entry('5', 5, { message: '@ANA POP', kind: 'event' }),
        entry('6', 6, { message: '(@Ana Pop)' })
    ]);
    const marked = ['1', '2', '3', '4', '5', '6'].filter((id) => entryOf(f, id).classList.contains('webmeet-chat-entry-mention'));
    assert.deepEqual(marked, ['1', '6']);
});

test('the mention highlight follows the viewer name on reused nodes and is off without a name', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    const chat = [entry('1', 1, { message: 'hi @Ana Pop' })];
    render(f, chat);
    const first = node(f, '1');
    assert.equal(entryOf(f, '1').classList.contains('webmeet-chat-entry-mention'), true);
    f.owner.state.session.participant.displayName = 'Bob';
    render(f, chat);
    assert.equal(node(f, '1'), first, 'the node is reused');
    assert.equal(entryOf(f, '1').classList.contains('webmeet-chat-entry-mention'), false);
    f.owner.state.session.participant.displayName = '';
    render(f, chat);
    assert.equal(entryOf(f, '1').classList.contains('webmeet-chat-entry-mention'), false, 'an empty name never matches');
});

test('pending entries are dimmed, failed ones offer Retry and Discard, and neither gets an action bar', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [
        entry('m1', 1),
        entry('local-1', 2, { localState: 'pending', viewerIsOwner: true }),
        entry('local-2', 3, { localState: 'failed', viewerIsOwner: true })
    ]);
    assert.equal(entryOf(f, 'local-1').classList.contains('webmeet-chat-entry-pending'), true);
    assert.equal(entryOf(f, 'local-2').classList.contains('webmeet-chat-entry-failed'), true);
    assert.deepEqual(barIds(f, 'local-1'), []);
    assert.deepEqual(barIds(f, 'local-2'), []);
    assert.equal(node(f, 'local-1').querySelector('.webmeet-chat-send-failed'), null);
    const failed = node(f, 'local-2');
    assert.equal(failed.querySelector('.webmeet-chat-send-failed-label').textContent, 'Failed to send.');
    failed.querySelector('.webmeet-chat-send-retry').dispatch('click');
    failed.querySelector('.webmeet-chat-send-discard').dispatch('click');
    assert.equal(failed.querySelector('.webmeet-chat-send-retry').dataset.localId, 'local-2', 'same data attribute the host actions read');
    assert.deepEqual(f.calls.retried, ['local-2']);
    assert.deepEqual(f.calls.discarded, ['local-2']);
    assert.notEqual(barIds(f, 'm1').length, 0, 'stored messages keep their bar');
});

test('the pending entry loses its dimmed style when the stored copy replaces it', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [entry('local-1', 1, { localState: 'pending' })]);
    render(f, [entry('m9', 1, { message: 'text local-1' })]);
    assert.equal(getChatFeedNode(f.target, 'local-1'), null);
    assert.equal(entryOf(f, 'm9').classList.contains('webmeet-chat-entry-pending'), false);
});

const moreItems = (f, id) => {
    node(f, id).querySelector('[data-chat-action="more"]').dispatch('click');
    return node(f, id).querySelectorAll('[data-chat-more]').map((item) => item.getAttribute('data-chat-more'));
};

test('Pin appears under More only for admins, even when the admin flag arrives after the node was built', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [entry('1', 1)]);
    assert.deepEqual(moreItems(f, '1'), ['copy-link']);
    node(f, '1').querySelector('[data-chat-action="more"]').dispatch('click');
    f.owner.canManageRooms = () => true;
    assert.deepEqual(moreItems(f, '1'), ['pin', 'copy-link']);
    node(f, '1').querySelector('[data-chat-action="more"]').dispatch('click');
    render(f, [entry('2', 2, { kind: 'event' }), entry('local-3', 3, { localState: 'pending' })]);
    assert.equal(node(f, '2').querySelector('[data-chat-action="more"]'), null, 'audit messages can neither be pinned nor linked');
});

test('Pin calls webmeet_chat_pin and applies the returned message; Unpin sends pinned false', async (t) => {
    installLocalStorage(t);
    const f = feedOwner(t, {
        admin: true,
        toolResult: (name, args) => ({ message: entry(args.messageId, 1, { pinnedAt: args.pinned ? at(30) : undefined }) })
    });
    render(f, [entry('1', 1), entry('2', 2, { pinnedAt: at(20) })]);
    const pinMark = node(f, '2').querySelector('.webmeet-chat-pin-icon');
    assert.equal(pinMark.title, 'Pinned message');
    assert.equal(pinMark.getAttribute('role'), 'img', 'the pin mark is named for screen readers');
    assert.ok(pinMark.querySelector('.webmeet-chat-icon-pin'), 'the pin mark draws the pin icon, not an emoji');
    assert.equal(node(f, '1').querySelector('.webmeet-chat-pin-icon'), null);
    moreItems(f, '1');
    assert.equal(node(f, '1').querySelector('[data-chat-more="pin"]').textContent, 'Pin message');
    node(f, '1').querySelector('[data-chat-more="pin"]').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.calls.tools, [{ name: 'webmeet_chat_pin', args: { roomId: ROOM, messageId: '1', pinned: true } }]);
    assert.equal(f.calls.upserted[0].pinnedAt, at(30));
    moreItems(f, '2');
    assert.equal(node(f, '2').querySelector('[data-chat-more="pin"]').textContent, 'Unpin message');
    node(f, '2').querySelector('[data-chat-more="pin"]').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.calls.tools[1].args.pinned, false);
});

test('a failed pin reports the error and applies nothing', async (t) => {
    installLocalStorage(t);
    const f = feedOwner(t, { admin: true, toolResult: () => { throw new Error('Only administrators can pin'); } });
    render(f, [entry('1', 1)]);
    moreItems(f, '1');
    node(f, '1').querySelector('[data-chat-more="pin"]').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.calls.upserted, []);
    assert.match(f.calls.errors[0], /Failed to pin message: Only administrators can pin/);
});

test('the pinned panel lists pinned messages newest pin first and a click jumps to the message', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [
        entry('1', 1, { pinnedAt: at(40), message: 'first pinned' }),
        entry('2', 2),
        entry('3', 3, { pinnedAt: at(50), message: 'second pinned', authorName: 'Zed' }),
        entry('4', 4, { pinnedAt: at(55), deletedAt: at(56) })
    ]);
    const pinsButton = f.header.querySelector('[data-chat-tool="pins"]');
    const panel = f.sidebar.querySelector('.webmeet-chat-panel');
    assert.equal(panel.hidden, true);
    assert.equal(pinsButton.querySelector('.webmeet-chat-tool-count').textContent, '2');
    pinsButton.dispatch('click');
    assert.equal(panel.hidden, false);
    assert.equal(panel.querySelector('.webmeet-chat-panel-title').textContent, 'Pinned messages');
    const rows = panel.querySelectorAll('.webmeet-chat-result');
    assert.deepEqual(rows.map((row) => row.getAttribute('data-message-id')), ['3', '1']);
    assert.equal(rows[0].querySelector('.webmeet-chat-result-author').textContent, 'Zed');
    assert.equal(rows[0].querySelector('.webmeet-chat-result-time').textContent, '08/12/2026 10:03');
    assert.equal(rows[0].querySelector('.webmeet-chat-result-text').textContent, 'second pinned');
    rows[0].dispatch('click');
    assert.equal(node(f, '3').scrolled, 1);
    assert.equal(node(f, '3').classList.contains('webmeet-chat-highlight'), true);
});

test('search supports from: and words, jumps on click, and Escape closes the panel', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [
        entry('1', 1, { authorName: 'Ana Pop', message: 'Budget review at noon' }),
        entry('2', 2, { authorName: 'Bob', message: 'budget numbers attached' }),
        entry('3', 3, { authorName: 'Ana Pop', message: 'Lunch?' }),
        entry('4', 4, { authorName: 'Ana Pop', message: 'gone budget', deletedAt: at(5) })
    ]);
    const searchButton = f.header.querySelector('[data-chat-tool="search"]');
    searchButton.dispatch('click');
    const panel = f.sidebar.querySelector('.webmeet-chat-panel');
    const input = panel.querySelector('.webmeet-chat-panel-input');
    const ids = () => panel.querySelectorAll('.webmeet-chat-result').map((row) => row.getAttribute('data-message-id'));
    const type = (value) => { input.value = value; input.dispatch('input'); };
    type('BUDGET');
    assert.deepEqual(ids(), ['2', '1'], 'case-insensitive, newest first, tombstones skipped');
    type('budget review');
    assert.deepEqual(ids(), ['1'], 'all words must match');
    type('from:ana');
    assert.deepEqual(ids(), ['3', '1']);
    type('from:"Ana Pop" lunch');
    assert.deepEqual(ids(), ['3']);
    type('from:bob lunch');
    assert.deepEqual(ids(), []);
    assert.equal(panel.querySelector('.webmeet-chat-panel-empty').textContent, 'No messages found.');
    type('');
    assert.deepEqual(ids(), [], 'an empty query matches nothing');
    type('numbers');
    panel.querySelector('.webmeet-chat-result').dispatch('click');
    assert.equal(node(f, '2').scrolled, 1);
    assert.equal(node(f, '2').classList.contains('webmeet-chat-highlight'), true);
    const escape = input.dispatch('keydown', { key: 'Escape' });
    assert.equal(panel.hidden, true);
    assert.equal(escape.defaultPrevented, true);
    assert.equal(searchButton.getAttribute('aria-pressed'), 'false');
});

test('search results follow new messages while the panel is open, without rebuilding unchanged rows', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    const chat = [entry('1', 1, { message: 'alpha one' })];
    render(f, chat);
    f.header.querySelector('[data-chat-tool="search"]').dispatch('click');
    const input = f.sidebar.querySelector('.webmeet-chat-panel-input');
    input.value = 'alpha';
    input.dispatch('input');
    const row = f.sidebar.querySelector('.webmeet-chat-result');
    render(f, chat);
    assert.equal(f.sidebar.querySelector('.webmeet-chat-result'), row, 'same content keeps the row');
    render(f, [...chat, entry('2', 2, { message: 'alpha two' })]);
    assert.equal(f.sidebar.querySelectorAll('.webmeet-chat-result').length, 2);
});

test('NEW divider goes before the first unread message of other people and survives marking the room read', (t) => {
    const storage = installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm2' });
    const f = feedOwner(t);
    const chat = [entry('m1', 1), entry('m2', 2), entry('m3', 3), entry('m4', 4, { viewerIsOwner: true }), entry('m5', 5)];
    render(f, chat);
    const dividerOf = (id) => node(f, id).querySelector('.webmeet-chat-new-divider');
    assert.deepEqual(['m1', 'm2', 'm3', 'm4', 'm5'].filter((id) => dividerOf(id)), ['m3']);
    assert.equal(dividerOf('m3').textContent, 'NEW');
    assert.equal(node(f, 'm3').childNodes[0], dividerOf('m3'));
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm5', 'the list is at the bottom, so the room is marked read');
    render(f, chat);
    assert.equal(dividerOf('m3') !== null, true, 'the divider stays until the room changes');
    assert.equal(f.owner.state.chatUnreadByRoom[ROOM], 0);
});

test('the divider sits after the day separator and a grouped message after it starts a new group', (t) => {
    installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm1' });
    const f = feedOwner(t);
    render(f, [entry('m1', 1, { authorId: 'a' }), entry('m2', 2, { authorId: 'a' })]);
    const second = node(f, 'm2');
    assert.equal(second.classList.contains('webmeet-feed-item-grouped'), false, 'the divider breaks the group');
    assert.equal(second.childNodes[0].className, 'webmeet-chat-new-divider');
    const first = node(f, 'm1');
    assert.equal(first.childNodes[0].className, 'webmeet-chat-day-separator');
});

test('without a stored marker nothing is flagged, and the first visit stores the newest message', (t) => {
    const storage = installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [entry('m1', 1), entry('m2', 2)]);
    assert.equal(f.target.childNodes.some((n) => n.querySelector?.('.webmeet-chat-new-divider')), false);
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm2');
});

test('scrolled up: new messages count as unread and show on the room badge; reaching the bottom marks them read', (t) => {
    const storage = installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm1' });
    const f = feedOwner(t);
    const chat = [entry('m1', 1)];
    render(f, chat);
    f.target.scrollTop = 0;
    f.target.scrollHeight = 2000;
    const grown = [...chat, entry('m2', 2), entry('m3', 3, { viewerIsOwner: true }), entry('m4', 4)];
    const before = f.calls.renderedRooms;
    render(f, grown);
    assert.equal(f.owner.state.chatUnreadByRoom[ROOM], 2, 'own messages do not count');
    assert.equal(f.calls.renderedRooms, before + 1, 'the room list re-renders once for the new count');
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm1');
    f.target.scrollTop = 1800;
    f.target.dispatch('scroll');
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm4');
    assert.equal(f.owner.state.chatUnreadByRoom[ROOM], 0);
    render(f, grown);
    assert.equal(f.calls.renderedRooms, before + 2, 'unchanged counts do not re-render the room list');
});

test('nothing is marked read while the sidebar is hidden or the list has no height', (t) => {
    const storage = installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm1' });
    const f = feedOwner(t);
    f.owner.state.chatSidebarVisible = false;
    render(f, [entry('m1', 1), entry('m2', 2)]);
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm1');
    assert.equal(f.owner.state.chatUnreadByRoom[ROOM], 1);
    f.owner.state.chatSidebarVisible = true;
    f.target.clientHeight = 0;
    render(f, [entry('m1', 1), entry('m2', 2)]);
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm1');
});

test('a local entry is never stored as the last read message', (t) => {
    const storage = installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm1' });
    const f = feedOwner(t);
    render(f, [entry('m1', 1), entry('local-9', 2, { localState: 'pending', viewerIsOwner: true })]);
    assert.equal(storage.getItem(`webmeet.chat.lastRead.${ROOM}`), 'm1');
});

test('selecting another room resets the divider and reads that room\'s marker', (t) => {
    const other = 'room_22222222-2222-2222-2222-222222222222';
    installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm1', [`webmeet.chat.lastRead.${other}`]: 'x1' });
    const f = feedOwner(t);
    render(f, [entry('m1', 1), entry('m2', 2)]);
    assert.equal(node(f, 'm2').querySelector('.webmeet-chat-new-divider') !== null, true);
    f.owner.state.selectedMeetingId = other;
    render(f, [entry('x1', 1, { meetingId: other }), entry('x2', 2, { meetingId: other })]);
    assert.equal(node(f, 'x2').querySelector('.webmeet-chat-new-divider') !== null, true);
    assert.equal(node(f, 'x1').querySelector('.webmeet-chat-new-divider'), null);
});

test('Copy message link copies the room link with messageId and reports it', async (t) => {
    installLocalStorage(t);
    const written = [];
    installNavigator(t, { writeText: async (value) => { written.push(value); } });
    const f = feedOwner(t);
    render(f, [entry('msg-1', 1)]);
    moreItems(f, 'msg-1');
    node(f, 'msg-1').querySelector('[data-chat-more="copy-link"]').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(written, [`https://example.test/webmeetAgent/roomLoader.html?roomId=${ROOM}&messageId=msg-1`]);
    assert.deepEqual(f.calls.errors, ['Message link copied to clipboard.']);
});

test('a pending message link scrolls to and highlights the message once it is loaded, then is forgotten', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    setPendingMessageTarget(ROOM, 'm2');
    t.after(() => setPendingMessageTarget('', ''));
    render(f, []);
    assert.equal(getPendingMessageTarget()?.messageId, 'm2', 'kept while the chat is still empty');
    render(f, [entry('m1', 1), entry('m2', 2)]);
    assert.equal(node(f, 'm2').scrolled, 1);
    assert.equal(node(f, 'm2').classList.contains('webmeet-chat-highlight'), true);
    assert.equal(getPendingMessageTarget(), null);
    render(f, [entry('m1', 1), entry('m2', 2)]);
    assert.equal(node(f, 'm2').scrolled, 1, 'it jumps only once');
});

test('a pending message link survives another room being shown first and is dropped after its room was left', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    const other = 'room_33333333-3333-3333-3333-333333333333';
    setPendingMessageTarget(other, 'x2');
    t.after(() => setPendingMessageTarget('', ''));
    render(f, [entry('m1', 1)]);
    assert.notEqual(getPendingMessageTarget(), null, 'a default room rendered before the linked one does not cancel it');
    assert.equal(node(f, 'm1').scrolled, undefined);
    f.owner.state.selectedMeetingId = other;
    render(f, []);
    f.owner.state.selectedMeetingId = ROOM;
    render(f, [entry('m1', 1)]);
    assert.equal(getPendingMessageTarget(), null);
});

test('a pinned message that is grouped under the same author keeps its pin icon outside the hidden meta row', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    render(f, [entry('a1', 1, { authorId: 'same' }), entry('a2', 2, { authorId: 'same', pinnedAt: at(9) })]);
    assert.equal(node(f, 'a2').classList.contains('webmeet-feed-item-grouped'), true);
    const icon = node(f, 'a2').querySelector('.webmeet-chat-pin-icon');
    assert.ok(icon);
    assert.equal(icon.parentNode, entryOf(f, 'a2'));
    assert.equal(icon.closest('.webmeet-chat-meta'), null);
});

test('the NEW divider works on a DOM whose childNodes is a NodeList without Array methods', async () => {
    const { applyUnreadDivider } = await import('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-feed-dom.js');
    const separator = { name: 'separator' };
    const inserted = [];
    const document = globalThis.document;
    globalThis.document = { createElement: () => ({ className: '', attributes: {}, setAttribute() {} }) };
    try {
        const node = { childNodes: { 0: separator, 1: { name: 'entry' }, length: 2, [Symbol.iterator]: function* () { yield this[0]; yield this[1]; } }, insertBefore: (n, before) => inserted.push([n, before]) };
        applyUnreadDivider({ node, separator, newDivider: null }, true);
        assert.equal(inserted.length, 1);
        assert.equal(inserted[0][1].name, 'entry', 'inserted right after the day separator');
    } finally {
        globalThis.document = document;
    }
});

test('storage failures never break rendering', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, configurable: true, writable: true });
    assert.doesNotThrow(() => render(f, [entry('m1', 1), entry('m2', 2)]));
});

test('the NEW divider moves to the next unread message when its message is deleted, and when it disappears', (t) => {
    installLocalStorage(t, { [`webmeet.chat.lastRead.${ROOM}`]: 'm1' });
    const f = feedOwner(t);
    f.target.scrollHeight = 5000;
    const base = [entry('m1', 1), entry('m2', 2), entry('m3', 3), entry('m4', 4)];
    render(f, base);
    f.target.scrollTop = 0;
    const dividerIds = () => ['m1', 'm2', 'm3', 'm4'].filter((id) => node(f, id)?.querySelector('.webmeet-chat-new-divider'));
    assert.deepEqual(dividerIds(), ['m2']);
    render(f, [base[0], { ...base[1], deletedAt: at(9) }, base[2], base[3]]);
    assert.deepEqual(dividerIds(), ['m3'], 'tombstoned divider message: the divider moves on');
    render(f, [base[0], base[3]]);
    assert.deepEqual(dividerIds(), ['m4'], 'a missing divider message: the first unread one gets it');
});

test('disposeChatFeed removes the document and list listeners, disconnects the observer and closes the lightbox', (t) => {
    installLocalStorage(t);
    const observers = [];
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; this.disconnected = false; observers.push(this); } observe() {} disconnect() { this.disconnected = true; } };
    t.after(() => { if (original) globalThis.ResizeObserver = original; else delete globalThis.ResizeObserver; });
    const f = feedOwner(t);
    render(f, [entry('m1', 1)]);
    const count = (target, type) => (target.listeners.get(type) || []).length;
    assert.equal((f.dom.doc.listeners.get('visibilitychange') || []).length, 1);
    assert.equal(count(f.target, 'scroll') >= 1, true);
    openImageLightbox({ host: f.dom.doc.body, src: '/a.png', document: f.dom.doc });
    assert.ok(f.dom.doc.body.querySelector('.webmeet-chat-lightbox-backdrop'));
    f.header.querySelector('[data-chat-tool="pins"]').dispatch('click');
    disposeChatFeed(f.owner);
    assert.equal((f.dom.doc.listeners.get('visibilitychange') || []).length, 0);
    assert.equal(count(f.target, 'scroll'), 0);
    assert.equal(observers[0].disconnected, true);
    assert.equal(f.dom.doc.body.querySelector('.webmeet-chat-lightbox-backdrop'), null);
    assert.equal(f.sidebar.querySelector('.webmeet-chat-panel').hidden, true);
    assert.doesNotThrow(() => disposeChatFeed(f.owner), 'a second call is harmless');
    render(f, [entry('m1', 1)]);
    assert.equal((f.dom.doc.listeners.get('visibilitychange') || []).length, 1, 'a later render registers fresh state');
});

test('search ignores a stray quote from an unterminated from:"name or word', async () => {
    const { parseSearchQuery, searchMessages } = await import('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-search.js');
    assert.deepEqual(parseSearchQuery('from:"ana'), { from: ['ana'], words: [] });
    assert.deepEqual(parseSearchQuery('"budget'), { from: [], words: ['budget'] });
    assert.deepEqual(parseSearchQuery('"two words" from:bob'), { from: ['bob'], words: ['two words'] }, 'a terminated quote still groups');
    assert.deepEqual(searchMessages([entry('1', 1, { authorName: 'Ana Pop' })], 'from:"ana').map((item) => item.id), ['1']);
});
