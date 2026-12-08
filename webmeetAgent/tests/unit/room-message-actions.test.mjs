import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
    appendMeetingChat,
    createMeeting,
    createStoreContext,
    getRoomBlackboard,
    joinMeeting,
    listMeetingEvents,
    publishRoomAttachment,
    updateMeetingChat
} from '../../lib/webmeetStore.mjs';
import { dispatch } from '../../tools/webmeet_tool.mjs';
import { decryptRoomPayload, loadRoomRecord, mutateRoom } from '../../lib/store/roomRecords.mjs';
import { normalizeReactionEmoji } from '../../lib/services/roomMessageActions.mjs';
import { parseWebMeetEvent } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';
import { installEdgeJoinFixture } from './edge-join-fixture.mjs';
import { PRINCIPALS, directUserAuth } from './verified-grant-fixture.mjs';

const BLOB = { id: 'b'.repeat(48), agent: 'explorer', localPath: `blobs/${'b'.repeat(48)}` };
const HEART = '\u{2764}\u{FE0F}';
const THUMB = '\u{1F44D}';

async function fixture(t) {
    const previousDataDir = process.env.WEBMEET_DATA_DIR;
    const previousMasterKey = process.env.PLOINKY_WEBMEET_MASTER_KEY;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'webmeet-message-actions-'));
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
        bob: await directUserAuth({ id: 'user-bob', roles: ['user'], capabilities: ['explorer.access'], displayName: 'Bob' }),
        reactor: await directUserAuth({ id: 'reactor-secret-id', roles: ['user'], capabilities: ['explorer.access'], displayName: 'Rae' }),
        namedAdmin: await directUserAuth({ ...PRINCIPALS.namedAdmin })
    };
    const room = await createMeeting(context, { title: 'Actions', roomType: 'team', authInfo: users.admin });
    return { context, users, room, hints };
}

function guestAuth(roomId, guestId) {
    const subject = `user:guest:${guestId}`;
    return {
        invocation: {
            issuer: 'ploinky-router',
            subject,
            actor: { kind: 'guest', id: subject, roles: ['guest'] },
            caller: { kind: 'user', id: subject, roles: ['guest'] },
            scope: [`public:webmeet:room:${roomId}`],
            tool: 'webmeet_room_join_guest'
        }
    };
}

async function guestRoom(f, title = 'Guest actions') {
    const room = await createMeeting(f.context, { title, roomType: 'guest', authInfo: f.users.admin });
    const join = async (guestId, participantId, displayName) => {
        const auth = guestAuth(room.id, guestId);
        await dispatch('webmeet_room_join_guest', { roomId: room.id, displayName, participantId }, f.context, auth);
        return auth;
    };
    return { room, join };
}

async function rawChat(f, roomId = f.room.id) {
    return decryptRoomPayload(f.context, await loadRoomRecord(f.context, roomId)).chatMessages;
}

async function sendAs(f, auth, message, extra = {}, roomId = f.room.id) {
    return (await dispatch('webmeet_chat_send', { roomId, message, ...extra }, f.context, auth)).message;
}

async function events(f, roomId = f.room.id) {
    return (await listMeetingEvents(f.context, roomId)).map(parseWebMeetEvent);
}

test('new messages store a server-set owner and callers cannot supply one', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'hello', {
        owner: { kind: 'guest-session', id: 'forged' }, authorId: 'forged', authorName: 'Forged'
    });
    assert.equal(sent.authorId, 'user-ann');
    const stored = (await rawChat(f)).find((entry) => entry.id === sent.id);
    assert.deepEqual(stored.owner, { kind: 'authenticated-user', id: 'user-ann' });
    assert.equal(Object.hasOwn(sent, 'owner'), false);
    assert.equal(sent.viewerIsOwner, true);
    assert.equal(sent.viewerCanDelete, true);
    assert.deepEqual(sent.reactions, []);

    const { room, join } = await guestRoom(f);
    const auth = await join('g1', 'p-g1', 'Gail');
    const guestSent = await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-g1', message: 'hi' }, f.context, auth);
    const guestStored = (await rawChat(f, room.id)).find((entry) => entry.id === guestSent.message.id);
    assert.deepEqual(guestStored.owner, { kind: 'guest-session', id: 'user:guest:g1' });
    assert.equal(guestSent.message.viewerIsOwner, true);
    assert.equal(Object.hasOwn(guestSent.message, 'owner'), false);
});

test('user A edits own message: text replaced, editedAt set, one updated event with change edit', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'before');
    const edited = await dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'after' }, f.context, f.users.ann);
    assert.equal(edited.message.message, 'after');
    assert.ok(edited.message.editedAt);
    assert.equal(edited.message.viewerIsOwner, true);
    const stored = (await rawChat(f)).find((entry) => entry.id === sent.id);
    assert.equal(stored.message, 'after');
    assert.equal(stored.editedAt, edited.message.editedAt);
    const updates = (await events(f)).filter((event) => event.type === 'chat.message.updated');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].payload.change, 'edit');
    assert.equal(updates[0].payload.chatMessageId, sent.id);
});

