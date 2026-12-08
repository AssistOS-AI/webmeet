import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ChatSyncController, keepLocalChatEntries } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-sync-controller.js';
import { dashboardRealtimeMethods } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-realtime-methods.js';
import { WebMeetRoom } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/room/webmeet-room.js';
import {
    WEBMEET_EVENT_TYPES,
    buildWebMeetEvent
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';

const ROOM = 'room_00000000-0000-4000-8000-000000000001';

function createHarness({ context = {}, tool = null, visible = true } = {}) {
    const calls = [];
    const applied = [];
    const timers = [];
    const doc = {
        visibilityState: visible ? 'visible' : 'hidden',
        listeners: new Set(),
        addEventListener(type, fn) { if (type === 'visibilitychange') this.listeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'visibilitychange') this.listeners.delete(fn); },
        setVisible(next) {
            this.visibilityState = next ? 'visible' : 'hidden';
            for (const fn of [...this.listeners]) fn();
        }
    };
    const ctx = { roomId: ROOM, participantId: 'p1', guest: false, connected: false, chatVisible: true, ...context };
    let clock = 1000;
    const controller = new ChatSyncController({
        runTool: async (name, args) => {
            calls.push({ name, args });
            return tool ? tool(name, args) : (name === 'webmeet_room_events_list' ? { events: [], nextCursor: 'c1' } : { messages: [{ id: 'm1' }] });
        },
        getContext: () => ctx,
        applyMessages: (roomId, messages) => applied.push({ roomId, messages }),
        documentTarget: doc,
        setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
        clearTimer: (timer) => { timer.cleared = true; },
        now: () => clock
    });
    return { controller, calls, applied, timers, doc, ctx, advance: (ms) => { clock += ms; } };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const pending = (timers) => timers.filter((timer) => !timer.cleared && !timer.fired);

function chatEvent(type, extra = {}) {
    return buildWebMeetEvent(ROOM, type, { meetingId: ROOM, chatMessageId: 'chat-1', ...extra });
}

test('ten reload hints within a burst make at most two chat list calls', async () => {
    const { controller, calls, applied } = createHarness();
    for (let index = 0; index < 10; index += 1) controller.scheduleReload('hint');
    await flush();
    await flush();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((call) => call.name), ['webmeet_chat_list', 'webmeet_chat_list']);
    assert.deepEqual(calls[0].args, { roomId: ROOM });
    assert.equal(applied.length, 2);
});

test('a single hint makes exactly one call', async () => {
    const { controller, calls } = createHarness();
    controller.scheduleReload('hint');
    await flush();
    assert.equal(calls.length, 1);
});

test('guests reload through webmeet_chat_list_guest and never through room_guest_get', async () => {
    const { controller, calls } = createHarness({ context: { guest: true } });
    controller.scheduleReload('hint');
    await flush();
    assert.deepEqual(calls, [{ name: 'webmeet_chat_list_guest', args: { roomId: ROOM, participantId: 'p1' } }]);
});

test('a reload result for a room that is no longer selected is dropped', async () => {
    const { controller, applied, ctx } = createHarness({
        tool: async () => { ctx.roomId = 'room_other'; return { messages: [{ id: 'x' }] }; }
    });
    controller.scheduleReload('hint');
    await flush();
    assert.equal(applied.length, 0);
});

test('a trusted local update during a read discards the stale result and reads again', async () => {
    let release;
    let call = 0;
    const { controller, applied, calls } = createHarness({
        tool: () => (++call === 1 ? new Promise((resolve) => { release = () => resolve({ messages: [{ id: 'stale' }] }); }) : { messages: [{ id: 'fresh' }] })
    });
    controller.scheduleReload('hint');
    await flush();
    controller.noteLocalMutation();
    release();
    await flush();
    await flush();
    assert.equal(calls.length, 2);
    assert.deepEqual(applied.map((entry) => entry.messages[0].id), ['fresh']);
});

