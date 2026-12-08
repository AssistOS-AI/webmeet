import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

import { ChatComponent } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-component.js';
import { ChatDrafts } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-drafts.js';
import { ChatMessageController } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-message-controller.js';
import { keepLocalChatEntries } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-sync-controller.js';
import { isAgentParticipantRow, rosterRowFromParticipant } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-data-methods.js';
import { createParticipantMentionProvider } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat-autocomplete/index.js';
import { WebmeetDashboard } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/webmeet-dashboard.js';

function stored(args, id = 'chat-1') {
    return {
        id,
        meetingId: args.roomId,
        authorId: 'USER.1',
        authorName: 'Ana',
        message: args.message,
        kind: 'user',
        createdAt: '2026-01-01T00:00:00.000Z',
        viewerIsOwner: true
    };
}

function fixture({ guest = false, runTool, roomId = () => 'room-1' } = {}) {
    const state = { chat: [], session: { participantIdentity: 'p-1', participant: { displayName: 'Ana' } } };
    const calls = [];
    const errors = [];
    const snapshots = [];
    const component = new ChatComponent({
        isGuestSession: () => guest,
        getState: () => state,
        getSelectedMeeting: () => ({ id: roomId() }),
        getSession: () => state.session,
        renderFeedLists: () => { snapshots.push(state.chat.map((entry) => `${entry.id}:${entry.localState || 'stored'}`)); },
        loadMeetingDetails: async () => {},
        getRoom: () => null,
        setError: (message) => errors.push(message),
        sendPublicChat: async (room, message) => { calls.push({ name: 'public', args: { room, message } }); return { message: stored({ roomId: room, message }, 'guest-1') }; },
        runTool: async (name, args) => {
            calls.push({ name, args });
            return runTool ? runTool(name, args) : { message: stored(args) };
        },
        composerOptions: { drafts: new ChatDrafts({ storage: null }) }
    });
    component.elements = { chatInput: { value: '' } };
    return { component, state, calls, errors, snapshots };
}

test('a send shows a pending entry at once and replaces it with the stored message', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const f = fixture({ runTool: async (name, args) => { await gate; return { message: stored(args) }; } });
    f.component.elements.chatInput.value = 'hello team';
    const sending = f.component.sendChat();
    await Promise.resolve();
    assert.equal(f.component.elements.chatInput.value, '', 'the composer is free while the send is in flight');
    assert.equal(f.state.chat.length, 1);
    const pending = f.state.chat[0];
    assert.match(pending.id, /^local-/);
    assert.equal(pending.localState, 'pending');
    assert.equal(pending.kind, 'user');
    assert.equal(pending.message, 'hello team');
    assert.equal(pending.authorName, 'Ana');
    assert.equal(pending.viewerIsOwner, true);
    assert.ok(Number.isFinite(Date.parse(pending.createdAt)));
    release();
    await sending;
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['chat-1'], 'the local id is gone and the stored message took its place');
    assert.equal(f.state.chat[0].localState, undefined);
    assert.deepEqual(f.snapshots[0], [`${pending.id}:pending`]);
    assert.deepEqual(f.snapshots.at(-1), ['chat-1:stored']);
});

test('a stored message that a reload delivered first leaves exactly one copy', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const f = fixture({ runTool: async (name, args) => { await gate; return { message: stored(args) }; } });
    f.component.elements.chatInput.value = 'raced';
    const sending = f.component.sendChat();
    await Promise.resolve();
    const localId = f.state.chat[0].id;
    f.state.chat = [stored({ roomId: 'room-1', message: 'raced' })];
    release();
    await sending;
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['chat-1']);
    assert.equal(f.component.sendQueue.record(localId), null);
});

test('a failed send keeps its text in a failed entry; Retry sends it again and Discard removes it', async () => {
    let attempt = 0;
    const f = fixture({
        runTool: async (name, args) => {
            attempt += 1;
            if (attempt === 1) throw new Error('offline');
            return { message: stored(args, 'chat-9') };
        }
    });
    f.component.elements.chatInput.value = 'will fail';
    await f.component.sendChat();
    assert.match(f.errors[0], /Failed to send message: offline/);
    const failed = f.state.chat[0];
    assert.equal(failed.localState, 'failed');
    assert.equal(failed.message, 'will fail');
    assert.equal(f.component.elements.chatInput.value, '');

    assert.equal(await f.component.retryChatSend(failed.id), true);
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['chat-9']);
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[1].args.message, 'will fail');

    attempt = 0;
    f.component.elements.chatInput.value = 'discard me';
    await f.component.sendChat();
    const second = f.state.chat.find((entry) => entry.localState === 'failed');
    assert.equal(f.component.discardFailedChat(second.id), true);
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['chat-9']);
    assert.equal(f.component.discardFailedChat(second.id), false, 'a discarded entry is gone');
    assert.equal(await f.component.retryChatSend(second.id), false);
});