test('user B cannot edit A, and the payload is unchanged', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'mine');
    const before = JSON.stringify(await rawChat(f));
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'hijack' }, f.context, f.users.bob),
        /only the author can edit/
    );
    assert.equal(JSON.stringify(await rawChat(f)), before);
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'x' }, f.context, f.users.admin),
        /only the author can edit/
    );
});

test('audit event and attachment messages cannot be edited', async (t) => {
    const f = await fixture(t);
    const audit = (await appendMeetingChat(f.context, {
        meetingId: f.room.id, authorId: 'user-ann', authorName: 'Ann', message: 'audit', kind: 'event',
        metadata: { status: 'pending', commandId: 'c1' }, authInfo: f.users.ann
    })).message;
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: audit.id, message: 'x' }, f.context, f.users.ann),
        /Audit messages cannot be edited/
    );
    await joinMeeting(f.context, { meetingId: f.room.id, participantId: 'p-ann', displayName: 'Ann', authInfo: f.users.ann });
    const board = (await getRoomBlackboard(f.context, { roomId: f.room.id, participantId: 'owner-1', authInfo: f.users.admin })).workspace.activeBoardId;
    const published = await dispatch('webmeet_attachment_publish', {
        roomId: f.room.id, boardId: board, participantId: 'p-ann', blobRef: BLOB
    }, f.context, f.users.ann);
    assert.equal(published.message.viewerIsOwner, true);
    assert.equal(Object.hasOwn(published.message, 'owner'), false);
    assert.deepEqual((await rawChat(f)).find((entry) => entry.id === published.message.id).owner, { kind: 'authenticated-user', id: 'user-ann' });
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: published.message.id, message: 'x' }, f.context, f.users.ann),
        /Attachment messages cannot be edited/
    );
    // Q5: deleting the attachment message leaves the Blackboard widget and the resource.
    const deleted = await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: published.message.id }, f.context, f.users.ann);
    assert.equal(deleted.message.deletedAt.length > 0, true);
    const payload = decryptRoomPayload(f.context, await loadRoomRecord(f.context, f.room.id));
    assert.equal(payload.resources.some((entry) => entry.assetId === 'asset_m1'), true);
    const boardAfter = await getRoomBlackboard(f.context, { roomId: f.room.id, boardId: board, participantId: 'owner-1', authInfo: f.users.admin });
    assert.ok(JSON.stringify(boardAfter).includes('asset_m1'));
});

test('verified admin deletes another user message; non-admins and namedAdmin cannot', async (t) => {
    const f = await fixture(t);
    const bob = await sendAs(f, f.users.bob, 'bob says');
    await assert.rejects(
        () => dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: bob.id }, f.context, f.users.ann),
        /only the author or an administrator/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: bob.id }, f.context, f.users.namedAdmin),
        /only the author or an administrator/
    );
    const listedForAdmin = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.admin)).messages;
    assert.equal(listedForAdmin[0].viewerCanDelete, true);
    assert.equal(listedForAdmin[0].viewerIsOwner, false);
    const listedForAnn = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.ann)).messages;
    assert.equal(listedForAnn[0].viewerCanDelete, false);

    const deleted = await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: bob.id }, f.context, f.users.admin);
    assert.deepEqual(Object.keys(deleted.message).sort(), [
        'createdAt', 'deletedAt', 'id', 'kind', 'meetingId', 'reactions', 'viewerCanDelete', 'viewerIsOwner'
    ]);
    assert.equal(deleted.message.viewerCanDelete, false);
    const stored = (await rawChat(f)).find((entry) => entry.id === bob.id);
    assert.deepEqual(Object.keys(stored).sort(), ['createdAt', 'deletedAt', 'deletedBy', 'id', 'kind']);
    assert.equal(stored.deletedBy, 'admin');
    const own = await sendAs(f, f.users.ann, 'ann says');
    await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: own.id }, f.context, f.users.ann);
    assert.equal((await rawChat(f)).find((entry) => entry.id === own.id).deletedBy, 'author');
});

test('delete is idempotent and a tombstone refuses edit, react and reply', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'short lived');
    await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: sent.id }, f.context, f.users.ann);
    const hintsAfterFirst = f.hints.length;
    const again = await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: sent.id }, f.context, f.users.ann);
    assert.ok(again.message.deletedAt);
    assert.equal((await events(f)).filter((event) => event.payload.change === 'delete').length, 1);
    assert.equal(f.hints.length, hintsAfterFirst, 'a repeated delete sends no hint');
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'x' }, f.context, f.users.ann),
        /Chat message was deleted/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: sent.id, emoji: THUMB, action: 'add' }, f.context, f.users.bob),
        /Chat message was deleted/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_send', { roomId: f.room.id, message: 'reply', replyToId: sent.id }, f.context, f.users.bob),
        /Reply target was deleted/
    );
    const listed = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.bob)).messages;
    assert.equal(JSON.stringify(listed).includes('short lived'), false);
});

