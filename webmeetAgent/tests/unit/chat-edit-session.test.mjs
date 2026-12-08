import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, messageTemplateOwner } from './chat-dom-fixture.mjs';
import { ChatEditSession } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-edit-session.js';
import { ChatMessageController } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-message-controller.js';
import { handleComposerActionKey } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-composer-keys.js';
import { getChatFeedNode, renderChatFeed } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';

function sessionFixture(t, { onSave = async () => {} } = {}) {
    const dom = installDom(t);
    const host = dom.doc.createElement('div');
    const textContainer = dom.doc.createElement('div');
    textContainer.textContent = 'hello';
    host.append(textContainer);
    const ended = [];
    const errors = [];
    const saves = [];
    const session = new ChatEditSession({
        document: dom.doc,
        onSave: async (id, text) => { saves.push([id, text]); await onSave(id, text); },
        onEnd: (id, how) => ended.push([id, how]),
        onError: (message) => errors.push(message)
    });
    return { dom, host, textContainer, session, ended, errors, saves };
}

const key = (name, extra = {}) => ({ key: name, ...extra });

test('editing swaps the text for a textarea in place and Escape restores it', (t) => {
    const f = sessionFixture(t);
    assert.equal(f.session.start({ id: 'm1', text: 'hello', textContainer: f.textContainer }), true);
    const textarea = f.host.querySelector('textarea');
    assert.equal(f.textContainer.hidden, true);
    assert.equal(textarea.value, 'hello');
    assert.equal(textarea.maxLength, 4000);
    const event = textarea.dispatch('keydown', key('Escape'));
    assert.equal(event.defaultPrevented, true);
    assert.equal(f.host.querySelector('textarea'), null);
    assert.equal(f.textContainer.hidden, false);
    assert.deepEqual(f.ended, [['m1', 'cancelled']]);
    assert.deepEqual(f.saves, []);
});

