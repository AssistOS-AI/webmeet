import { canViewMeetingRecord } from '../store/accessPolicy.mjs';
import {
    decryptRoomPayload,
    loadRoomRecord,
    mutateRoom
} from '../store/roomRecords.mjs';
import {
    assertGuestRoomAccess,
    assertVerifiedGuestParticipantIdentity,
    getVerifiedGuestParticipantOwner
} from './roomParticipants.mjs';
import {
    MAX_DISTINCT_REACTIONS,
    MAX_PINNED_MESSAGES,
    assertChatTextWithinLimit,
    createChatViewer,
    deriveAuthChatAuthor,
    hasAttachments,
    isGuestLikeAuthInfo,
    isOwnedMessage,
    isSameOwner,
    isTombstone,
    projectChatMessage,
    projectChatMessages
} from './roomChatProjector.mjs';
import { sendLiveKitRoomData } from '../runtime/livekitRuntime.mjs';
import {
    WEBMEET_EVENT_TYPES,
    buildWebMeetEvent
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';

// Edit, delete and react on room chat messages. Every action is one
// mutateRoom call: access, ownership and the target message are decided
// against the locked payload, never against caller-supplied author fields.

const MAX_REACTION_UNITS = 16;
const REACTION_ACTIONS = new Set(['add', 'remove']);
const EMOJI_PATTERN = /^\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\u{FE0F}|\u{20E3})*(?:\u{200D}\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\u{FE0F})*)*$/u;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

function nowIso() {
    return new Date().toISOString();
}

// One grapheme cluster that is a pictograph sequence (skin tone, ZWJ, VS16
// included), at most 16 UTF-16 units. Flags and keycaps are not accepted.
export function normalizeReactionEmoji(value) {
    const emoji = String(value ?? '');
    if (!emoji || emoji.length > MAX_REACTION_UNITS
        || [...graphemes.segment(emoji)].length !== 1
        || !EMOJI_PATTERN.test(emoji)) {
        throw new Error('A reaction must be a single emoji.');
    }
    return emoji;
}

function normalizeEditText(value) {
    const text = String(value ?? '').trim();
    if (!text) throw new Error('Missing required argument "message".');
    assertChatTextWithinLimit(text);
    return text;
}

// Authorizes the caller against the locked record and payload and returns the
// viewer. A guest must be a joined, owner-bound participant of an open guest
// room; a signed-in caller needs the same view access as sending.
function authorizeActor(context, record, payload, { meetingId, authInfo, participantId, guest }) {
    if (guest) {
        assertGuestRoomAccess(record);
        const participant = assertVerifiedGuestParticipantIdentity(context, meetingId, payload, participantId);
        return createChatViewer({
            payload,
            guestOwner: getVerifiedGuestParticipantOwner(context, meetingId),
            name: participant.displayName || 'Guest'
        });
    }
    if (!canViewMeetingRecord(record, authInfo)) {
        throw new Error('Meeting not found.');
    }
    if (isGuestLikeAuthInfo(authInfo) || !deriveAuthChatAuthor(authInfo)) {
        throw new Error('Access denied: a signed-in participant is required.');
    }
    return createChatViewer({ authInfo, payload });
}

// Best-effort, sender-less hint after the room is saved. The event is built
// inside the try so a failure of any kind never fails the saved action.
async function broadcastChatChange(context, record, meetingId, chatMessageId, change) {
    try {
        const roomName = String(record?.roomName || '').trim();
        if (!roomName) return false;
        await sendLiveKitRoomData(context, roomName, buildWebMeetEvent(
            meetingId,
            WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CHANGED,
            { meetingId, chatMessageId, change }
        ));
        return true;
    } catch {
        return false;
    }
}