test('legacy messages: only a plain user text of the caller is owned', async (t) => {
    const f = await fixture(t);
    const legacyText = (await appendMeetingChat(f.context, {
        meetingId: f.room.id, authorId: 'user-ann', authorName: 'Ann', message: 'legacy text', skipAccessCheck: true
    })).message;
    assert.equal(Object.hasOwn((await rawChat(f)).find((entry) => entry.id === legacyText.id), 'owner'), false);
    const listed = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.ann)).messages;
    assert.equal(listed[0].viewerIsOwner, true);
    const edited = await dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: legacyText.id, message: 'legacy edited' }, f.context, f.users.ann);
    assert.equal(edited.message.message, 'legacy edited');

    const legacyAttachment = (await appendMeetingChat(f.context, {
        meetingId: f.room.id, authorId: 'user-ann', authorName: 'Ann', message: 'a.pdf',
        metadata: { attachments: [{ assetId: 'x' }], blackboardWidgetId: 'w1' }, skipAccessCheck: true
    })).message;
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: legacyAttachment.id, message: 'x' }, f.context, f.users.ann),
        /Attachment messages cannot be edited/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: legacyAttachment.id }, f.context, f.users.ann),
        /only the author or an administrator/
    );
    await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: legacyAttachment.id }, f.context, f.users.admin);
    assert.equal((await rawChat(f)).find((entry) => entry.id === legacyAttachment.id).deletedBy, 'admin');
});

test('legacy guest messages are owned by nobody, even by a user whose id equals the participant id', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f, 'Legacy guest');
    const guest = await join('g1', 'p-legacy', 'Gail');
    const legacy = (await appendMeetingChat(f.context, {
        meetingId: room.id, authorId: 'p-legacy', authorName: 'Gail', message: 'old guest text', skipAccessCheck: true
    })).message;
    await assert.rejects(
        () => dispatch('webmeet_chat_edit_guest', { roomId: room.id, participantId: 'p-legacy', messageId: legacy.id, message: 'x' }, f.context, guest),
        /only the author can edit/
    );
    const lookalike = await directUserAuth({ id: 'p-legacy', roles: ['user'], capabilities: ['explorer.access'] });
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: room.id, messageId: legacy.id, message: 'x' }, f.context, lookalike),
        /only the author can edit/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_delete_guest', { roomId: room.id, participantId: 'p-legacy', messageId: legacy.id }, f.context, guest),
        /only the author or an administrator/
    );
    await dispatch('webmeet_chat_delete', { roomId: room.id, messageId: legacy.id }, f.context, f.users.admin);
});

test('reactions: add is idempotent, remove takes it away, limits and emoji validation', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'react to me');
    const react = (auth, emoji, action = 'add') => dispatch('webmeet_chat_react', {
        roomId: f.room.id, messageId: sent.id, emoji, action
    }, f.context, auth);
    await react(f.users.bob, THUMB);
    const second = await react(f.users.bob, THUMB);
    assert.deepEqual(second.message.reactions, [{ emoji: THUMB, count: 1, viewerReacted: true, names: ['Bob'] }]);
    assert.equal((await rawChat(f)).find((entry) => entry.id === sent.id).reactions[0].owners.length, 1);
    assert.equal((await events(f)).filter((event) => event.payload.change === 'react').length, 1, 'the repeat is a no-op');
    const other = await react(f.users.ann, THUMB);
    assert.equal(other.message.reactions[0].count, 2);
    const removed = await react(f.users.bob, THUMB, 'remove');
    assert.deepEqual(removed.message.reactions, [{ emoji: THUMB, count: 1, viewerReacted: false, names: ['Ann'] }]);
    await react(f.users.bob, THUMB, 'remove');
    await react(f.users.ann, THUMB, 'remove');
    assert.deepEqual((await rawChat(f)).find((entry) => entry.id === sent.id).reactions, []);

    const emoji = Array.from({ length: 21 }, (_, index) => String.fromCodePoint(0x1F600 + index));
    for (const value of emoji.slice(0, 20)) await react(f.users.bob, value);
    await assert.rejects(() => react(f.users.bob, emoji[20]), /at most 20 distinct reactions/);
    await react(f.users.ann, emoji[0]);

    for (const bad of ['<script>', `${THUMB}${THUMB}`, 'a', '', '\u{1F1EB}\u{1F1F7}', '1\u{FE0F}\u{20E3}', '\u{200D}', '\u{FE0F}']) {
        await assert.rejects(() => react(f.users.bob, bad), /single emoji|Missing required/, JSON.stringify(bad));
    }
    await assert.rejects(() => react(f.users.bob, THUMB, 'toggle'), /"add" or "remove"/);
});