test('poll is skipped for guests, hidden documents, a connected call, a hidden chat panel and no room', async () => {
    for (const [name, harnessOptions] of [
        ['guest', { context: { guest: true } }],
        ['hidden document', { visible: false }],
        ['connected', { context: { connected: true } }],
        ['chat panel hidden', { context: { chatVisible: false } }],
        ['no room', { context: { roomId: '' } }]
    ]) {
        const { controller, calls, timers } = createHarness(harnessOptions);
        controller.start();
        await controller.tick();
        assert.equal(calls.length, 0, `${name} must not poll`);
        controller.dispose();
        assert.equal(pending(timers).length, 0, `${name} leaves no timers`);
    }
});

test('poll baselines the cursor without a reload, sends afterId, and reloads when a chat event appears', async () => {
    const responses = [
        { events: [chatEvent(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CREATED)], nextCursor: 'c1' },
        { events: [], nextCursor: 'c1' },
        { events: [chatEvent(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_UPDATED, { change: 'edit' })], nextCursor: 'c2' },
        { events: [], nextCursor: 'c2' }
    ];
    const { controller, calls } = createHarness({
        tool: (name) => (name === 'webmeet_room_events_list' ? responses.shift() : { messages: [] })
    });
    controller.start();
    await controller.tick();
    await controller.tick();
    await controller.tick();
    await flush();
    await controller.tick();
    const polls = calls.filter((call) => call.name === 'webmeet_room_events_list');
    assert.deepEqual(polls.map((call) => call.args), [
        { roomId: ROOM },
        { roomId: ROOM, afterId: 'c1' },
        { roomId: ROOM, afterId: 'c1' },
        { roomId: ROOM, afterId: 'c2' }
    ]);
    assert.equal(calls.filter((call) => call.name === 'webmeet_chat_list').length, 2);
    controller.dispose();
});

test('an unknown cursor (cursorFound false) re-baselines with the full feed and reloads chat once', async () => {
    const responses = [
        { events: [], nextCursor: 'c1', cursorFound: true },
        { events: [], nextCursor: '', cursorFound: false },
        { events: [chatEvent(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CREATED)], nextCursor: 'c9', cursorFound: true },
        { events: [], nextCursor: 'c9', cursorFound: true }
    ];
    const { controller, calls } = createHarness({
        tool: (name) => (name === 'webmeet_room_events_list' ? responses.shift() : { messages: [] })
    });
    controller.start();
    await controller.tick();
    await controller.tick();
    await flush();
    await controller.tick();
    await controller.tick();
    const polls = calls.filter((call) => call.name === 'webmeet_room_events_list');
    assert.deepEqual(polls.map((call) => call.args), [
        { roomId: ROOM },
        { roomId: ROOM, afterId: 'c1' },
        { roomId: ROOM },
        { roomId: ROOM, afterId: 'c9' }
    ]);
    assert.equal(calls.filter((call) => call.name === 'webmeet_chat_list').length, 2);
    controller.dispose();
});

test('a non-chat event does not reload the chat beyond the first-poll reload', async () => {
    const responses = [
        { events: [], nextCursor: 'c1' },
        { events: [buildWebMeetEvent(ROOM, WEBMEET_EVENT_TYPES.PARTICIPANT_JOINED, { meetingId: ROOM, participantId: 'p9' })], nextCursor: 'c2' }
    ];
    const { controller, calls } = createHarness({ tool: () => responses.shift() });
    controller.start();
    await controller.tick();
    await controller.tick();
    await flush();
    // Only the one reload of the room's first poll; the later non-chat event adds none.
    assert.equal(calls.filter((call) => call.name === 'webmeet_chat_list').length, 1);
    controller.dispose();
});

test('poll runs every 5 s, backs off 30 s after an error, and one call is in flight at a time', async () => {
    let fail = true;
    let release;
    const { controller, calls, timers, advance } = createHarness({
        tool: () => {
            if (fail) { fail = false; throw new Error('boom'); }
            return new Promise((resolve) => { release = () => resolve({ events: [], nextCursor: 'c1' }); });
        }
    });
    controller.start();
    assert.equal(pending(timers).at(-1).ms, 0);
    await controller.tick();
    assert.equal(calls.length, 1);
    assert.equal(timers.at(-1).ms, 30000, 'error backoff');
    const second = controller.tick();
    await flush();
    assert.equal(calls.length, 2);
    await controller.tick();
    assert.equal(calls.length, 2, 'no second call while one is in flight');
    release();
    await second;
    assert.equal(timers.at(-1).ms, 5000, 'normal interval after success');
    controller.dispose();
    assert.equal(controller.pollTimer, null);
    advance(0);
});