test('Enter saves the trimmed text, Shift+Enter does not, and the editor closes after the save', async (t) => {
    const f = sessionFixture(t);
    f.session.start({ id: 'm1', text: 'hello', textContainer: f.textContainer });
    const textarea = f.host.querySelector('textarea');
    textarea.value = '  hello world \n';
    const newline = textarea.dispatch('keydown', key('Enter', { shiftKey: true }));
    assert.equal(newline.defaultPrevented, false);
    assert.deepEqual(f.saves, []);
    textarea.dispatch('keydown', key('Enter'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.saves, [['m1', 'hello world']]);
    assert.equal(f.session.id, '');
    assert.equal(f.host.querySelector('textarea'), null);
    assert.deepEqual(f.ended, [['m1', 'saved']]);
});

test('an IME composition Enter does not save', (t) => {
    const f = sessionFixture(t);
    f.session.start({ id: 'm1', text: 'hello', textContainer: f.textContainer });
    f.host.querySelector('textarea').dispatch('keydown', key('Enter', { isComposing: true }));
    assert.deepEqual(f.saves, []);
});

test('an empty or unchanged edit makes no tool call', async (t) => {
    const f = sessionFixture(t);
    f.session.start({ id: 'm1', text: 'hello', textContainer: f.textContainer });
    const textarea = f.host.querySelector('textarea');
    textarea.value = '   ';
    await f.session.save();
    assert.equal(f.errors.length, 1);
    assert.equal(f.session.isEditing('m1'), true);
    textarea.value = 'hello ';
    await f.session.save();
    assert.deepEqual(f.saves, []);
    assert.equal(f.session.isEditing('m1'), false);
});

test('a failed save keeps the editor open with the typed text and reports the error', async (t) => {
    const f = sessionFixture(t, { onSave: async () => { throw new Error('boom'); } });
    f.session.start({ id: 'm1', text: 'hello', textContainer: f.textContainer });
    const textarea = f.host.querySelector('textarea');
    textarea.value = 'changed';
    await f.session.save();
    assert.equal(f.session.isEditing('m1'), true);
    assert.equal(textarea.disabled, false);
    assert.equal(textarea.value, 'changed');
    assert.match(f.errors[0], /Failed to edit message: boom/);
    assert.deepEqual(f.ended, []);
});

test('only one message is edited at a time', (t) => {
    const f = sessionFixture(t);
    const other = f.dom.doc.createElement('div');
    f.host.append(other);
    f.session.start({ id: 'm1', text: 'a', textContainer: f.textContainer });
    f.session.start({ id: 'm2', text: 'b', textContainer: other });
    assert.equal(f.session.id, 'm2');
    assert.equal(f.textContainer.hidden, false);
    assert.equal(f.host.querySelectorAll('textarea').length, 1);
});

const at = (m) => new Date(2026, 11, 8, 10, m, 0).toISOString();
const entry = (id, authorId, minute, extra = {}) => ({ id, authorId, authorName: authorId, kind: 'user', message: `text ${id}`, createdAt: at(minute), viewerIsOwner: false, viewerCanDelete: false, reactions: [], ...extra });
const feedOptions = (extra = {}) => ({ knownTokens: [], participantId: 'p-1', emptyMessage: 'Empty', ...extra });

function feedFixture(t, chat) {
    const dom = installDom(t);
    const owner = messageTemplateOwner(dom);
    const target = dom.doc.createElement('div');
    Object.assign(target, { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const state = { chat };
    let controller;
    const rerender = () => renderChatFeed(owner, target, state.chat, feedOptions({ lookup: state.chat, handlers: controller, editSession: controller.editSession }));
    controller = new ChatMessageController({
        runTool: async () => ({ message: { ...state.chat[0], message: 'saved' } }),
        getState: () => state,
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => ({ participantIdentity: 'p-1' }),
        upsertChatMessage: (message) => { const i = state.chat.findIndex((e) => e.id === message.id); if (i >= 0) state.chat[i] = message; else state.chat.push(message); rerender(); },
        renderFeedLists: rerender,
        getFeedNode: (id) => getChatFeedNode(target, id),
        setError: () => {}
    });
    rerender();
    return { dom, target, state, controller, rerender };
}

test('a refresh does not replace the node being edited, even when its entry changed', (t) => {
    const f = feedFixture(t, [entry('m1', 'u', 1, { viewerIsOwner: true })]);
    const node = getChatFeedNode(f.target, 'm1');
    assert.equal(f.controller.startEdit(f.state.chat[0]), true);
    const textarea = node.querySelector('textarea');
    textarea.value = 'half typed';
    f.state.chat[0] = { ...f.state.chat[0], reactions: [{ emoji: '👍', count: 1, viewerReacted: false, names: ['Bob'] }] };
    f.rerender();
    assert.equal(getChatFeedNode(f.target, 'm1'), node, 'same node');
    assert.equal(node.querySelector('textarea'), textarea);
    assert.equal(textarea.value, 'half typed');
    textarea.dispatch('keydown', key('Escape'));
    const rebuilt = getChatFeedNode(f.target, 'm1');
    assert.notEqual(rebuilt, node, 'after the edit ends the changed entry is rendered');
    assert.equal(rebuilt.querySelectorAll('.webmeet-chat-reaction').length > 0, true);
});

test('the edit ends when the edited message disappears from the feed', (t) => {
    const f = feedFixture(t, [entry('m1', 'u', 1, { viewerIsOwner: true })]);
    f.controller.startEdit(f.state.chat[0]);
    f.state.chat[0] = { id: 'm1', kind: 'user', createdAt: at(1), deletedAt: at(2), reactions: [] };
    f.rerender();
    assert.equal(f.controller.editSession.id, '');
});

test('a saved edit renders the server text on a rebuilt node with the (edited) label', async (t) => {
    const f = feedFixture(t, [entry('m1', 'u', 1, { viewerIsOwner: true })]);
    const calls = [];
    f.controller.runTool = async (name, args) => {
        calls.push({ name, args });
        return { message: entry('m1', 'u', 1, { viewerIsOwner: true, message: 'saved text', editedAt: at(5) }) };
    };
    const original = getChatFeedNode(f.target, 'm1');
    f.controller.startEdit(f.state.chat[0]);
    original.querySelector('textarea').value = 'saved text';
    await f.controller.editSession.save();
    assert.deepEqual(calls, [{ name: 'webmeet_chat_edit', args: { roomId: 'room-1', messageId: 'm1', message: 'saved text' } }]);
    const rebuilt = getChatFeedNode(f.target, 'm1');
    assert.notEqual(rebuilt, original);
    assert.equal(rebuilt.querySelector('textarea'), null);
    const text = rebuilt.querySelector('[data-role="chat-text"]');
    assert.match(text.textContent, /saved text\(edited\)/);
    assert.equal(rebuilt.querySelector('.webmeet-chat-edited').title, 'Edited 08/12/2026 10:05:00');
});

test('a guest edit uses the _guest tool with the participant id', async (t) => {
    const f = feedFixture(t, [entry('m1', 'g', 1, { viewerIsOwner: true })]);
    const calls = [];
    f.controller.isGuestSession = () => true;
    f.controller.runTool = async (name, args) => { calls.push({ name, args }); return { message: { ...f.state.chat[0], message: 'x' } }; };
    await f.controller.commitEdit('m1', 'x');
    assert.deepEqual(calls, [{ name: 'webmeet_chat_edit_guest', args: { roomId: 'room-1', participantId: 'p-1', messageId: 'm1', message: 'x' } }]);
});

function composerEvent(extra = {}) {
    return { key: 'ArrowUp', target: { matches: (selector) => selector === '#webmeetChatInput', value: '' }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
}

test('Up-arrow in an empty composer edits the newest own editable message', (t) => {
    const f = feedFixture(t, [
        entry('m1', 'u', 1, { viewerIsOwner: true }),
        entry('m2', 'u', 2, { viewerIsOwner: true, metadata: { attachments: [{ kind: 'image' }] } }),
        entry('m3', 'other', 3),
        entry('m4', 'u', 4, { viewerIsOwner: true, kind: 'event' })
    ]);
    const event = composerEvent();
    assert.equal(handleComposerActionKey(event, f.controller), true);
    assert.equal(event.defaultPrevented, true);
    assert.equal(f.controller.editSession.id, 'm1', 'skips attachments, other people and audit messages');
});

test('Up-arrow does nothing with typed text, modifiers, composition or nothing to edit', (t) => {
    const f = feedFixture(t, [entry('m1', 'u', 1, { viewerIsOwner: true })]);
    const typed = composerEvent({ target: { matches: () => true, value: 'draft' } });
    assert.equal(handleComposerActionKey(typed, f.controller), false);
    for (const extra of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }]) {
        assert.equal(handleComposerActionKey(composerEvent(extra), f.controller), false);
    }
    assert.equal(f.controller.editSession.id, '');
    const none = feedFixture(t, [entry('m9', 'other', 1)]);
    assert.equal(handleComposerActionKey(composerEvent(), none.controller), false);
});

test('a signed-in owner or admin can edit and delete without having joined the call', async (t) => {
    const f = feedFixture(t, [entry('m1', 'u', 1, { viewerIsOwner: true, viewerCanDelete: true })]);
    const calls = [];
    f.controller.getSession = () => null;
    f.controller.runTool = async (name, args) => { calls.push({ name, args }); return { message: { ...f.state.chat[0], message: 'x' } }; };
    await f.controller.commitEdit('m1', 'x');
    await f.controller.deleteMessage('m1');
    assert.deepEqual(calls, [
        { name: 'webmeet_chat_edit', args: { roomId: 'room-1', messageId: 'm1', message: 'x' } },
        { name: 'webmeet_chat_delete', args: { roomId: 'room-1', messageId: 'm1' } }
    ]);
});

test('a guest without a participant id cannot call the guest tools', async (t) => {
    const f = feedFixture(t, [entry('m1', 'g', 1, { viewerIsOwner: true })]);
    f.controller.isGuestSession = () => true;
    f.controller.getSession = () => null;
    f.controller.runTool = async () => { throw new Error('must not be called'); };
    await assert.rejects(() => f.controller.commitEdit('m1', 'x'), /Join the meeting first/);
});

test('focus returns to the composer when an edit ends', (t) => {
    const f = feedFixture(t, [entry('m1', 'u', 1, { viewerIsOwner: true })]);
    const input = f.dom.doc.createElement('textarea');
    f.controller.setElements({ chatInput: input });
    f.controller.startEdit(f.state.chat[0]);
    f.controller.editSession.cancel();
    assert.equal(f.dom.doc.activeElement, input);
});