test('emoji validation accepts one pictograph cluster of at most 16 UTF-16 units', () => {
    for (const ok of [THUMB, HEART, '\u{1F44D}\u{1F3FD}', '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}', '\u{1F3F3}\u{FE0F}\u{200D}\u{1F308}']) {
        assert.equal(normalizeReactionEmoji(ok), ok);
    }
    const tooLong = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}\u{200D}\u{1F468}\u{200D}\u{1F469}';
    assert.equal([...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(tooLong)].length, 1);
    assert.ok(tooLong.length > 16);
    assert.throws(() => normalizeReactionEmoji(tooLong), /single emoji/);
    assert.throws(() => normalizeReactionEmoji(`${THUMB} `), /single emoji/);
    assert.throws(() => normalizeReactionEmoji(`${THUMB}\u{1F600}`), /single emoji/);
});

test('message length limit is 4000 characters on send and edit', async (t) => {
    const f = await fixture(t);
    const ok = await sendAs(f, f.users.ann, 'a'.repeat(4000));
    await assert.rejects(() => dispatch('webmeet_chat_send', { roomId: f.room.id, message: 'a'.repeat(4001) }, f.context, f.users.ann), /too long/);
    await assert.rejects(
        () => dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: ok.id, message: 'b'.repeat(4001) }, f.context, f.users.ann),
        /too long/
    );
    const edited = await dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: ok.id, message: 'b'.repeat(4000) }, f.context, f.users.ann);
    assert.equal(edited.message.message.length, 4000);
    const { room, join } = await guestRoom(f, 'Guest limit');
    const guest = await join('g1', 'p-g1', 'Gail');
    await assert.rejects(
        () => dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-g1', message: 'a'.repeat(4001) }, f.context, guest),
        /too long/
    );
});

test('replyToId: stored for a message in the same room, refused for unknown or other-room targets', async (t) => {
    const f = await fixture(t);
    const target = await sendAs(f, f.users.ann, 'original');
    const reply = await sendAs(f, f.users.bob, 'answer', { replyToId: target.id });
    assert.deepEqual(reply.replyTo, { id: target.id });
    assert.deepEqual((await rawChat(f)).find((entry) => entry.id === reply.id).replyTo, { id: target.id });
    await assert.rejects(() => sendAs(f, f.users.bob, 'x', { replyToId: 'chat_unknown' }), /Reply target was not found/);
    const other = await createMeeting(f.context, { title: 'Other', roomType: 'team', authInfo: f.users.admin });
    const foreign = await sendAs(f, f.users.ann, 'elsewhere', {}, other.id);
    await assert.rejects(() => sendAs(f, f.users.bob, 'x', { replyToId: foreign.id }), /Reply target was not found/);
    const { room, join } = await guestRoom(f, 'Guest reply');
    const guest = await join('g1', 'p-g1', 'Gail');
    const first = await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-g1', message: 'one' }, f.context, guest);
    const second = await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-g1', message: 'two', replyToId: first.message.id }, f.context, guest);
    assert.deepEqual(second.message.replyTo, { id: first.message.id });
    await assert.rejects(
        () => dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-g1', message: 'x', replyToId: target.id }, f.context, guest),
        /Reply target was not found/
    );
});

test('guests: edit, delete, react own and others; session binding decides ownership', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f);
    const one = await join('g1', 'p-1', 'Gail');
    const two = await join('g2', 'p-2', 'Hank');
    const base = { roomId: room.id };
    const sent = (await dispatch('webmeet_chat_send_guest', { ...base, participantId: 'p-1', message: 'first' }, f.context, one)).message;
    const edited = await dispatch('webmeet_chat_edit_guest', { ...base, participantId: 'p-1', messageId: sent.id, message: 'first edited' }, f.context, one);
    assert.equal(edited.message.message, 'first edited');
    assert.equal(edited.message.viewerIsOwner, true);
    await assert.rejects(
        () => dispatch('webmeet_chat_edit_guest', { ...base, participantId: 'p-2', messageId: sent.id, message: 'hijack' }, f.context, two),
        /only the author can edit/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_edit_guest', { ...base, participantId: 'p-1', messageId: sent.id, message: 'hijack' }, f.context, two),
        /already bound to another caller/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_delete_guest', { ...base, participantId: 'p-2', messageId: sent.id }, f.context, two),
        /only the author or an administrator/
    );
    const reacted = await dispatch('webmeet_chat_react_guest', { ...base, participantId: 'p-2', messageId: sent.id, emoji: THUMB, action: 'add' }, f.context, two);
    assert.deepEqual(reacted.message.reactions, [{ emoji: THUMB, count: 1, viewerReacted: true, names: ['Hank'] }]);
    assert.equal(reacted.message.viewerIsOwner, false);
    const deleted = await dispatch('webmeet_chat_delete_guest', { ...base, participantId: 'p-1', messageId: sent.id }, f.context, one);
    assert.ok(deleted.message.deletedAt);
    assert.equal((await rawChat(f, room.id)).find((entry) => entry.id === sent.id).deletedBy, 'author');
});

