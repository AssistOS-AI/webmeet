import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
    createMeeting,
    createStoreContext,
    getRoomBlackboard,
    joinMeeting,
    listMeetingEvents
} from '../../lib/webmeetStore.mjs';
import { dispatch } from '../../tools/webmeet_tool.mjs';
import { decryptRoomPayload, loadRoomRecord, mutateRoom } from '../../lib/store/roomRecords.mjs';
import { parseWebMeetEvent } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';
import { installEdgeJoinFixture } from './edge-join-fixture.mjs';
import { PRINCIPALS, directUserAuth } from './verified-grant-fixture.mjs';

const BLOB = { id: 'b'.repeat(48), agent: 'explorer', localPath: `blobs/${'b'.repeat(48)}` };

async function fixture(t) {
    const previousDataDir = process.env.WEBMEET_DATA_DIR;
    const previousMasterKey = process.env.PLOINKY_WEBMEET_MASTER_KEY;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'webmeet-message-pins-'));
    process.env.WEBMEET_DATA_DIR = root;
    process.env.PLOINKY_WEBMEET_MASTER_KEY = '0123456789abcdef0123456789abcdef';
    t.after(async () => {
        if (previousDataDir === undefined) delete process.env.WEBMEET_DATA_DIR;
        else process.env.WEBMEET_DATA_DIR = previousDataDir;
        if (previousMasterKey === undefined) delete process.env.PLOINKY_WEBMEET_MASTER_KEY;
        else process.env.PLOINKY_WEBMEET_MASTER_KEY = previousMasterKey;
        await fs.rm(root, { recursive: true, force: true });
    });
    const context = installEdgeJoinFixture(await createStoreContext(root));
    context.scriptaExplorerClient = async (tool, args) => {
        if (tool === 'scripta_crdt_ensure_folder') return { ok: true, folderPath: args.folderPath };
        if (tool === 'webmeet_media_commit') {
            return { ok: true, asset: {
                assetId: 'asset_m1', kind: 'file', filename: 'a.pdf', mimeType: 'application/pdf',
                extension: 'pdf', size: 10, workspaceUrl: `${args.roomFolderPath}/assets/asset_m1/a.pdf`
            } };
        }
        throw new Error(`Unexpected Explorer tool ${tool}`);
    };
    const hints = [];
    context.sendLiveKitRoomData = async (roomName, payload, options) => { hints.push({ roomName, payload, options }); };
    const users = {
        admin: await directUserAuth({ ...PRINCIPALS.admin, displayName: 'Root' }),
        ann: await directUserAuth({ id: 'user-ann', roles: ['user'], capabilities: ['explorer.access'], displayName: 'Ann' }),
        namedAdmin: await directUserAuth({ ...PRINCIPALS.namedAdmin })
    };
    const room = await createMeeting(context, { title: 'Pins', roomType: 'team', authInfo: users.admin });
    return { context, users, room, hints };
}

async function rawChat(f) {
    return decryptRoomPayload(f.context, await loadRoomRecord(f.context, f.room.id)).chatMessages;
}

async function send(f, auth, message) {
    return (await dispatch('webmeet_chat_send', { roomId: f.room.id, message }, f.context, auth)).message;
}

const pin = (f, auth, messageId, pinned = true) => dispatch(
    'webmeet_chat_pin', { roomId: f.room.id, messageId, pinned }, f.context, auth
);

async function events(f) {
    return (await listMeetingEvents(f.context, f.room.id)).map(parseWebMeetEvent);
}