test('a retry shows the entry as pending again and a second failure marks it failed again', async () => {
    const f = fixture({ runTool: async () => { throw new Error('still offline'); } });
    f.component.elements.chatInput.value = 'x';
    await f.component.sendChat();
    const id = f.state.chat[0].id;
    f.snapshots.length = 0;
    await f.component.retryChatSend(id);
    assert.deepEqual(f.snapshots[0], [`${id}:pending`]);
    assert.equal(f.state.chat[0].localState, 'failed');
    assert.equal(f.errors.length, 2);
});

test('a failed entry survives a chat reload that replaced state.chat', async () => {
    const f = fixture({ runTool: async () => { throw new Error('offline'); } });
    f.component.elements.chatInput.value = 'keep me';
    await f.component.sendChat();
    const id = f.state.chat[0].id;
    f.state.chat = [];
    f.component.sendQueue.markFailed(id);
    assert.equal(f.state.chat[0].message, 'keep me', 'the queue record, not state.chat, owns the text');
});

test('a result for a room that is no longer selected never enters the visible feed', async () => {
    let room = 'room-1';
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const f = fixture({ roomId: () => room, runTool: async (name, args) => { await gate; return { message: stored(args) }; } });
    f.component.elements.chatInput.value = 'sent in one';
    const sending = f.component.sendChat();
    await Promise.resolve();
    room = 'room-2';
    f.state.chat = [];
    release();
    await sending;
    assert.deepEqual(f.state.chat, []);
});

test('replies, shortcodes and the guest path go through the pending entry', async () => {
    const f = fixture();
    f.component.messages.replyTarget = { id: 'orig', meetingId: 'room-1', authorName: 'Bob', text: 'x' };
    f.component.elements.chatInput.value = 'ok :thumbsup: `:smile:`';
    await f.component.sendChat();
    assert.deepEqual(f.calls[0], { name: 'webmeet_chat_send', args: { roomId: 'room-1', message: 'ok 👍 `:smile:`', replyToId: 'orig' } });
    const guest = fixture({ guest: true });
    guest.component.elements.chatInput.value = 'guest says hi';
    await guest.component.sendChat();
    assert.deepEqual(guest.calls, [{ name: 'public', args: { room: 'room-1', message: 'guest says hi' } }]);
    assert.deepEqual(guest.state.chat.map((entry) => entry.id), ['guest-1']);
});

test('/robo and /event keep the typed text when the call fails and clear it on success', async () => {
    const failing = fixture({ runTool: async () => { throw new Error('board offline'); } });
    failing.component.getActiveBoardId = () => 'board-1';
    failing.component.elements.chatInput.value = '/robo move the line';
    await failing.component.sendChat();
    assert.equal(failing.component.elements.chatInput.value, '/robo move the line');
    assert.deepEqual(failing.state.chat, [], 'commands never create pending entries');
    assert.match(failing.errors[0], /board offline/);

    const rejected = fixture({ runTool: async () => ({ ok: false, error: { message: 'ambiguous target' } }) });
    rejected.component.getActiveBoardId = () => 'board-1';
    rejected.component.elements.chatInput.value = '/event do it';
    await rejected.component.sendChat();
    assert.equal(rejected.component.elements.chatInput.value, '/event do it');

    const seen = [];
    const succeeding = fixture({ runTool: async () => { seen.push(succeeding.component.elements.chatInput.value); return { ok: true }; } });
    succeeding.component.getActiveBoardId = () => 'board-1';
    succeeding.component.elements.chatInput.value = '/robo go';
    await succeeding.component.sendChat();
    assert.deepEqual(seen, ['/robo go'], 'the text is still in the composer while the call runs');
    assert.equal(succeeding.component.elements.chatInput.value, '');
});

test('a command is not submitted twice while its call is in flight', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const f = fixture({ runTool: async () => { await gate; return { ok: true }; } });
    f.component.getActiveBoardId = () => 'board-1';
    f.component.elements.chatInput.value = '/robo slow';
    const first = f.component.sendChat();
    await Promise.resolve();
    await f.component.sendChat();
    release();
    await first;
    assert.equal(f.calls.filter((call) => call.name === 'webmeet_event_command').length, 1);
    f.component.elements.chatInput.value = '/robo again';
    await f.component.sendChat();
    assert.equal(f.calls.filter((call) => call.name === 'webmeet_event_command').length, 2, 'the guard is released afterwards');
});

