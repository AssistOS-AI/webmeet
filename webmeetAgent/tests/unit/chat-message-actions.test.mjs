import test from 'node:test';
import assert from 'node:assert/strict';
import { copyText } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-message-actions.js';

test('copy writes the message text to the clipboard', async () => {
    const written = [];
    const ok = await copyText('hello world', { clipboard: { writeText: async (value) => { written.push(value); } }, doc: null });
    assert.equal(ok, true);
    assert.deepEqual(written, ['hello world']);
});

function fakeDocument(execResult = true) {
    const calls = { appended: [], removed: 0, commands: [], value: null };
    const area = {
        style: {}, setAttribute() {}, select() {}, remove() { calls.removed += 1; },
        set value(v) { calls.value = v; }, get value() { return calls.value; }
    };
    const doc = {
        body: { append: (node) => calls.appended.push(node) },
        createElement: () => area,
        execCommand: (name) => { calls.commands.push([name, calls.appended.includes(area)]); return execResult; },
        getSelection: () => null
    };
    return { doc, calls };
}

test('copy falls back to a hidden textarea when navigator.clipboard is missing', async () => {
    const { doc, calls } = fakeDocument();
    assert.equal(await copyText('legacy text', { clipboard: undefined, doc }), true);
    assert.equal(calls.value, 'legacy text');
    assert.deepEqual(calls.commands, [['copy', true]]);
    assert.equal(calls.removed, 1);
});

test('copy falls back when the clipboard write is rejected', async () => {
    const { doc, calls } = fakeDocument();
    const clipboard = { writeText: async () => { throw new Error('denied'); } };
    assert.equal(await copyText('x', { clipboard, doc }), true);
    assert.equal(calls.commands.length, 1);
});

test('copy reports failure when neither path works', async () => {
    assert.equal(await copyText('x', { clipboard: undefined, doc: fakeDocument(false).doc }), false);
    assert.equal(await copyText('x', { clipboard: undefined, doc: null }), false);
});

// --- slice B: action bar visibility, More menu, delete confirmation ---

import { installDom } from './chat-dom-fixture.mjs';
import { attachMessageActions, MORE_ITEMS, moreItems, visibleActionIds } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-message-actions.js';
import { confirmDeleteMessage } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-delete-dialog.js';

const handlers = () => {
    const log = [];
    const proxy = new Proxy({}, { get: (_t, name) => (...args) => log.push([name, ...args.map((arg) => (arg && arg.id) || arg)]) });
    return { proxy, log };
};
const own = { id: 'm1', kind: 'user', message: 'hello', viewerIsOwner: true, viewerCanDelete: true };
const ctx = (entry, extra = {}) => ({ entry, text: entry.message, joined: true, handlers: {}, ...extra });

test('Edit needs viewerIsOwner on a text message; attachments and audit messages never get it', () => {
    assert.equal(visibleActionIds(ctx(own)).includes('edit'), true);
    assert.equal(visibleActionIds(ctx({ ...own, viewerIsOwner: false })).includes('edit'), false);
    assert.equal(visibleActionIds(ctx({ ...own, metadata: { attachments: [{ kind: 'file' }] } })).includes('edit'), false);
    assert.equal(visibleActionIds(ctx({ ...own, kind: 'event' })).includes('edit'), false);
    assert.equal(visibleActionIds(ctx({ ...own, deletedAt: 'x' })).includes('edit'), false);
});

test('Delete (under More) needs viewerCanDelete; More disappears without it', () => {
    assert.equal(visibleActionIds(ctx(own)).includes('more'), true);
    assert.equal(visibleActionIds(ctx({ ...own, viewerCanDelete: false })).includes('more'), false);
    assert.equal(visibleActionIds(ctx({ ...own, viewerIsOwner: false, viewerCanDelete: true })).includes('more'), true, 'an admin can delete another person\'s message');
});

test('Copy is always there; React and Reply need a joined viewer and a user message', () => {
    assert.deepEqual(visibleActionIds(ctx({ ...own, viewerIsOwner: false, viewerCanDelete: false }, { joined: false })), ['copy']);
    assert.deepEqual(visibleActionIds(ctx({ ...own, kind: 'event', viewerIsOwner: false, viewerCanDelete: false })), ['copy']);
    assert.deepEqual(visibleActionIds(ctx({ ...own, viewerIsOwner: false, viewerCanDelete: false })), ['react', 'reply', 'copy']);
    assert.deepEqual(visibleActionIds({ entry: own, text: 'x', joined: true }), ['copy'], 'no controller, no controller-backed actions');
});