test('admin pins and unpins; pinnedAt is projected, pinnedBy is stored and never projected', async (t) => {
    const f = await fixture(t);
    const sent = await send(f, f.users.ann, 'pin me');
    assert.equal(Object.hasOwn(sent, 'pinnedAt'), false);
    f.hints.length = 0;
    const pinned = await pin(f, f.users.admin, sent.id);
    assert.ok(pinned.message.pinnedAt);
    assert.equal(Object.hasOwn(pinned.message, 'pinnedBy'), false);
    const stored = (await rawChat(f)).find((entry) => entry.id === sent.id);
    assert.equal(stored.pinnedAt, pinned.message.pinnedAt);
    assert.equal(stored.pinnedBy.kind, 'authenticated-user');
    assert.ok(stored.pinnedBy.id);
    const updates = (await events(f)).filter((event) => event.type === 'chat.message.updated');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].payload.change, 'pin');
    assert.equal(f.hints.length, 1);
    assert.equal(parseWebMeetEvent(f.hints[0].payload).payload.change, 'pin');
    const listed = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.ann)).messages
        .find((entry) => entry.id === sent.id);
    assert.equal(listed.pinnedAt, pinned.message.pinnedAt);
    assert.equal(Object.hasOwn(listed, 'pinnedBy'), false);

    // Same state again: no event, no hint.
    f.hints.length = 0;
    const again = await pin(f, f.users.admin, sent.id);
    assert.equal(again.message.pinnedAt, pinned.message.pinnedAt);
    assert.equal(f.hints.length, 0);

    const unpinned = await pin(f, f.users.admin, sent.id, false);
    assert.equal(Object.hasOwn(unpinned.message, 'pinnedAt'), false);
    const after = (await rawChat(f)).find((entry) => entry.id === sent.id);
    assert.equal(Object.hasOwn(after, 'pinnedAt'), false);
    assert.equal(Object.hasOwn(after, 'pinnedBy'), false);
    f.hints.length = 0;
    await pin(f, f.users.admin, sent.id, false);
    assert.equal(f.hints.length, 0);
    assert.equal((await events(f)).filter((event) => event.type === 'chat.message.updated').length, 2);
});

test('namedAdmin and normal users cannot pin; guests cannot call the tool', async (t) => {
    const f = await fixture(t);
    const sent = await send(f, f.users.ann, 'hello');
    await assert.rejects(() => pin(f, f.users.ann, sent.id), /Access denied/);
    await assert.rejects(() => pin(f, f.users.namedAdmin, sent.id), /Access denied/);
    const guest = {
        invocation: {
            issuer: 'ploinky-router', subject: 'user:guest:g1',
            actor: { kind: 'guest', id: 'user:guest:g1', roles: ['guest'] },
            caller: { kind: 'user', id: 'user:guest:g1', roles: ['guest'] },
            scope: [`public:webmeet:room:${f.room.id}`], tool: 'webmeet_chat_pin'
        }
    };
    await assert.rejects(() => pin(f, guest, sent.id), /guest invocation cannot call "webmeet_chat_pin"/);
    assert.equal(Object.hasOwn((await rawChat(f)).find((entry) => entry.id === sent.id), 'pinnedAt'), false);
    await assert.rejects(
        () => dispatch('webmeet_chat_pin', { roomId: f.room.id, messageId: sent.id }, f.context, f.users.admin),
        /pinned/
    );
});

test('event messages and tombstones cannot be pinned; deleting a pinned message drops its pin', async (t) => {
    const f = await fixture(t);
    await mutateRoom(f.context, f.room.id, (record, payload) => {
        payload.chatMessages = payload.chatMessages || [];
        payload.chatMessages.push({
            id: 'audit-1', meetingId: f.room.id, authorId: 'x', authorName: 'X', message: 'audit',
            kind: 'event', createdAt: new Date().toISOString()
        });
    });
    await assert.rejects(() => pin(f, f.users.admin, 'audit-1'), /Audit messages cannot be pinned/);
    const sent = await send(f, f.users.ann, 'to delete');
    await pin(f, f.users.admin, sent.id);
    await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: sent.id }, f.context, f.users.ann);
    const stored = (await rawChat(f)).find((entry) => entry.id === sent.id);
    assert.ok(stored.deletedAt);
    assert.equal(Object.hasOwn(stored, 'pinnedAt'), false);
    assert.equal(Object.hasOwn(stored, 'pinnedBy'), false);
    await assert.rejects(() => pin(f, f.users.admin, sent.id), /deleted/);
});