async function runChatAction(context, {
    meetingId,
    messageId,
    authInfo = null,
    participantId = '',
    guest = false,
    change,
    apply
}, deps = {}) {
    const targetMessageId = String(messageId || '').trim();
    if (!targetMessageId) throw new Error('Missing required argument "messageId".');
    if (guest && typeof deps.cleanupRoomPresence === 'function') {
        await deps.cleanupRoomPresence(context, meetingId);
    }
    let outcome = null;
    const { record } = await mutateRoom(context, meetingId, (lockedRecord, payload, stageEvent) => {
        const viewer = authorizeActor(context, lockedRecord, payload, { meetingId, authInfo, participantId, guest });
        const messages = Array.isArray(payload.chatMessages) ? payload.chatMessages : [];
        const index = messages.findIndex((entry) => entry.id === targetMessageId);
        if (index < 0) throw new Error('Chat message was not found.');
        const entry = messages[index];
        const result = apply({ entry, viewer, messages });
        if (result.changed) {
            messages[index] = result.next;
            stageEvent('meeting', WEBMEET_EVENT_TYPES.CHAT_MESSAGE_UPDATED, {
                meetingId,
                chatMessageId: targetMessageId,
                change
            });
        }
        outcome = { viewer, ...result };
    });
    if (outcome.changed) {
        await broadcastChatChange(context, record, meetingId, targetMessageId, change);
    }
    return { message: projectChatMessage(outcome.next, outcome.viewer, meetingId) };
}

function assertLiveUserMessage(entry, verb) {
    if (isTombstone(entry)) throw new Error('Chat message was deleted.');
    if (entry.kind !== 'user') throw new Error(`Audit messages cannot be ${verb}.`);
}

function applyEdit(text) {
    return ({ entry, viewer }) => {
        assertLiveUserMessage(entry, 'edited');
        if (hasAttachments(entry)) throw new Error('Attachment messages cannot be edited.');
        if (!isOwnedMessage(entry, viewer)) {
            throw new Error('Access denied: only the author can edit this message.');
        }
        return { changed: true, next: { ...entry, message: text, editedAt: nowIso() } };
    };
}

function applyDelete() {
    return ({ entry, viewer }) => {
        if (isTombstone(entry)) return { changed: false, next: entry };
        assertLiveUserMessage(entry, 'deleted');
        const owned = isOwnedMessage(entry, viewer);
        if (!owned && !viewer.isAdmin) {
            throw new Error('Access denied: only the author or an administrator can delete this message.');
        }
        return {
            changed: true,
            next: {
                id: entry.id,
                kind: entry.kind,
                createdAt: entry.createdAt,
                deletedAt: nowIso(),
                deletedBy: owned ? 'author' : 'admin'
            }
        };
    };
}

function applyReaction(emoji, action) {
    return ({ entry, viewer }) => {
        assertLiveUserMessage(entry, 'reacted to');
        if (!viewer.owner) throw new Error('Access denied: a verified participant is required.');
        const reactions = (Array.isArray(entry.reactions) ? entry.reactions : [])
            .map((reaction) => ({ ...reaction, owners: [...(reaction.owners || [])] }));
        const existing = reactions.find((reaction) => reaction.emoji === emoji) || null;
        const reacted = Boolean(existing) && existing.owners.some((owner) => isSameOwner(owner, viewer.owner));
        if (action === 'add') {
            if (reacted) return { changed: false, next: entry };
            if (!existing && reactions.length >= MAX_DISTINCT_REACTIONS) {
                throw new Error(`A message can carry at most ${MAX_DISTINCT_REACTIONS} distinct reactions.`);
            }
            const owner = { kind: viewer.owner.kind, id: viewer.owner.id, name: viewer.displayName };
            if (existing) existing.owners.push(owner);
            else reactions.push({ emoji, owners: [owner] });
        } else {
            if (!reacted) return { changed: false, next: entry };
            existing.owners = existing.owners.filter((owner) => !isSameOwner(owner, viewer.owner));
        }
        return { changed: true, next: { ...entry, reactions: reactions.filter((reaction) => reaction.owners.length > 0) } };
    };
}