test('hiding the document stops the poll timer and showing it polls once immediately', async () => {
    const { controller, timers, doc } = createHarness();
    controller.start();
    doc.setVisible(false);
    assert.equal(controller.pollTimer, null);
    const before = timers.length;
    doc.setVisible(true);
    assert.equal(timers.length, before + 1);
    assert.equal(timers.at(-1).ms, 0);
    controller.dispose();
    assert.equal(doc.listeners.size, 0);
});

// Dashboard-level behavior: hints and peer payloads.
function createDashboard({ session = {}, chat = [], canManage = false } = {}) {
    const room = new WebMeetRoom({
        getSession: () => ({ meeting: { id: ROOM }, participantIdentity: 'participant-a' }),
        setSession: () => {},
        isGuestSession: () => false,
        connectLiveKit: async () => {},
        disconnectLiveKit: async () => {},
        runTool: async () => ({}),
        getRoom: () => null,
        getRoomAvatars: () => ({}),
        setRoomAvatar: () => {},
        applyRealtimeParticipantAvatar: () => {},
        publishRealtimePayload: async () => {},
        getCurrentActorId: () => '',
        getSelectedWorkspaceId: () => 'workspace-1'
    });
    const calls = [];
    const dashboard = {
        ...dashboardRealtimeMethods,
        webMeetRoom: room,
        state: { selectedMeetingId: ROOM, session: { meeting: { id: ROOM }, ...session }, chat, chatSidebarVisible: true },
        renders: 0,
        renderFeedLists() { this.renders += 1; },
        canManageRooms: () => canManage,
        isGuestSession: () => false
    };
    dashboard.chatSyncController = new ChatSyncController({
        runTool: async (name, args) => { calls.push({ name, args }); return { messages: [] }; },
        getContext: () => ({ roomId: ROOM, participantId: 'p', guest: false, connected: true, chatVisible: true }),
        applyMessages: () => {}
    });
    dashboard.bindRoomEventHandlers();
    return { dashboard, room, calls };
}

function peerChat(message) {
    return buildWebMeetEvent(ROOM, WEBMEET_EVENT_TYPES.CHAT_REALTIME, { meetingId: ROOM, roomId: ROOM, message });
}

test('a sender-less chat.message.changed broadcast triggers exactly one reload and applies no payload content', async () => {
    const { dashboard, room, calls } = createDashboard();
    const encoded = chatEvent(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CHANGED, { change: 'edit', message: 'forged' });
    room.handleIncomingEvent('livekit', encoded, {});
    await flush();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'webmeet_chat_list');
    assert.deepEqual(dashboard.state.chat, []);
});

test('a hint for another meeting does not reload', async () => {
    const { dashboard, calls } = createDashboard();
    dashboard.webMeetRoom.dispatchRoomEvent('room:chat-changed', {
        source: 'livekit', payload: { meetingId: 'room_other', chatMessageId: 'x', change: 'edit' }
    });
    await flush();
    assert.equal(calls.length, 0);
});

test('LiveKit chat inserts an unknown id with viewer flags forced false', () => {
    const { dashboard, room } = createDashboard();
    room.handleIncomingEvent('livekit', peerChat({
        id: 'chat-new', authorId: 'p-b', authorName: 'Bo', message: 'hi', kind: 'user',
        viewerIsOwner: true, viewerCanDelete: true,
        reactions: [{ emoji: '\u{1F44D}', count: 1, viewerReacted: true, names: ['Bo'] }]
    }), { participantId: 'p-b' });
    assert.equal(dashboard.state.chat.length, 1);
    assert.equal(dashboard.state.chat[0].viewerIsOwner, false);
    assert.equal(dashboard.state.chat[0].viewerCanDelete, false);
    assert.equal(dashboard.state.chat[0].reactions[0].viewerReacted, false);
});