test('the 51st pinned message throws; unpinning frees a slot', async (t) => {
    const f = await fixture(t);
    const ids = [];
    for (let i = 0; i < 51; i += 1) ids.push((await send(f, f.users.ann, `m${i}`)).id);
    for (let i = 0; i < 50; i += 1) await pin(f, f.users.admin, ids[i]);
    await assert.rejects(() => pin(f, f.users.admin, ids[50]), /at most 50 pinned/);
    await pin(f, f.users.admin, ids[0], false);
    assert.ok((await pin(f, f.users.admin, ids[50])).message.pinnedAt);
});

async function attach(f, extra = {}) {
    await joinMeeting(f.context, { meetingId: f.room.id, participantId: 'p-ann', displayName: 'Ann', authInfo: f.users.ann });
    const board = (await getRoomBlackboard(f.context, { roomId: f.room.id, participantId: 'owner-1', authInfo: f.users.admin })).workspace.activeBoardId;
    return dispatch('webmeet_attachment_publish', {
        roomId: f.room.id, boardId: board, participantId: 'p-ann', blobRef: BLOB, ...extra
    }, f.context, f.users.ann);
}

test('attachment caption becomes the message text; metadata is unchanged; default text without it', async (t) => {
    const f = await fixture(t);
    const plain = await attach(f);
    assert.equal(plain.message.message, 'a.pdf');
    const captioned = await attach(f, { caption: '  Q3 plan, please review  ' });
    assert.equal(captioned.message.message, 'Q3 plan, please review');
    assert.equal(captioned.message.metadata.attachments[0].assetId, 'asset_m1');
    assert.ok(captioned.message.metadata.blackboardWidgetId);
    assert.equal((await rawChat(f)).find((entry) => entry.id === captioned.message.id).message, 'Q3 plan, please review');
    const blank = await attach(f, { caption: '   ' });
    assert.equal(blank.message.message, 'a.pdf');
});

test('a too-long caption throws before anything is written; the limit counts code points', async (t) => {
    const f = await fixture(t);
    const before = (await rawChat(f)).length;
    await assert.rejects(() => attach(f, { caption: 'x'.repeat(4001) }), /caption is too long/);
    assert.equal((await rawChat(f)).length, before);
    const emoji = '\u{1F600}'.repeat(4000);
    assert.equal((await attach(f, { caption: emoji })).message.message, emoji);
    await assert.rejects(() => attach(f, { caption: `${emoji}x` }), /caption is too long/);
});

test('guests cannot call attachment publish', async (t) => {
    const f = await fixture(t);
    const guest = {
        invocation: {
            issuer: 'ploinky-router', subject: 'user:guest:g1',
            actor: { kind: 'guest', id: 'user:guest:g1', roles: ['guest'] },
            caller: { kind: 'user', id: 'user:guest:g1', roles: ['guest'] },
            scope: [`public:webmeet:room:${f.room.id}`], tool: 'webmeet_attachment_publish'
        }
    };
    await assert.rejects(
        () => dispatch('webmeet_attachment_publish', { roomId: f.room.id, boardId: 'b', participantId: 'p', blobRef: BLOB, caption: 'hi' }, f.context, guest),
        /guest invocation cannot call/
    );
});

test('mcp-config declares pinned and caption and no author or owner arguments', async () => {
    const config = JSON.parse(await fs.readFile(path.resolve(import.meta.dirname, '../../mcp-config.json'), 'utf8'));
    const tools = config.tools || config;
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const pinTool = byName.get('webmeet_chat_pin');
    assert.deepEqual(Object.keys(pinTool.inputSchema).sort(), ['messageId', 'pinned', 'roomId']);
    assert.equal(pinTool.inputSchema.pinned.type, 'boolean');
    assert.equal(pinTool.inputSchema.pinned.optional, false);
    const publish = byName.get('webmeet_attachment_publish');
    assert.deepEqual(publish.inputSchema.caption, { type: 'string', optional: true });
    for (const tool of [pinTool, publish]) {
        for (const key of Object.keys(tool.inputSchema)) {
            assert.doesNotMatch(key, /^(author|owner|pinnedBy)/i);
        }
    }
});