test('guest variants are allow-listed; the signed-in tools stay closed to guests', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f);
    const guest = await join('g1', 'p-1', 'Gail');
    const sent = (await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-1', message: 'x' }, f.context, guest)).message;
    for (const tool of ['webmeet_chat_edit', 'webmeet_chat_delete', 'webmeet_chat_react', 'webmeet_chat_list']) {
        await assert.rejects(
            () => dispatch(tool, { roomId: room.id, messageId: sent.id, message: 'x', emoji: THUMB, action: 'add' }, f.context, guest),
            new RegExp(`guest invocation cannot call "${tool}"`)
        );
    }
});

test('guest removed before the lock cannot edit, delete or react', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f);
    const guest = await join('g1', 'p-1', 'Gail');
    const sent = (await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-1', message: 'x' }, f.context, guest)).message;
    const actions = await import('../../lib/services/roomMessageActions.mjs');
    const { withVerifiedGuestParticipantOwner } = await import('../../lib/services/roomParticipants.mjs');
    const removeBeforeLock = {
        cleanupRoomPresence: () => {
            mutateRoom(f.context, room.id, (_record, payload) => {
                payload.members = payload.members.filter((member) => member.id !== 'p-1');
            });
        }
    };
    const base = { meetingId: room.id, participantId: 'p-1', messageId: sent.id };
    const attempts = [
        (deps) => actions.editGuestRoomChat(f.context, { ...base, message: 'late edit' }, deps),
        (deps) => actions.deleteGuestRoomChat(f.context, base, deps),
        (deps) => actions.reactGuestRoomChat(f.context, { ...base, emoji: THUMB, action: 'add' }, deps)
    ];
    for (const attempt of attempts) {
        await assert.rejects(
            () => withVerifiedGuestParticipantOwner(f.context, guest, room.id, () => attempt(removeBeforeLock)),
            /Guest participant is not joined/
        );
        // The first attempt removes the member; restore it for the next one.
        await join('g1', 'p-1', 'Gail');
    }
    const stored = (await rawChat(f, room.id)).find((entry) => entry.id === sent.id);
    assert.equal(stored.message, 'x');
    assert.equal(stored.deletedAt, undefined);
    assert.equal(stored.reactions, undefined);
});

test('ownership follows the guest session across a rejoin under a new participant id', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f);
    const first = await join('g1', 'p-old', 'Gail');
    const sent = (await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-old', message: 'before rejoin' }, f.context, first)).message;
    const rejoined = await join('g1', 'p-new', 'Gail');
    const edited = await dispatch('webmeet_chat_edit_guest', {
        roomId: room.id, participantId: 'p-new', messageId: sent.id, message: 'after rejoin'
    }, f.context, rejoined);
    assert.equal(edited.message.message, 'after rejoin');
    assert.equal(edited.message.viewerIsOwner, true);
    const listed = await dispatch('webmeet_chat_list_guest', { roomId: room.id, participantId: 'p-new' }, f.context, rejoined);
    assert.equal(listed.messages[0].viewerIsOwner, true);
    const other = await join('g2', 'p-other', 'Hank');
    await assert.rejects(
        () => dispatch('webmeet_chat_edit_guest', { roomId: room.id, participantId: 'p-other', messageId: sent.id, message: 'no' }, f.context, other),
        /only the author can edit/
    );
});

test('projection never leaks owners or reactor ids to guests, and list_guest is read-only', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f);
    const guest = await join('g1', 'p-1', 'Gail');
    const own = (await dispatch('webmeet_chat_send_guest', { roomId: room.id, participantId: 'p-1', message: 'guest text' }, f.context, guest)).message;
    const fromUser = await sendAs(f, f.users.ann, 'user text', {}, room.id);
    await dispatch('webmeet_chat_react', { roomId: room.id, messageId: own.id, emoji: THUMB, action: 'add' }, f.context, f.users.reactor);
    await dispatch('webmeet_chat_react', { roomId: room.id, messageId: fromUser.id, emoji: HEART, action: 'add' }, f.context, f.users.reactor);

    const recordFile = path.join(f.context.meetingsDir, `${room.id}.json`);
    const before = await fs.readFile(recordFile, 'utf8');
    const listed = await dispatch('webmeet_chat_list_guest', { roomId: room.id, participantId: 'p-1' }, f.context, guest);
    assert.equal(await fs.readFile(recordFile, 'utf8'), before, 'the guest list must not write the room');
    const details = await dispatch('webmeet_room_guest_get', { roomId: room.id, participantId: 'p-1' }, f.context, guest);
    for (const payload of [listed.messages, details.chat]) {
        const text = JSON.stringify(payload);
        assert.equal(text.includes('"owner"'), false);
        assert.equal(text.includes('reactor-secret-id'), false);
        assert.equal(text.includes('user:guest:g1'), false);
        assert.equal(text.includes('deletedBy'), false);
    }
    assert.deepEqual(listed.messages.map((entry) => [entry.viewerIsOwner, entry.viewerCanDelete]), [[true, true], [false, false]]);
    assert.deepEqual(listed.messages[0].reactions, [{ emoji: THUMB, count: 1, viewerReacted: false, names: ['Rae'] }]);
    assert.deepEqual(details.chat, listed.messages);
    await assert.rejects(
        () => dispatch('webmeet_chat_list_guest', { roomId: room.id, participantId: 'p-1' }, f.context, guestAuth(room.id, 'g-other')),
        /already bound to another caller/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_list_guest', { roomId: f.room.id, participantId: 'p-1' }, f.context, guest),
        /Public room join scope does not match this room/
    );
});