test('an admin viewer gets viewerCanDelete from canManageRooms on peer messages', () => {
    const { dashboard, room } = createDashboard({ canManage: true });
    room.handleIncomingEvent('livekit', peerChat({
        id: 'chat-new', authorId: 'p-b', message: 'hi', kind: 'user', viewerCanDelete: false
    }), { participantId: 'p-b' });
    assert.equal(dashboard.state.chat[0].viewerCanDelete, true);
    assert.equal(dashboard.state.chat[0].viewerIsOwner, false);
});

test('LiveKit chat never replaces an existing user message or tombstone', () => {
    const userMessage = { id: 'chat-1', authorId: 'p-b', kind: 'user', message: 'original', viewerIsOwner: true };
    const tombstone = { id: 'chat-2', kind: 'user', deletedAt: '2026-12-08T10:00:00.000Z' };
    const { dashboard, room } = createDashboard({ chat: [userMessage, tombstone] });
    room.handleIncomingEvent('livekit', peerChat({ id: 'chat-1', authorId: 'p-b', kind: 'user', message: 'tampered' }), { participantId: 'p-b' });
    room.handleIncomingEvent('livekit', peerChat({ id: 'chat-2', authorId: 'p-b', kind: 'user', message: 'resurrected' }), { participantId: 'p-b' });
    assert.equal(dashboard.state.chat[0], userMessage);
    assert.equal(dashboard.state.chat[0].message, 'original');
    assert.equal(dashboard.state.chat[1], tombstone);
    assert.equal(dashboard.state.chat.length, 2);
});

test('LiveKit chat replaces an event entry only from the same sender', () => {
    const event = { id: 'ev-1', authorId: 'p-b', kind: 'event', message: 'pending' };
    const { dashboard, room } = createDashboard({ chat: [event] });
    room.handleIncomingEvent('livekit', peerChat({ id: 'ev-1', authorId: 'p-c', kind: 'event', message: 'hijack' }), { participantId: 'p-c' });
    assert.equal(dashboard.state.chat[0].message, 'pending');
    room.handleIncomingEvent('livekit', peerChat({ id: 'ev-1', authorId: 'p-b', kind: 'event', message: 'done' }), { participantId: 'p-b' });
    assert.equal(dashboard.state.chat[0].message, 'done');
    assert.equal(dashboard.state.chat[0].viewerIsOwner, false);
    room.handleIncomingEvent('livekit', peerChat({ id: 'ev-1', authorId: 'p-b', kind: 'user', message: 'turned into user' }), { participantId: 'p-b' });
    assert.equal(dashboard.state.chat[0].kind, 'event');
});

test('upsertChatMessage replaces by id, inserts unknown ids and re-renders', () => {
    const { dashboard } = createDashboard({ chat: [{ id: 'a', message: 'old' }] });
    dashboard.upsertChatMessage({ id: 'a', message: 'new', viewerIsOwner: true });
    dashboard.upsertChatMessage({ id: 'b', message: 'added' });
    assert.deepEqual(dashboard.state.chat.map((entry) => entry.message), ['new', 'added']);
    assert.equal(dashboard.state.chat[0].viewerIsOwner, true);
    assert.equal(dashboard.renders, 2);
});

test('a reload keeps pending and failed local entries the server does not know yet', () => {
    const current = [
        { id: 'm1', message: 'old' },
        { id: 'local-1', localState: 'pending', message: 'sending' },
        { id: 'local-2', localState: 'failed', message: 'failed' },
        { id: 'local-3', localState: 'pending', message: 'now stored' }
    ];
    const server = [{ id: 'm1' }, { id: 'local-3' }, { id: 'm2' }];
    const merged = keepLocalChatEntries(server, current, ROOM);
    assert.deepEqual(merged.map((entry) => entry.id), ['m1', 'local-3', 'm2', 'local-1', 'local-2']);
    assert.equal(keepLocalChatEntries(server, [{ id: 'x', localState: 'pending', meetingId: 'room_other' }], ROOM).length, 3);
});