test('the bar routes React, Reply, Edit and Delete to the message controller on one delegated listener', (t) => {
    const dom = installDom(t);
    const { proxy, log } = handlers();
    const host = dom.doc.createElement('div');
    const node = dom.doc.createElement('div');
    const bar = attachMessageActions(host, { entry: own, text: 'hello', node, joined: true, handlers: proxy });
    assert.equal([...bar.listeners.values()].flat().length, 1);
    const click = (selector, init = {}) => {
        const button = bar.querySelector(selector);
        return button.dispatch('click', init);
    };
    click('[data-chat-action="reply"]');
    click('[data-chat-action="react"]');
    click('[data-chat-action="edit"]');
    assert.deepEqual(log.map((row) => row[0]), ['setReplyTarget', 'openReactionPicker', 'startEdit']);
    assert.equal(log[2][2], node, 'edit starts on the message node');
    assert.equal(bar.querySelector('.webmeet-chat-more-menu'), null);
    click('[data-chat-action="more"]');
    const item = bar.querySelector('[data-chat-more="delete"]');
    assert.equal(item.textContent, 'Delete message');
    item.dispatch('click');
    assert.deepEqual(log.at(-1), ['requestDelete', 'm1', { skipConfirm: false }]);
    assert.equal(bar.querySelector('.webmeet-chat-more-menu'), null, 'the menu closes after a choice');
});

test('Shift+click on Delete skips the confirmation', (t) => {
    const dom = installDom(t);
    const { proxy, log } = handlers();
    const bar = attachMessageActions(dom.doc.createElement('div'), { entry: own, text: 'hello', joined: true, handlers: proxy });
    bar.querySelector('[data-chat-action="more"]').dispatch('click');
    bar.querySelector('[data-chat-more="delete"]').dispatch('click', { shiftKey: true });
    assert.deepEqual(log.at(-1), ['requestDelete', 'm1', { skipConfirm: true }]);
});

test('the delete dialog resolves true on Delete, false on Cancel, Escape and a backdrop click, and shows the text safely', async (t) => {
    const dom = installDom(t);
    const entry = { authorName: 'Ana', message: '<img src=x onerror=alert(1)>' };
    const run = async (act) => {
        const pending = confirmDeleteMessage({ host: dom.doc.body, entry, document: dom.doc });
        const backdrop = dom.doc.body.querySelector('.webmeet-chat-dialog-backdrop');
        assert.equal(backdrop.querySelector('.webmeet-chat-dialog-preview').textContent, 'Ana<img src=x onerror=alert(1)>');
        act(backdrop);
        const result = await pending;
        assert.equal(dom.doc.body.querySelector('.webmeet-chat-dialog-backdrop'), null);
        return result;
    };
    assert.equal(await run((b) => b.querySelector('.webmeet-chat-dialog-confirm').dispatch('click')), true);
    assert.equal(await run((b) => b.querySelector('.webmeet-chat-dialog-cancel').dispatch('click')), false);
    assert.equal(await run((b) => b.dispatch('keydown', { key: 'Escape' })), false);
    assert.equal(await run((b) => b.dispatch('click', { target: b })), false);
});

test('the message controller confirms before deleting unless asked to skip', async () => {
    const { ChatMessageController } = await import('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-message-controller.js');
    const calls = [];
    let answer = false;
    const controller = new ChatMessageController({
        runTool: async (name, args) => { calls.push({ name, args }); return { message: { id: 'm1', kind: 'user', deletedAt: 'x' } }; },
        getState: () => ({ chat: [own] }),
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => ({ participantIdentity: 'p-1' }),
        upsertChatMessage: () => {},
        confirmDelete: async () => answer
    });
    assert.equal(await controller.requestDelete(own), false);
    assert.deepEqual(calls, []);
    answer = true;
    assert.equal(await controller.requestDelete(own), true);
    assert.equal(calls[0].name, 'webmeet_chat_delete');
    calls.length = 0;
    answer = false;
    assert.equal(await controller.requestDelete(own, { skipConfirm: true }), true);
    assert.equal(calls.length, 1);
    assert.equal(await controller.requestDelete({ ...own, viewerCanDelete: false }, { skipConfirm: true }), false, 'the flag is checked before any call');
});

// --- slices C and D: direct Delete button, More menu Escape, Pin and Copy link items ---