test('list projects per viewer and never exposes owner or user-only fields', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'hello');
    await dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: sent.id, emoji: THUMB, action: 'add' }, f.context, f.users.bob);
    const forBob = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.bob)).messages[0];
    assert.equal(forBob.viewerIsOwner, false);
    assert.equal(forBob.reactions[0].viewerReacted, true);
    const forAnn = (await dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.ann)).messages[0];
    assert.equal(forAnn.viewerIsOwner, true);
    assert.equal(forAnn.reactions[0].viewerReacted, false);
    for (const message of [forBob, forAnn]) {
        assert.equal(JSON.stringify(message).includes('"owner"'), false);
        assert.deepEqual(Object.keys(message).sort(), [
            'authorId', 'authorName', 'createdAt', 'id', 'kind', 'message', 'meetingId', 'reactions', 'viewerCanDelete', 'viewerIsOwner'
        ].sort());
    }
});

test('updateRoomChat refuses a user message and projects audit messages', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'user text');
    await assert.rejects(
        () => updateMeetingChat(f.context, { meetingId: f.room.id, messageId: sent.id, message: 'overwritten', skipAccessCheck: true }),
        /Only event audit messages can be updated/
    );
    assert.equal((await rawChat(f)).find((entry) => entry.id === sent.id).message, 'user text');
    const appended = await appendMeetingChat(f.context, {
        meetingId: f.room.id, authorId: 'user-ann', authorName: 'Ann', message: 'pending', kind: 'event',
        metadata: { status: 'pending', commandId: 'cmd-1' }, dedupeCommandId: 'cmd-1', authInfo: f.users.ann
    });
    const updated = await updateMeetingChat(f.context, {
        meetingId: f.room.id, messageId: appended.message.id, message: 'done', metadata: { status: 'success', commandId: 'cmd-1' }, authInfo: f.users.ann
    });
    const dedup = await appendMeetingChat(f.context, {
        meetingId: f.room.id, authorId: 'user-ann', authorName: 'Ann', message: 'again', kind: 'event',
        metadata: { commandId: 'cmd-1' }, dedupeCommandId: 'cmd-1', authInfo: f.users.ann
    });
    assert.equal(dedup.deduplicated, true);
    for (const message of [appended.message, updated.message, dedup.message]) {
        assert.equal(Object.hasOwn(message, 'owner'), false);
        assert.equal(message.viewerIsOwner, false);
        assert.equal(message.viewerCanDelete, false);
        assert.deepEqual(message.reactions, []);
        assert.equal(message.kind, 'event');
    }
    assert.ok(updated.message.updatedAt);
    assert.equal(updated.message.metadata.status, 'success');
    await assert.rejects(
        () => dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: appended.message.id }, f.context, f.users.admin),
        /Audit messages cannot be deleted/
    );
    await assert.rejects(
        () => dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: appended.message.id, emoji: THUMB, action: 'add' }, f.context, f.users.ann),
        /Audit messages cannot be reacted to/
    );
});

test('concurrent react and edit on one message both survive', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'original');
    await Promise.all([
        dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: sent.id, emoji: THUMB, action: 'add' }, f.context, f.users.bob),
        dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'edited meanwhile' }, f.context, f.users.ann),
        dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: sent.id, emoji: HEART, action: 'add' }, f.context, f.users.reactor)
    ]);
    const stored = (await rawChat(f)).find((entry) => entry.id === sent.id);
    assert.equal(stored.message, 'edited meanwhile');
    assert.deepEqual(stored.reactions.map((entry) => entry.emoji).sort(), [HEART, THUMB].sort());
});