test('the dashboard reload apply path keeps a pending local entry', () => {
    const state = { selectedMeetingId: ROOM, chat: [{ id: 'local-1', localState: 'pending', message: 'sending' }], session: { participantIdentity: 'p' } };
    const dashboard = { ...dashboardRealtimeMethods, state, room: null, renderFeedLists() {}, isGuestSession: () => false };
    const controller = dashboard.ensureChatSyncController();
    controller.applyMessages(ROOM, [{ id: 'm1' }]);
    assert.deepEqual(state.chat.map((entry) => entry.id), ['m1', 'local-1']);
    controller.dispose();
});

test('a chat event already in the log at the first poll of a room triggers one reload', async () => {
    const { controller, calls } = createHarness({
        tool: (name) => (name === 'webmeet_room_events_list'
            ? { events: [chatEvent(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CREATED)], nextCursor: 'c1', cursorFound: true }
            : { messages: [] })
    });
    controller.start();
    await controller.tick();
    await flush();
    await flush();
    assert.deepEqual(calls.map((call) => call.name), ['webmeet_room_events_list', 'webmeet_chat_list']);
    controller.dispose();
});

test('sync arms an immediate poll when a gate opens (call left) instead of waiting for the tick', () => {
    const { controller, timers, ctx } = createHarness({ context: { connected: true } });
    controller.start();
    assert.equal(pending(timers).length, 1);
    controller.tick = async () => {};
    ctx.connected = false;
    controller.sync();
    const armed = pending(timers);
    assert.equal(armed.at(-1).ms, 0);
    controller.dispose();
});

test('a peer message that arrives during an in-flight hint reload survives the reload result', async () => {
    const room = new WebMeetRoom({
        getSession: () => ({ meeting: { id: ROOM }, participantIdentity: 'participant-a' }),
        setSession: () => {}, isGuestSession: () => false, connectLiveKit: async () => {}, disconnectLiveKit: async () => {},
        runTool: async () => ({}), getRoom: () => null, getRoomAvatars: () => ({}), setRoomAvatar: () => {},
        applyRealtimeParticipantAvatar: () => {}, publishRealtimePayload: async () => {}, getCurrentActorId: () => '',
        getSelectedWorkspaceId: () => 'workspace-1'
    });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let reads = 0;
    const dashboard = {
        ...dashboardRealtimeMethods, webMeetRoom: room,
        state: { selectedMeetingId: ROOM, session: { meeting: { id: ROOM } }, chat: [{ id: 'old', kind: 'user', message: 'x' }], chatSidebarVisible: true },
        renderFeedLists() {}, canManageRooms: () => false, isGuestSession: () => false
    };
    dashboard.chatSyncController = new ChatSyncController({
        runTool: async () => {
            reads += 1;
            if (reads === 1) await gate;
            const ids = reads === 1 ? ['old'] : ['old', 'new'];
            return { messages: ids.map((id) => ({ id, kind: 'user', message: id })) };
        },
        getContext: () => ({ roomId: ROOM, participantId: 'p', guest: false, connected: true, chatVisible: true }),
        applyMessages: (roomId, messages) => { dashboard.state.chat = messages; }
    });
    dashboard.bindRoomEventHandlers();
    room.handleIncomingEvent('livekit', chatEvent(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CHANGED, { change: 'react' }), {});
    await flush();
    room.handleIncomingEvent('livekit', buildWebMeetEvent(ROOM, WEBMEET_EVENT_TYPES.CHAT_REALTIME, {
        meetingId: ROOM, message: { id: 'new', authorId: 'p-b', kind: 'user', message: 'hello' }
    }), { participantId: 'p-b' });
    release();
    await flush(); await flush(); await flush();
    // The stale result was discarded and a fresh read was made; the new message is never erased.
    assert.equal(reads, 2);
    assert.ok(dashboard.state.chat.some((entry) => entry.id === 'new'));
    dashboard.chatSyncController.dispose();
});