test('a Delete (trash) button sits on the hover bar when the viewer may delete, and Shift+click skips the dialog', (t) => {
    const dom = installDom(t);
    const { proxy, log } = handlers();
    assert.deepEqual(visibleActionIds(ctx({ ...own, viewerCanDelete: false })).includes('delete'), false);
    assert.deepEqual(visibleActionIds(ctx(own)).slice(-2), ['delete', 'more'], 'Delete stays in More as well');
    const bar = attachMessageActions(dom.doc.createElement('div'), { entry: own, text: 'hello', joined: true, handlers: proxy });
    const trash = bar.querySelector('[data-chat-action="delete"]');
    assert.equal(trash.getAttribute('aria-label'), 'Delete message');
    trash.dispatch('click');
    assert.deepEqual(log.at(-1), ['requestDelete', 'm1', { skipConfirm: false }]);
    trash.dispatch('click', { shiftKey: true });
    assert.deepEqual(log.at(-1), ['requestDelete', 'm1', { skipConfirm: true }]);
    bar.querySelector('[data-chat-action="more"]').dispatch('click');
    assert.equal(bar.querySelector('[data-chat-more="delete"]').className.includes('webmeet-chat-more-item-danger'), true);
});

test('Escape closes the More menu and puts focus back on the More button; other keys do not', (t) => {
    const dom = installDom(t);
    const { proxy } = handlers();
    const bar = attachMessageActions(dom.doc.createElement('div'), { entry: own, text: 'hello', joined: true, handlers: proxy });
    const more = bar.querySelector('[data-chat-action="more"]');
    more.dispatch('click');
    const menu = bar.querySelector('.webmeet-chat-more-menu');
    assert.equal(dom.doc.activeElement, menu.querySelector('.webmeet-chat-more-item'), 'focus moves into the menu');
    menu.dispatch('keydown', { key: 'ArrowDown' });
    assert.ok(bar.querySelector('.webmeet-chat-more-menu'));
    const event = menu.querySelector('.webmeet-chat-more-item').dispatch('keydown', { key: 'Escape' });
    assert.equal(event.defaultPrevented, true);
    assert.equal(bar.querySelector('.webmeet-chat-more-menu'), null);
    assert.equal(dom.doc.activeElement, more);
    assert.equal([...bar.listeners.values()].flat().length, 1, 'the bar keeps one delegated listener');
});

test('Pin needs an admin and a stored user message; its label follows the pinned state', () => {
    const base = { ...own, viewerCanDelete: false };
    const withPin = (extra) => ctx(base, { pinMessage: () => {}, isAdmin: () => true, ...extra });
    assert.equal(moreItems(withPin({})).some((item) => item.id === 'pin'), true);
    assert.equal(moreItems(withPin({ isAdmin: () => false })).some((item) => item.id === 'pin'), false);
    assert.equal(moreItems(withPin({ isAdmin: undefined })).some((item) => item.id === 'pin'), false);
    assert.equal(moreItems(ctx({ ...base, kind: 'event' }, { pinMessage: () => {}, isAdmin: () => true })).some((item) => item.id === 'pin'), false);
    assert.equal(moreItems(ctx({ ...base, id: 'local-1', localState: 'failed' }, { pinMessage: () => {}, isAdmin: () => true })).some((item) => item.id === 'pin'), false);
    const pin = MORE_ITEMS.find((item) => item.id === 'pin');
    assert.equal(pin.label(withPin({ isPinned: false })), 'Pin message');
    assert.equal(pin.label(withPin({ isPinned: true })), 'Unpin message');
    const calls = [];
    pin.run(withPin({ isPinned: true, pinMessage: (entry, pinned) => calls.push([entry.id, pinned]) }));
    assert.deepEqual(calls, [['m1', false]]);
});

test('Copy message link needs the dashboard link builder and a real message id', () => {
    const link = () => 'https://x.test/?messageId=m1';
    const ids = (context) => moreItems(context).map((item) => item.id);
    assert.deepEqual(ids(ctx({ ...own, viewerCanDelete: false })), []);
    assert.deepEqual(ids(ctx({ ...own, viewerCanDelete: false }, { messageLink: link })), ['copy-link']);
    assert.deepEqual(ids(ctx({ ...own, id: 'local-4', viewerCanDelete: false }, { messageLink: link })), []);
    assert.deepEqual(ids(ctx({ ...own, kind: 'event', viewerCanDelete: false }, { messageLink: link })), [], 'no link for audit messages');
    assert.deepEqual(ids(ctx({ ...own, id: 'bad id/with space', viewerCanDelete: false }, { messageLink: link })), []);
});