test('the change hint is sender-less, sent after the save, and a failed hint never fails the tool', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'hint me');
    assert.equal(f.hints.length, 0, 'sending sends no change hint');
    await dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'hint me now' }, f.context, f.users.ann);
    assert.equal(f.hints.length, 1);
    const record = await loadRoomRecord(f.context, f.room.id);
    assert.equal(f.hints[0].roomName, record.roomName);
    const hint = parseWebMeetEvent(f.hints[0].payload);
    assert.equal(hint.type, 'chat.message.changed');
    assert.equal(hint.room, f.room.id);
    assert.deepEqual(
        { meetingId: hint.payload.meetingId, chatMessageId: hint.payload.chatMessageId, change: hint.payload.change },
        { meetingId: f.room.id, chatMessageId: sent.id, change: 'edit' }
    );
    for (const key of ['authorId', 'sender', 'senderId', 'participantId', 'message']) {
        assert.equal(Object.hasOwn(hint.payload, key), false, key);
    }
    await dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: sent.id, emoji: THUMB, action: 'add' }, f.context, f.users.bob);
    await dispatch('webmeet_chat_delete', { roomId: f.room.id, messageId: sent.id }, f.context, f.users.ann);
    assert.deepEqual(f.hints.map((entry) => parseWebMeetEvent(entry.payload).payload.change), ['edit', 'react', 'delete']);

    const failing = await sendAs(f, f.users.ann, 'second');
    f.context.sendLiveKitRoomData = async () => { throw new Error('LiveKit room API failed: down'); };
    const edited = await dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: failing.id, message: 'second edited' }, f.context, f.users.ann);
    assert.equal(edited.message.message, 'second edited');
    f.context.sendLiveKitRoomData = () => { throw new Error('synchronous failure'); };
    const reacted = await dispatch('webmeet_chat_react', { roomId: f.room.id, messageId: failing.id, emoji: HEART, action: 'add' }, f.context, f.users.bob);
    assert.equal(reacted.message.reactions.length, 1);
    assert.equal((await rawChat(f)).find((entry) => entry.id === failing.id).message, 'second edited');
});

test('room events list returns nextCursor and cursorFound, honours afterId, and reads access from the record only', async (t) => {
    const f = await fixture(t);
    const sent = await sendAs(f, f.users.ann, 'poll me');
    const list = (afterId, auth = f.users.bob) => dispatch('webmeet_room_events_list', { roomId: f.room.id, ...(afterId === undefined ? {} : { afterId }) }, f.context, auth);
    const first = await list();
    assert.equal(first.cursorFound, true);
    assert.ok(first.events.length > 0);
    const lastId = parseWebMeetEvent(first.events.at(-1)).id;
    assert.equal(first.nextCursor, lastId);

    const idle = await list(first.nextCursor);
    assert.deepEqual(idle, { events: [], nextCursor: first.nextCursor, cursorFound: true });

    await dispatch('webmeet_chat_edit', { roomId: f.room.id, messageId: sent.id, message: 'poll me again' }, f.context, f.users.ann);
    const next = await list(first.nextCursor);
    assert.deepEqual(next.events.map((event) => parseWebMeetEvent(event).type), ['chat.message.updated']);
    assert.equal(parseWebMeetEvent(next.events[0]).payload.change, 'edit');
    assert.equal(next.nextCursor, parseWebMeetEvent(next.events[0]).id);
    assert.equal((await list(next.nextCursor)).events.length, 0);

    assert.deepEqual(await list('evt_unknown'), { events: [], nextCursor: '', cursorFound: false });

    const scoped = await directUserAuth({
        id: 'scoped-1', roles: ['user'], capabilities: ['explorer.access'],
        scope: ['webmeet:room:room_00000000-0000-4000-8000-0000000000ff']
    });
    await assert.rejects(() => list(undefined, scoped), /Meeting not found/);
    await assert.rejects(
        () => dispatch('webmeet_room_events_list', { roomId: 'room_00000000-0000-4000-8000-000000000001' }, f.context, f.users.bob),
        /Meeting not found/
    );

    // Access is decided from the record: a payload that cannot be decrypted
    // does not stop the feed, which proves no payload decrypt happens.
    const file = path.join(f.context.meetingsDir, `${f.room.id}.json`);
    const record = JSON.parse(await fs.readFile(file, 'utf8'));
    record.payload = { ...record.payload, ciphertext: 'AAAA' };
    await fs.writeFile(file, JSON.stringify(record));
    assert.equal((await list(next.nextCursor)).cursorFound, true);
    await assert.rejects(() => dispatch('webmeet_chat_list', { roomId: f.room.id }, f.context, f.users.bob), 'a payload read must fail on this record');
});