test('a CHAT_MESSAGE_UPDATED event from a participant does not force a details reload', () => {
    const calls = [];
    const dashboard = {
        ...dashboardRealtimeMethods,
        state: { selectedMeetingId: ROOM },
        selectedMeeting: { id: ROOM },
        runBestEffortRealtimeRefresh: () => calls.push('refresh')
    };
    const parsed = (type) => ({ type, payload: { meetingId: ROOM }, room: ROOM });
    dashboard.handleWebMeetInternalEvent({ source: 'livekit', parsed: parsed(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_UPDATED) });
    assert.deepEqual(calls, []);
    dashboard.handleWebMeetInternalEvent({ source: 'livekit', parsed: parsed(WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CREATED) });
    assert.deepEqual(calls, ['refresh']);
});

// loadMeetingDetails: a peer message applied while the details read is pending must survive.
async function runDetailsRace({ guest }) {
    const { dashboardDataMethods } = await import('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-data-methods.js');
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const old = { id: 'c1', kind: 'user', authorId: 'p1', message: 'old', meetingId: ROOM };
    const reloads = [];
    const dashboard = Object.assign({}, dashboardDataMethods, dashboardRealtimeMethods, {
        state: {
            selectedMeetingId: ROOM, meetings: [{ id: ROOM }], chat: [old],
            session: { meeting: { id: ROOM }, participantIdentity: 'me' }, chatSidebarVisible: true
        },
        meetingDetailsLoadSeq: 0,
        get selectedMeeting() { return this.state.meetings[0]; },
        isGuestSession: () => guest,
        canManageRooms: () => false,
        loadParticipantAudioSettings() {},
        renderFeedLists() {},
        fetchPublicMeetingDetails: async () => { await gate; return { chat: [old] }; },
        fetchMeetingSnapshot: async () => { await gate; return {}; },
        webMeetRoom: { disposed: false }
    });
    dashboard.ensureChatSyncController();
    dashboard.scheduleChatReload = (reason) => reloads.push(reason);
    return { dashboard, reloads, old, release, gate };
}

test('guest loadMeetingDetails keeps a peer message applied while the details read is pending', async () => {
    const { dashboard, reloads, release } = await runDetailsRace({ guest: true });
    const pendingLoad = dashboard.loadMeetingDetails({ expectedMeetingId: ROOM, includeParticipants: false });
    await flush();
    assert.equal(dashboard.applyPeerChatMessage({ id: 'c2', kind: 'user', authorId: 'p2', authorName: 'Bob', message: 'new', meetingId: ROOM, createdAt: new Date().toISOString() }), true);
    release();
    await pendingLoad;
    assert.deepEqual(dashboard.state.chat.map((entry) => entry.id), ['c1', 'c2']);
    assert.deepEqual(reloads, ['details-stale']);
    dashboard.stopChatSync();
});

test('signed-in loadMeetingDetails keeps a peer message applied while the details read is pending', async () => {
    const harness = await runDetailsRace({ guest: false });
    const { dashboard, reloads, old, release, gate } = harness;
    // The signed-in branch reads chat through runWebMeetTool, which uses the Explorer agent client.
    const previousWindow = globalThis.window;
    globalThis.window = { webSkel: { appServices: { getClient: () => ({
        callTool: async (name) => {
            await gate;
            return name === 'webmeet_chat_list' ? { messages: [old] } : {};
        }
    }) } } };
    const pendingLoad = dashboard.loadMeetingDetails({ expectedMeetingId: ROOM });
    await flush();
    dashboard.applyPeerChatMessage({ id: 'c2', kind: 'user', authorId: 'p2', authorName: 'Bob', message: 'new', meetingId: ROOM, createdAt: new Date().toISOString() });
    release();
    try { await pendingLoad; } finally { globalThis.window = previousWindow; }
    assert.deepEqual(dashboard.state.chat.map((entry) => entry.id), ['c1', 'c2']);
    assert.deepEqual(reloads, ['details-stale']);
    dashboard.stopChatSync();
});