test('a command text the viewer changed during the call is not wiped on success', async () => {
    const f = fixture({ runTool: async () => { f.component.elements.chatInput.value = 'typed meanwhile'; return { ok: true }; } });
    f.component.getActiveBoardId = () => 'board-1';
    f.component.elements.chatInput.value = '/robo go';
    await f.component.sendChat();
    assert.equal(f.component.elements.chatInput.value, 'typed meanwhile');
});

test('a local entry takes no edit, delete, reaction or reply', async () => {
    const local = { id: 'local-1', localState: 'failed', kind: 'user', message: 'x', viewerIsOwner: true, viewerCanDelete: true, reactions: [] };
    const calls = [];
    const controller = new ChatMessageController({
        runTool: async (name, args) => { calls.push({ name, args }); return { message: local }; },
        getState: () => ({ chat: [local] }),
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => ({ participantIdentity: 'p-1' }),
        getFeedNode: () => ({ querySelector: () => ({}) }),
        confirmDelete: async () => true
    });
    assert.equal(controller.startEdit(local), false);
    assert.equal(controller.editLastOwn(), false, 'Up-arrow never picks a local entry');
    assert.equal(await controller.requestDelete(local), false);
    assert.equal(await controller.changeReaction('local-1', '👍'), false);
    assert.equal(controller.openReactionPicker(local, {}), false);
    assert.equal(controller.setReplyTarget(local), false);
    assert.deepEqual(calls, []);
});

test('the dashboard exposes retryChatSend and discardFailedChat and registers their actions', async () => {
    const calls = [];
    const host = {
        chatComponent: {
            retryChatSend: (id) => { calls.push(['retry', id]); return true; },
            discardFailedChat: (id) => { calls.push(['discard', id]); return true; }
        }
    };
    WebmeetDashboard.prototype.retryChatSend.call(host, 'local-1');
    WebmeetDashboard.prototype.discardFailedChat.call(host, { dataset: { localId: 'local-2' } });
    assert.deepEqual(calls, [['retry', 'local-1'], ['discard', 'local-2']]);
    const source = await fs.readFile(new URL('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/webmeet-dashboard.js', import.meta.url), 'utf8');
    const actions = source.slice(source.indexOf('const actions = ['), source.indexOf('actions.forEach'));
    for (const name of ['retryChatSend', 'discardFailedChat', 'toggleChatEmojiPicker', 'removeChatUpload']) {
        assert.ok(actions.includes(`'${name}'`), `${name} is a registered action`);
        assert.equal(typeof WebmeetDashboard.prototype[name], 'function', `${name} exists, so registerActions cannot throw`);
    }
});

// --- failed text survives room switches ------------------------------------------------

function roomFixture(runTool, storage = null) {
    const state = { chat: [], session: { participantIdentity: 'p-1', participant: { displayName: 'Ana' } } };
    const room = { id: 'A' };
    const component = new ChatComponent({
        getState: () => state,
        getSelectedMeeting: () => ({ id: room.id }),
        getSession: () => state.session,
        renderFeedLists: () => {},
        loadMeetingDetails: async () => {},
        getRoom: () => null,
        setError: () => {},
        runTool,
        composerOptions: { drafts: new ChatDrafts({ storage }) }
    });
    component.elements = { chatInput: { value: '' } };
    // The dashboard applies a room's chat through keepLocalChatEntries; so do these helpers.
    const open = (id, serverMessages = []) => {
        room.id = id;
        state.chat = keepLocalChatEntries(serverMessages, state.chat, id);
    };
    return { component, state, open, room };
}

test('a failed entry dropped by a switch to another room is shown again when its room returns', async (t) => {
    const f = roomFixture(async () => { throw new Error('500'); });
    t.after(() => f.component.destroy());
    f.component.elements.chatInput.value = 'my long message';
    await f.component.sendChat();
    assert.equal(f.state.chat[0].localState, 'failed');
    const localId = f.state.chat[0].id;
    f.open('B', [{ id: 'b1', meetingId: 'B', message: 'hi' }]);
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['b1'], 'room B does not show room A\'s failed message');
    f.open('A', [{ id: 'a1', meetingId: 'A', message: 'old' }]);
    assert.deepEqual(f.state.chat.map((entry) => `${entry.id}:${entry.localState || 'stored'}`), ['a1:stored', `${localId}:failed`]);
    assert.equal(f.state.chat[1].message, 'my long message');
    assert.equal(f.component.discardFailedChat(localId), true);
    f.open('B');
    f.open('A');
    assert.deepEqual(f.state.chat, [], 'a discarded entry does not come back');
});

