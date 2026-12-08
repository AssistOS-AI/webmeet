import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    ChatTypingController,
    formatTypingLabel
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-typing.js';
import { dashboardRealtimeMethods } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-realtime-methods.js';
import { WebMeetRoom } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/room/webmeet-room.js';
import {
    WEBMEET_EVENT_TYPES,
    buildWebMeetEvent
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';

const ROOM = 'room_00000000-0000-4000-8000-000000000001';
const flush = () => new Promise((resolve) => setImmediate(resolve));

function createDashboard({ connected = true, joinedRoom = ROOM, participants = [] } = {}) {
    const published = [];
    let clock = 10000;
    const timers = [];
    const room = new WebMeetRoom({
        getSession: () => ({ meeting: { id: ROOM }, participantIdentity: 'me' }),
        setSession: () => {},
        isGuestSession: () => false,
        connectLiveKit: async () => {},
        disconnectLiveKit: async () => {},
        runTool: async () => ({}),
        getRoom: () => null,
        getRoomAvatars: () => ({}),
        setRoomAvatar: () => {},
        applyRealtimeParticipantAvatar: () => {},
        publishRealtimePayload: async (encoded) => { published.push(encoded); },
        getCurrentActorId: () => '',
        getSelectedWorkspaceId: () => 'workspace-1'
    });
    const dashboard = {
        ...dashboardRealtimeMethods,
        webMeetRoom: room,
        room: connected ? {} : null,
        state: {
            selectedMeetingId: ROOM,
            roomState: connected ? 'Connected' : 'Disconnected',
            session: { meeting: { id: joinedRoom }, participantIdentity: 'me' },
            participants,
            chat: []
        },
        renderFeedLists() {},
        canManageRooms: () => false,
        isGuestSession: () => false
    };
    dashboard.chatTyping = new ChatTypingController({
        publish: ({ meetingId, participantId }) => dashboard.publishRealtimePayload({
            type: WEBMEET_EVENT_TYPES.CHAT_TYPING, meetingId, participantId
        }),
        canSend: () => Boolean(dashboard.room) && dashboard.state.roomState === 'Connected'
            && dashboard.state.session.meeting.id === dashboard.state.selectedMeetingId,
        getSelfId: () => dashboard.state.session.participantIdentity,
        getMeetingId: () => dashboard.state.session.meeting.id,
        resolveName: (id) => participants.find((p) => p.id === id)?.name || '',
        documentTarget: null,
        now: () => clock,
        setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
        clearTimer: (timer) => { timer.cleared = true; }
    });
    dashboard.bindRoomEventHandlers();
    return { dashboard, room, published, timers, advance: (ms) => { clock += ms; } };
}

function typingEvent(participantId) {
    return buildWebMeetEvent(ROOM, WEBMEET_EVENT_TYPES.CHAT_TYPING, { meetingId: ROOM, participantId });
}

test('labels cover one, two and three or more typers', () => {
    assert.equal(formatTypingLabel([]), '');
    assert.equal(formatTypingLabel(['Adrian']), 'Adrian is typing…');
    assert.equal(formatTypingLabel(['Adrian', 'Maria']), 'Adrian and Maria are typing…');
    assert.equal(formatTypingLabel(['A', 'B', 'C']), 'Several people are typing…');
});

test('two inputs within 3 s publish one typing event; a later one publishes again', async () => {
    const { dashboard, published, advance } = createDashboard();
    assert.equal(dashboard.notifyChatTyping(), true);
    advance(1000);
    assert.equal(dashboard.notifyChatTyping(), false);
    await flush();
    assert.equal(published.length, 1);
    const parsed = new WebMeetRoom({ getSession: () => ({}), setSession() {}, isGuestSession: () => false, connectLiveKit: async () => {}, disconnectLiveKit: async () => {}, runTool: async () => ({}), getRoom: () => null, getRoomAvatars: () => ({}), setRoomAvatar() {}, applyRealtimeParticipantAvatar() {}, publishRealtimePayload: async () => {}, getCurrentActorId: () => '', getSelectedWorkspaceId: () => 'w' }).eventCodec.parse(published[0]);
    assert.equal(parsed.type, 'chat.typing');
    assert.equal(parsed.payload.participantId, 'me');
    assert.equal(parsed.payload.meetingId, ROOM);
    advance(2500);
    assert.equal(dashboard.notifyChatTyping(), true);
    await flush();
    assert.equal(published.length, 2);
});

test('nothing is published when not connected to LiveKit for the selected room', async () => {
    const offline = createDashboard({ connected: false });
    assert.equal(offline.dashboard.notifyChatTyping(), false);
    const otherRoom = createDashboard({ joinedRoom: 'room_other' });
    assert.equal(otherRoom.dashboard.notifyChatTyping(), false);
    await flush();
    assert.equal(offline.published.length, 0);
    assert.equal(otherRoom.published.length, 0);
});

test('stopLocal after a send lets the next input publish immediately', async () => {
    const { dashboard, published } = createDashboard();
    dashboard.notifyChatTyping();
    dashboard.upsertChatMessage({ id: 'm1', authorId: 'me', message: 'hi' });
    assert.equal(dashboard.notifyChatTyping(), true);
    await flush();
    assert.equal(published.length, 2);
});

test('a peer typing event shows the resolved name, falls back to Someone, and expires after 6 s', () => {
    const { dashboard, room, timers } = createDashboard({ participants: [{ id: 'p-adrian', name: 'Adrian' }] });
    room.handleIncomingEvent('livekit', typingEvent('p-adrian'), { participantId: 'p-adrian' });
    assert.equal(dashboard.chatTyping.label(), 'Adrian is typing…');
    room.handleIncomingEvent('livekit', typingEvent('p-unknown'), { participantId: 'p-unknown' });
    assert.deepEqual(dashboard.chatTyping.names(), ['Adrian', 'Someone']);
    assert.equal(timers.at(-1).ms, 6000);
    timers.at(-1).fn();
    assert.equal(dashboard.chatTyping.label(), 'Adrian is typing…');
});

test('a repeated typing event restarts the 6 s expiry', () => {
    const { dashboard, room, timers } = createDashboard();
    room.handleIncomingEvent('livekit', typingEvent('p-a'), { participantId: 'p-a' });
    room.handleIncomingEvent('livekit', typingEvent('p-a'), { participantId: 'p-a' });
    assert.equal(timers[0].cleared, true);
    assert.equal(timers[1].cleared, false);
    assert.equal(dashboard.chatTyping.names().length, 1);
});

test('the local participant own typing events are ignored', () => {
    const { dashboard, room } = createDashboard();
    room.handleIncomingEvent('livekit', typingEvent('me'), { participantId: 'me' });
    assert.deepEqual(dashboard.chatTyping.names(), []);
});

test('an arriving chat message from the typer clears that typer immediately', () => {
    const { dashboard, room } = createDashboard();
    room.handleIncomingEvent('livekit', typingEvent('p-a'), { participantId: 'p-a' });
    room.handleIncomingEvent('livekit', typingEvent('p-b'), { participantId: 'p-b' });
    const chat = buildWebMeetEvent(ROOM, WEBMEET_EVENT_TYPES.CHAT_REALTIME, {
        meetingId: ROOM,
        roomId: ROOM,
        message: { id: 'm-1', meetingId: ROOM, authorId: 'p-a', authorName: 'A', message: 'hi', kind: 'message', createdAt: new Date().toISOString() }
    });
    room.handleIncomingEvent('livekit', chat, { participantId: 'p-a' });
    assert.deepEqual(dashboard.chatTyping.names(), ['Someone']);
});

test('a typing event whose participantId differs from the LiveKit sender is rejected', () => {
    const { dashboard, room } = createDashboard();
    assert.throws(
        () => room.handleIncomingEvent('livekit', typingEvent('p-b'), { participantId: 'p-a' }),
        /mismatched sender/
    );
    assert.deepEqual(dashboard.chatTyping.names(), []);
});

test('leaving the room clears every typer and resets the throttle', () => {
    const { dashboard, room } = createDashboard();
    room.handleIncomingEvent('livekit', typingEvent('p-a'), { participantId: 'p-a' });
    dashboard.clearChatTyping();
    assert.deepEqual(dashboard.chatTyping.names(), []);
    assert.equal(dashboard.chatTyping.lastSentAt, null);
});

test('the indicator element is created after the chat list, is polite and hidden when empty', () => {
    const children = [];
    const list = { id: 'webmeetChatList', parentNode: { insertBefore: (el) => children.push(el) }, nextSibling: null };
    const makeEl = () => ({
        children: [], attrs: {}, hidden: false, isConnected: true, textContent: '',
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { this.children.push(c); },
        remove() { this.isConnected = false; }
    });
    const doc = { getElementById: (id) => (id === 'webmeetChatList' ? list : null), createElement: makeEl };
    const typing = new ChatTypingController({
        documentTarget: doc, getSelfId: () => 'me', setTimer: () => 1, clearTimer: () => {}
    });
    typing.receive('p-a', 'Adrian');
    const element = children[0];
    assert.equal(element.id, 'webmeetChatTyping');
    assert.equal(element.attrs['aria-live'], 'polite');
    assert.equal(element.hidden, false);
    assert.equal(element.children[0].textContent, 'Adrian is typing');
    assert.equal(element.children[1].className, 'webmeet-chat-typing-dots');
    typing.remove('p-a');
    assert.equal(element.hidden, true);
});