function applyPin(pinned) {
    return ({ entry, viewer, messages }) => {
        if (!viewer.isAdmin) throw new Error('Access denied: only an administrator can pin messages.');
        assertLiveUserMessage(entry, 'pinned');
        if (!pinned) {
            if (!entry.pinnedAt) return { changed: false, next: entry };
            const { pinnedAt, pinnedBy, ...rest } = entry;
            return { changed: true, next: rest };
        }
        if (entry.pinnedAt) return { changed: false, next: entry };
        const pinnedCount = messages.filter((message) => message?.pinnedAt && !isTombstone(message)).length;
        if (pinnedCount >= MAX_PINNED_MESSAGES) {
            throw new Error(`A room can have at most ${MAX_PINNED_MESSAGES} pinned messages.`);
        }
        return {
            changed: true,
            next: {
                ...entry,
                pinnedAt: nowIso(),
                pinnedBy: { kind: viewer.owner.kind, id: viewer.owner.id }
            }
        };
    };
}

function parseReaction(emojiValue, actionValue) {
    const action = String(actionValue || '').trim();
    if (!REACTION_ACTIONS.has(action)) throw new Error('Reaction action must be "add" or "remove".');
    return applyReaction(normalizeReactionEmoji(emojiValue), action);
}

export async function editRoomChat(context, { meetingId, messageId, message, authInfo = null }, deps = {}) {
    return runChatAction(context, { meetingId, messageId, authInfo, change: 'edit', apply: applyEdit(normalizeEditText(message)) }, deps);
}

export async function deleteRoomChat(context, { meetingId, messageId, authInfo = null }, deps = {}) {
    return runChatAction(context, { meetingId, messageId, authInfo, change: 'delete', apply: applyDelete() }, deps);
}

export async function reactRoomChat(context, { meetingId, messageId, emoji, action, authInfo = null }, deps = {}) {
    return runChatAction(context, { meetingId, messageId, authInfo, change: 'react', apply: parseReaction(emoji, action) }, deps);
}

export async function pinRoomChat(context, { meetingId, messageId, pinned, authInfo = null }, deps = {}) {
    if (typeof pinned !== 'boolean') throw new Error('Argument "pinned" must be a boolean.');
    return runChatAction(context, { meetingId, messageId, authInfo, change: 'pin', apply: applyPin(pinned) }, deps);
}

export async function editGuestRoomChat(context, { meetingId, participantId, messageId, message }, deps = {}) {
    return runChatAction(context, {
        meetingId, messageId, participantId, guest: true, change: 'edit', apply: applyEdit(normalizeEditText(message))
    }, deps);
}

export async function deleteGuestRoomChat(context, { meetingId, participantId, messageId }, deps = {}) {
    return runChatAction(context, {
        meetingId, messageId, participantId, guest: true, change: 'delete', apply: applyDelete()
    }, deps);
}

export async function reactGuestRoomChat(context, { meetingId, participantId, messageId, emoji, action }, deps = {}) {
    return runChatAction(context, {
        meetingId, messageId, participantId, guest: true, change: 'react', apply: parseReaction(emoji, action)
    }, deps);
}

// Read-only guest list: it decrypts and verifies the guest, and never writes
// the room, unlike the guest room projection that reconciles LiveKit.
export async function listGuestRoomChat(context, { meetingId, participantId }) {
    const record = await loadRoomRecord(context, meetingId);
    assertGuestRoomAccess(record);
    const payload = decryptRoomPayload(context, record);
    const participant = assertVerifiedGuestParticipantIdentity(context, meetingId, payload, participantId);
    const viewer = createChatViewer({
        payload,
        guestOwner: getVerifiedGuestParticipantOwner(context, meetingId),
        name: participant.displayName || 'Guest'
    });
    return { messages: projectChatMessages(payload.chatMessages, viewer, meetingId) };
}
