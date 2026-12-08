import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, messageTemplateOwner } from './chat-dom-fixture.mjs';
import {
    REPLY_DELETED_TEXT,
    indexMessagesById,
    resolveReplyPreview,
    truncatePreview
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-reply.js';
import { ChatMessageController } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-message-controller.js';
import { ChatComponent } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-component.js';
import { handleComposerActionKey } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-composer-keys.js';
import { highlightMessage } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-message-view.js';
import { filterChatEntries, getChatFeedNode, renderChatFeed } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';

const at = (m) => new Date(2026, 11, 8, 10, m, 0).toISOString();
const msg = (id, authorId, minute, extra = {}) => ({ id, authorId, authorName: authorId.toUpperCase(), kind: 'user', message: `text ${id}`, createdAt: at(minute), viewerIsOwner: false, viewerCanDelete: false, reactions: [], ...extra });
const tombstone = (id, minute) => ({ id, kind: 'user', createdAt: at(minute), deletedAt: at(minute + 1), reactions: [], viewerIsOwner: false, viewerCanDelete: false });

function feed(t, chat) {
    const dom = installDom(t);
    const owner = messageTemplateOwner(dom);
    const target = dom.doc.createElement('div');
    Object.assign(target, { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const render = (entries = chat) => renderChatFeed(owner, target, filterChatEntries(entries), { knownTokens: [], participantId: 'p-1', emptyMessage: 'Empty', lookup: entries });
    render();
    return { dom, target, render };
}

const replyLine = (node) => node.querySelector('.webmeet-chat-reply');

test('previews are the first 100 characters on one line', () => {
    const long = `${'a'.repeat(98)}\n\n  bcdef`;
    const preview = truncatePreview(long);
    assert.equal(Array.from(preview).length, 101);
    assert.equal(preview.endsWith('…'), true);
    assert.equal(truncatePreview('short\ntext'), 'short text');
});

test('resolveReplyPreview reports ok, deleted and missing originals', () => {
    const index = indexMessagesById([msg('a', 'ana', 1), tombstone('b', 2)]);
    assert.equal(resolveReplyPreview(msg('r', 'x', 3), index), null);
    assert.deepEqual(resolveReplyPreview(msg('r', 'x', 3, { replyTo: { id: 'a' } }), index), { id: 'a', state: 'ok', authorName: 'ANA', text: 'text a' });
    assert.equal(resolveReplyPreview(msg('r', 'x', 3, { replyTo: { id: 'b' } }), index).text, REPLY_DELETED_TEXT);
    assert.equal(resolveReplyPreview(msg('r', 'x', 3, { replyTo: { id: 'zz' } }), index).state, 'missing');
});

test('a tombstone is not rendered but a reply to it says the original was deleted', (t) => {
    const f = feed(t, [msg('a', 'ana', 1), tombstone('b', 2), msg('r', 'bob', 3, { replyTo: { id: 'b' } })]);
    assert.equal(f.target.childNodes.length, 2);
    assert.equal(getChatFeedNode(f.target, 'b'), null);
    const line = replyLine(getChatFeedNode(f.target, 'r'));
    assert.equal(line.textContent, 'Original message was deleted');
    assert.equal(line.tag, 'div', 'a deleted original is not a jump target');
});

test('the reply preview shows the author and the first 100 characters of the original', (t) => {
    const original = msg('a', 'ana', 1, { message: 'x'.repeat(150) });
    const f = feed(t, [original, msg('r', 'bob', 2, { replyTo: { id: 'a' } })]);
    const line = replyLine(getChatFeedNode(f.target, 'r'));
    assert.equal(line.querySelector('.webmeet-chat-reply-author').textContent, 'ANA');
    assert.equal(line.querySelector('.webmeet-chat-reply-text').textContent, `${'x'.repeat(100)}…`);
});

test('a reply node is rebuilt when its original is edited or deleted, while unrelated nodes are reused', (t) => {
    const chat = [msg('a', 'ana', 1), msg('c', 'cy', 2), msg('r', 'bob', 3, { replyTo: { id: 'a' } })];
    const f = feed(t, chat);
    const unrelated = getChatFeedNode(f.target, 'c');
    const reply = getChatFeedNode(f.target, 'r');
    chat[0] = { ...chat[0], message: 'changed', editedAt: at(9) };
    f.render(chat);
    assert.equal(getChatFeedNode(f.target, 'c'), unrelated);
    assert.notEqual(getChatFeedNode(f.target, 'r'), reply);
    assert.equal(replyLine(getChatFeedNode(f.target, 'r')).querySelector('.webmeet-chat-reply-text').textContent, 'changed');
    chat[0] = tombstone('a', 1);
    f.render(chat);
    assert.equal(replyLine(getChatFeedNode(f.target, 'r')).textContent, REPLY_DELETED_TEXT);
    assert.equal(getChatFeedNode(f.target, 'c'), unrelated);
});

test('clicking a live preview scrolls to the original and highlights it briefly', (t) => {
    const f = feed(t, [msg('a', 'ana', 1), msg('r', 'bob', 2, { replyTo: { id: 'a' } })]);
    const original = getChatFeedNode(f.target, 'a');
    replyLine(getChatFeedNode(f.target, 'r')).dispatch('click');
    assert.equal(original.scrolled, 1);
    assert.equal(original.classList.contains('webmeet-chat-highlight'), true);
    const timers = [];
    highlightMessage(original, { setTimer: (fn, ms) => { timers.push([fn, ms]); } });
    assert.equal(timers[0][1] > 0, true);
    timers[0][0]();
    assert.equal(original.classList.contains('webmeet-chat-highlight'), false);
});

function replyController(t, chat) {
    const dom = installDom(t);
    const state = { chat };
    const bar = dom.doc.createElement('div');
    bar.hidden = true;
    const name = dom.doc.createElement('strong');
    const text = dom.doc.createElement('span');
    const cancel = dom.doc.createElement('button');
    const input = dom.doc.createElement('textarea');
    const controller = new ChatMessageController({
        getState: () => state,
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => ({ participantIdentity: 'p-1' }),
        runTool: async () => ({})
    });
    controller.setElements({ chatReplyBar: bar, chatReplyName: name, chatReplyText: text, chatReplyCancel: cancel, chatInput: input });
    return { controller, bar, name, text, cancel, input, state };
}

test('Reply shows the reply bar, clearReply (the cancel button action) hides it and Escape in the composer cancels it', (t) => {
    const f = replyController(t, [msg('a', 'ana', 1)]);
    assert.equal(f.controller.setReplyTarget(f.state.chat[0]), true);
    assert.equal(f.bar.hidden, false);
    assert.equal(f.name.textContent, 'ANA');
    assert.equal(f.text.textContent, 'text a');
    f.controller.clearReply({ focus: true });
    assert.equal(f.bar.hidden, true);
    assert.equal(f.controller.getReplyToId(), '');
    f.controller.setReplyTarget(f.state.chat[0]);
    const input = { matches: (selector) => selector === '#webmeetChatInput', value: 'draft' };
    const event = { key: 'Escape', target: input, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    assert.equal(handleComposerActionKey(event, f.controller), true);
    assert.equal(f.controller.getReplyToId(), '');
    assert.equal(handleComposerActionKey({ ...event, defaultPrevented: false }, f.controller), false, 'nothing left to cancel');
});

test('Escape closes an open emoji picker before it cancels the reply', (t) => {
    const f = replyController(t, [msg('a', 'ana', 1)]);
    f.controller.setReplyTarget(f.state.chat[0]);
    let closed = 0;
    f.controller.picker = { isOpen: true, close() { closed += 1; this.isOpen = false; } };
    const event = () => ({ key: 'Escape', target: { matches: () => true }, defaultPrevented: false, preventDefault() {} });
    handleComposerActionKey(event(), f.controller);
    assert.equal(closed, 1);
    assert.equal(f.controller.getReplyToId(), 'a');
    handleComposerActionKey(event(), f.controller);
    assert.equal(f.controller.getReplyToId(), '');
});

test('the reply target is dropped when the original is deleted or the room changes', (t) => {
    const f = replyController(t, [msg('a', 'ana', 1)]);
    f.controller.setReplyTarget(f.state.chat[0]);
    f.controller.reconcile(f.state.chat);
    assert.equal(f.controller.getReplyToId(), 'a');
    f.controller.reconcile([tombstone('a', 1)]);
    assert.equal(f.controller.getReplyToId(), '');
    f.controller.setReplyTarget(f.state.chat[0]);
    f.controller.getSelectedMeeting = () => ({ id: 'room-2' });
    f.controller.reconcile(f.state.chat);
    assert.equal(f.controller.getReplyToId(), '');
});

test('replies need a joined viewer and a real user message', (t) => {
    const f = replyController(t, []);
    assert.equal(f.controller.setReplyTarget(msg('e', 'sys', 1, { kind: 'event' })), false);
    assert.equal(f.controller.setReplyTarget(tombstone('d', 1)), false);
    f.controller.getSession = () => null;
    assert.equal(f.controller.setReplyTarget(msg('a', 'ana', 1)), false);
});

function componentFixture({ guest = false } = {}) {
    const state = { chat: [], session: { participantIdentity: 'p-1', participant: { displayName: 'Ana' } } };
    const calls = [];
    const publicCalls = [];
    const component = new ChatComponent({
        isGuestSession: () => guest,
        sendPublicChat: async (roomId, message) => { publicCalls.push([roomId, message]); return { message: msg('g1', 'p-1', 1, { message }) }; },
        getState: () => state,
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => state.session,
        renderFeedLists: () => {},
        getRoom: () => null,
        runTool: async (name, args) => { calls.push({ name, args }); return { message: msg('n1', 'u', 2, { message: args.message }) }; }
    });
    component.elements = { chatInput: { value: 'answer' } };
    component.messages.replyTarget = { id: 'orig', meetingId: 'room-1', authorName: 'ANA', text: 'x' };
    return { component, calls, publicCalls, state };
}

test('sending with a reply target adds replyToId and clears the reply', async () => {
    const f = componentFixture();
    await f.component.sendChat();
    assert.deepEqual(f.calls, [{ name: 'webmeet_chat_send', args: { roomId: 'room-1', message: 'answer', replyToId: 'orig' } }]);
    assert.equal(f.component.messages.getReplyToId(), '');
});

test('a guest reply uses webmeet_chat_send_guest with the participant id; a plain guest send keeps the shared path', async () => {
    const f = componentFixture({ guest: true });
    await f.component.sendChat();
    assert.deepEqual(f.calls, [{ name: 'webmeet_chat_send_guest', args: { roomId: 'room-1', participantId: 'p-1', message: 'answer', replyToId: 'orig' } }]);
    assert.deepEqual(f.publicCalls, []);
    f.component.elements.chatInput.value = 'plain';
    await f.component.sendChat();
    assert.deepEqual(f.publicCalls, [['room-1', 'plain']]);
});

test('/robo and /event commands never carry the reply target', async () => {
    const f = componentFixture();
    f.component.elements.chatInput.value = '/event noop';
    f.component.resolveActiveBoardId = async () => 'board-1';
    await f.component.sendChat();
    assert.equal(f.calls[0].name, 'webmeet_event_command');
    assert.equal('replyToId' in f.calls[0].args, false);
    assert.equal(f.component.messages.getReplyToId(), 'orig', 'the reply survives a command');
});

test('a failed send keeps its text and reply target in a failed entry that retries', async () => {
    const f = componentFixture();
    const errors = [];
    f.component.setError = (message) => errors.push(message);
    f.component.runTool = async () => { throw new Error('offline'); };
    await f.component.sendChat();
    // The composer is free for the next message; the text lives in the failed entry.
    assert.equal(f.component.elements.chatInput.value, '');
    assert.equal(f.component.messages.getReplyToId(), '');
    assert.match(errors[0], /Failed to send message: offline/);
    const failed = f.state.chat[0];
    assert.equal(failed.localState, 'failed');
    assert.equal(failed.message, 'answer');
    assert.deepEqual(failed.replyTo, { id: 'orig' });
    f.component.runTool = async (name, args) => { f.calls.push({ name, args }); return { message: msg('n2', 'u', 3, { message: args.message }) }; };
    await f.component.retryChatSend(failed.id);
    assert.deepEqual(f.calls.at(-1), { name: 'webmeet_chat_send', args: { roomId: 'room-1', message: 'answer', replyToId: 'orig' } });
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['n2']);
});