test('a guest attachment is owned by the verified guest session and projected without owner', async (t) => {
    const f = await fixture(t);
    const { room, join } = await guestRoom(f, 'Guest attachment');
    const guest = await join('g1', 'p-1', 'Gail');
    const board = (await getRoomBlackboard(f.context, { roomId: room.id, participantId: 'owner-1', authInfo: f.users.admin })).workspace.activeBoardId;
    const published = await publishRoomAttachment(f.context, {
        roomId: room.id, boardId: board, participantId: 'p-1', blobRef: BLOB,
        authInfo: { ...guest, principalId: 'user:guest:g1' }
    });
    assert.equal(Object.hasOwn(published.message, 'owner'), false);
    assert.equal(published.message.viewerIsOwner, true);
    assert.equal(published.message.authorName, 'Gail');
    assert.deepEqual((await rawChat(f, room.id)).find((entry) => entry.id === published.message.id).owner, { kind: 'guest-session', id: 'user:guest:g1' });
    await assert.rejects(
        () => dispatch('webmeet_chat_edit_guest', { roomId: room.id, participantId: 'p-1', messageId: published.message.id, message: 'x' }, f.context, guest),
        /Attachment messages cannot be edited/
    );
    const removed = await dispatch('webmeet_chat_delete_guest', { roomId: room.id, participantId: 'p-1', messageId: published.message.id }, f.context, guest);
    assert.ok(removed.message.deletedAt);
});

test('mcp-config declares the new tools with no author or owner arguments', async () => {
    const config = JSON.parse(await fs.readFile(path.resolve(import.meta.dirname, '../../mcp-config.json'), 'utf8'));
    const expected = {
        webmeet_chat_edit: ['roomId', 'messageId', 'message'],
        webmeet_chat_delete: ['roomId', 'messageId'],
        webmeet_chat_react: ['roomId', 'messageId', 'emoji', 'action'],
        webmeet_chat_list_guest: ['roomId', 'participantId'],
        webmeet_chat_edit_guest: ['roomId', 'participantId', 'messageId', 'message'],
        webmeet_chat_delete_guest: ['roomId', 'participantId', 'messageId'],
        webmeet_chat_react_guest: ['roomId', 'participantId', 'messageId', 'emoji', 'action']
    };
    for (const [name, fields] of Object.entries(expected)) {
        const tool = config.tools.find((entry) => entry.name === name);
        assert.ok(tool, `${name} must be declared`);
        assert.deepEqual(Object.keys(tool.inputSchema).sort(), [...fields].sort(), name);
        assert.equal(tool.worker, undefined, `${name} stays a spawn-only tool`);
        assert.equal(tool.env.TOOL_NAME, name);
        for (const forbidden of ['authorId', 'authorName', 'owner', 'ownerId', 'userId', 'deletedBy', 'editedAt']) {
            assert.equal(tool.inputSchema[forbidden], undefined, `${name} must not accept ${forbidden}`);
        }
        for (const field of fields) assert.equal(tool.inputSchema[field].optional, false, `${name}.${field}`);
    }
    for (const name of ['webmeet_chat_send', 'webmeet_chat_send_guest']) {
        const tool = config.tools.find((entry) => entry.name === name);
        assert.deepEqual(tool.inputSchema.replyToId, { type: 'string', optional: true });
        assert.equal(tool.inputSchema.owner, undefined);
        assert.equal(tool.inputSchema.authorId, undefined);
    }
});

test('webmeet_event_command returns the audit message through the projector', async (t) => {
    const f = await fixture(t);
    await joinMeeting(f.context, { meetingId: f.room.id, participantId: 'p-ann', displayName: 'Ann', authInfo: f.users.ann });
    const board = (await getRoomBlackboard(f.context, { roomId: f.room.id, participantId: 'owner-1', authInfo: f.users.admin })).workspace.activeBoardId;
    const result = await dispatch('webmeet_event_command', {
        roomId: f.room.id, boardId: board, participantId: 'p-ann', event: { action: 'clear', target: { type: 'blackboard' }, payload: {} }, source: 'ui', commandId: 'cmd-e2e'
    }, f.context, f.users.ann);
    const audit = result.auditMessage;
    assert.equal(audit.kind, 'event');
    assert.equal(audit.metadata.commandId, 'cmd-e2e');
    assert.equal(audit.metadata.status, 'success');
    assert.equal(Object.hasOwn(audit, 'owner'), false);
    assert.equal(audit.viewerIsOwner, false);
    assert.equal(audit.viewerCanDelete, false);
    assert.deepEqual(audit.reactions, []);
    assert.ok(audit.updatedAt);
    assert.equal((await rawChat(f)).some((entry) => Object.hasOwn(entry, 'owner')), false);
    const repeated = await dispatch('webmeet_event_command', {
        roomId: f.room.id, boardId: board, participantId: 'p-ann', event: { action: 'clear', target: { type: 'blackboard' }, payload: {} }, source: 'ui', commandId: 'cmd-e2e'
    }, f.context, f.users.ann);
    assert.equal(repeated.deduplicated, true);
    assert.equal(Object.hasOwn(repeated.auditMessage, 'owner'), false);
});