test('a send that fails after the room was switched is marked failed in its own room', async (t) => {
    let reject;
    const errors = [];
    const f = roomFixture(() => new Promise((_, fail) => { reject = fail; }));
    t.after(() => f.component.destroy());
    f.component.setError = (message) => errors.push(message);
    f.component.elements.chatInput.value = 'important long message';
    const sending = f.component.sendChat();
    await Promise.resolve();
    f.open('B', [{ id: 'b1', meetingId: 'B', message: 'hi' }]);
    reject(new Error('network'));
    await sending;
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['b1'], 'nothing leaks into the room that is shown');
    const [record] = [...f.component.sendQueue.records.values()];
    assert.equal(record.text, 'important long message', 'the text is still owned by the queue');
    assert.equal(record.localState, 'failed');
    assert.equal(await f.component.retryChatSend(record.id), false, 'Retry is only offered in the entry\'s own room, and does not drop it');
    assert.equal(f.component.sendQueue.records.size, 1);
    f.open('A');
    assert.deepEqual(f.state.chat.map((entry) => `${entry.localState}:${entry.message}`), ['failed:important long message']);
});

test('an in-flight send comes back as pending when its room is reloaded', async (t) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const f = roomFixture(async (name, args) => { await gate; return { message: stored(args, 'chat-77') }; });
    t.after(() => f.component.destroy());
    f.component.elements.chatInput.value = 'slow one';
    const sending = f.component.sendChat();
    await Promise.resolve();
    f.open('B');
    f.open('A');
    assert.equal(f.state.chat[0].localState, 'pending');
    release();
    await sending;
    assert.deepEqual(f.state.chat.map((entry) => entry.id), ['chat-77']);
});

test('keepLocalChatEntries takes queue entries for the room and never duplicates a kept one', () => {
    const queued = [{ id: 'local-1', localState: 'failed', meetingId: 'A', message: 'from the queue' }];
    const kept = keepLocalChatEntries([{ id: 's1' }], [{ id: 'local-1', localState: 'pending', meetingId: 'A', message: 'stale' }], 'A', queued);
    assert.deepEqual(kept.map((entry) => `${entry.id}:${entry.localState || ''}:${entry.message || ''}`), ['s1::', 'local-1:failed:from the queue']);
    assert.deepEqual(keepLocalChatEntries([{ id: 's1' }], [], 'A', []), [{ id: 's1' }]);
});

test('destroying the component parks failed texts in their room draft as the fallback', async () => {
    const store = new Map();
    const storage = { getItem: (key) => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) };
    const f = roomFixture(async () => { throw new Error('offline'); }, storage);
    f.component.elements.chatInput.value = 'never sent';
    await f.component.sendChat();
    f.component.destroy();
    assert.equal(store.get('webmeet.chat.draft.A'), 'never sent');
    assert.equal(f.component.sendQueue.records.size, 0);
});

// --- RoboTeam is not a person -----------------------------------------------------------

test('the People group never offers RoboTeam: the roster row carries the server agent marker', () => {
    const serverRows = [
        { id: 'USER.1', displayName: 'Ana', kind: 'user' },
        {
            id: 'agent_robo_team', identity: 'agent_robo_team', displayName: 'Robo Team', kind: 'agent',
            attributes: { webmeetAgent: 'true', webmeetAgentType: 'robo-team' }
        },
        { id: 'agent_x', displayName: 'Marked only by attributes', attributes: { webmeetAgent: 'true' } }
    ];
    const roster = serverRows.map((row) => rosterRowFromParticipant(row, undefined));
    assert.deepEqual(roster.map((row) => [row.id, row.isAgent]), [['USER.1', false], ['agent_robo_team', true], ['agent_x', true]]);
    assert.equal(isAgentParticipantRow({ kind: 'user' }), false);
    const provider = createParticipantMentionProvider({ getParticipants: () => roster });
    assert.deepEqual(provider.getSuggestions('@ro', 3, { trigger: '@', triggerIndex: 0, token: 'ro' }), []);
    assert.deepEqual(provider.getSuggestions('@', 1, { trigger: '@', triggerIndex: 0, token: '' }).map((entry) => entry.label), ['Ana']);
    // A row that reaches the provider unmarked is still refused when the server fields are present.
    const raw = createParticipantMentionProvider({ getParticipants: () => serverRows.map((row) => ({ id: row.id, name: row.displayName, kind: row.kind, attributes: row.attributes })) });
    assert.deepEqual(raw.getSuggestions('@', 1, { trigger: '@', triggerIndex: 0, token: '' }).map((entry) => entry.label), ['Ana']);
    assert.equal(rosterRowFromParticipant({ id: 'u', micOn: undefined }, true).micOn, true, 'the previous mic state is kept');
});
