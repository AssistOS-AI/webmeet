import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    fromPeerChatMessage,
    toPeerChatMessage
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-message-wire.js';

function projected() {
    return {
        id: 'chat-1',
        meetingId: 'room_1',
        authorId: 'participant-a',
        authorName: 'Ada',
        message: 'hello',
        kind: 'user',
        createdAt: '2026-12-08T10:00:00.000Z',
        editedAt: '2026-12-08T10:01:00.000Z',
        replyTo: { id: 'chat-0', extra: 'x' },
        metadata: { commandId: 'c1' },
        reactions: [{ emoji: '\u{1F44D}', count: 2, viewerReacted: true, names: ['Ada', 'Bo'] }],
        viewerIsOwner: true,
        viewerCanDelete: true,
        owner: { kind: 'authenticated-user', id: 'user-1' },
        secret: 'leak'
    };
}

test('toPeerChatMessage keeps only allow-listed projected fields and drops viewer flags', () => {
    const peer = toPeerChatMessage(projected());
    assert.deepEqual(peer, {
        id: 'chat-1',
        meetingId: 'room_1',
        authorId: 'participant-a',
        authorName: 'Ada',
        message: 'hello',
        kind: 'user',
        createdAt: '2026-12-08T10:00:00.000Z',
        editedAt: '2026-12-08T10:01:00.000Z',
        replyTo: { id: 'chat-0' },
        metadata: { commandId: 'c1' },
        reactions: [{ emoji: '\u{1F44D}', count: 2, names: ['Ada', 'Bo'] }]
    });
    assert.equal('viewerIsOwner' in peer, false);
    assert.equal('viewerCanDelete' in peer, false);
    assert.equal('viewerReacted' in peer.reactions[0], false);
});

test('toPeerChatMessage rejects non-objects and defaults reactions to an array', () => {
    assert.equal(toPeerChatMessage(null), null);
    assert.equal(toPeerChatMessage([]), null);
    assert.deepEqual(toPeerChatMessage({ id: 'a', message: 'x' }).reactions, []);
});

test('fromPeerChatMessage forces viewer flags false and honors canDelete only for admins', () => {
    const wire = { ...projected(), viewerReacted: true };
    const plain = fromPeerChatMessage(wire);
    assert.equal(plain.viewerIsOwner, false);
    assert.equal(plain.viewerCanDelete, false);
    assert.equal(plain.reactions[0].viewerReacted, false);
    assert.equal('owner' in plain, false);
    assert.equal('secret' in plain, false);
    const admin = fromPeerChatMessage(wire, { canDelete: true });
    assert.equal(admin.viewerIsOwner, false);
    assert.equal(admin.viewerCanDelete, true);
    assert.equal(fromPeerChatMessage('x'), null);
});

test('fromPeerChatMessage gives the delete flag only to user messages', () => {
    assert.equal(fromPeerChatMessage({ id: 'a', kind: 'user', message: 'x' }, { canDelete: true }).viewerCanDelete, true);
    assert.equal(fromPeerChatMessage({ id: 'b', kind: 'event', message: 'x' }, { canDelete: true }).viewerCanDelete, false);
});

test('publishAudit republishes the allow-listed peer shape, not the raw server message', async () => {
    const { BlackboardNetworkAdapter } = await import('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/blackboard/blackboard-network-adapter.js');
    const published = [];
    const adapter = new BlackboardNetworkAdapter({
        roomId: 'room-1',
        runTool: async () => ({}),
        publishRealtimePayload: async (payload) => { published.push(payload); }
    });
    await adapter.publishAudit({
        auditMessage: { id: 'a1', kind: 'event', message: 'did x', viewerCanDelete: true, viewerIsOwner: true, owner: { id: 'secret' } }
    });
    assert.equal(published.length, 1);
    assert.equal(published[0].message.id, 'a1');
    assert.equal('viewerCanDelete' in published[0].message, false);
    assert.equal('owner' in published[0].message, false);
});
