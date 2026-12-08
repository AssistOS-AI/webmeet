import crypto from 'node:crypto';

import {
    canViewMeetingRecord
} from '../store/accessPolicy.mjs';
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
    assertChatTextWithinLimit,
    createChatViewer,
    isTombstone,
    projectChatMessage,
    projectChatMessages,
    resolveAuthenticatedChatOwner
} from './roomChatProjector.mjs';
import {
    WEBMEET_EVENT_TYPES
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';

function nowIso() {
    return new Date().toISOString();
}

function getDeps(deps = {}) {
    return {
        randomId: typeof deps.randomId === 'function'
            ? deps.randomId
            : ((prefix) => `${prefix}_${crypto.randomUUID()}`),
        cleanupRoomPresence: typeof deps.cleanupRoomPresence === 'function'
            ? deps.cleanupRoomPresence
            : (async () => {})
    };
}

async function appendRoomChatMutation(context, {
    meetingId,
    authorId,
    authorName,
    message,
    kind = 'user',
    metadata = null,
    dedupeCommandId = '',
    replyToId = '',
    authInfo = null,
    owner = null,
    authorizeMutation = null
}, deps = {}) {
    const { randomId, cleanupRoomPresence } = getDeps(deps);
    const effectiveKind = String(kind || 'user').trim() || 'user';
    if (effectiveKind === 'user') assertChatTextWithinLimit(message);
    await cleanupRoomPresence(context, meetingId);
    let chatMessage = null;
    let deduplicated = false;
    let viewer = null;
    await mutateRoom(context, meetingId, (record, payload, stageEvent) => {
        const authorizedAuthor = typeof authorizeMutation === 'function'
            ? authorizeMutation(record, payload)
            : null;
        const effectiveAuthorId = String(authorizedAuthor?.authorId || authorId || '').trim();
        const effectiveAuthorName = String(authorizedAuthor?.authorName || authorName || '').trim();
        viewer = createChatViewer({
            authInfo: authorizedAuthor?.guestOwner ? null : authInfo,
            payload,
            guestOwner: authorizedAuthor?.guestOwner || null,
            name: effectiveAuthorName
        });
        const commandId = String(dedupeCommandId || '').trim();
        if (commandId) {
            const existing = payload.chatMessages.find((entry) => entry.kind === 'event' && entry.metadata?.commandId === commandId);
            if (existing) {
                chatMessage = existing;
                deduplicated = true;
                return;
            }
        }
        const targetId = String(replyToId || '').trim();
        if (targetId) {
            const target = payload.chatMessages.find((entry) => entry.id === targetId);
            if (!target) throw new Error('Reply target was not found.');
            if (isTombstone(target)) throw new Error('Reply target was deleted.');
        }
        chatMessage = {
            id: randomId('chat'),
            meetingId,
            authorId: effectiveAuthorId,
            authorName: effectiveAuthorName,
            message,
            kind: effectiveKind,
            createdAt: nowIso()
        };
        // The owner is stamped here from the verified caller only; no caller
        // argument reaches it. Audit events have no owner.
        const messageOwner = authorizedAuthor?.guestOwner || owner;
        if (effectiveKind === 'user' && messageOwner) {
            chatMessage.owner = { kind: messageOwner.kind, id: messageOwner.id };
        }
        if (targetId && effectiveKind === 'user') chatMessage.replyTo = { id: targetId };
        if (metadata && typeof metadata === 'object') {
            chatMessage.metadata = metadata;
        }
        payload.chatMessages.push(chatMessage);
        stageEvent('meeting', WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CREATED, { meetingId, chatMessageId: chatMessage.id });
    });
    return { message: projectChatMessage(chatMessage, viewer, meetingId), deduplicated };
}

export async function listRoomChat(context, meetingId, authInfo = null, deps = {}) {
    const record = await loadRoomRecord(context, meetingId);
    if (!canViewMeetingRecord(record, authInfo)) {
        throw new Error('Meeting not found.');
    }
    const payload = decryptRoomPayload(context, record);
    return projectChatMessages(payload.chatMessages, createChatViewer({ authInfo, payload }), meetingId);
}

export async function appendRoomChat(context, {
    meetingId,
    authorId,
    authorName,
    message,
    kind = 'user',
    metadata = null,
    dedupeCommandId = '',
    replyToId = '',
    authInfo = null,
    skipAccessCheck = false
}, deps = {}) {
    if (!skipAccessCheck) {
        await deps.getRoomDetails(context, meetingId, authInfo, { includeParticipants: false });
    }
    return appendRoomChatMutation(context, {
        meetingId,
        authorId,
        authorName,
        message,
        kind,
        metadata,
        dedupeCommandId,
        replyToId,
        authInfo,
        owner: resolveAuthenticatedChatOwner(authInfo),
        authorizeMutation: skipAccessCheck
            ? null
            : (record) => {
                if (!canViewMeetingRecord(record, authInfo)) {
                    throw new Error('Meeting not found.');
                }
                return null;
            }
    }, deps);
}

export async function updateRoomChat(context, {
    meetingId,
    messageId,
    message,
    metadata,
    authInfo = null,
    skipAccessCheck = false
}, deps = {}) {
    if (!skipAccessCheck) {
        await deps.getRoomDetails(context, meetingId, authInfo, { includeParticipants: false });
    }
    let chatMessage = null;
    let viewer = null;
    await mutateRoom(context, meetingId, (_record, payload, stageEvent) => {
        const index = payload.chatMessages.findIndex((entry) => entry.id === messageId);
        if (index < 0) throw new Error('Event audit message was not found.');
        if (payload.chatMessages[index].kind !== 'event' || isTombstone(payload.chatMessages[index])) {
            throw new Error('Only event audit messages can be updated.');
        }
        viewer = createChatViewer({ authInfo, payload });
        chatMessage = {
            ...payload.chatMessages[index],
            message: String(message ?? payload.chatMessages[index].message ?? ''),
            metadata: metadata && typeof metadata === 'object'
                ? metadata
                : payload.chatMessages[index].metadata,
            updatedAt: nowIso()
        };
        payload.chatMessages[index] = chatMessage;
        stageEvent('meeting', WEBMEET_EVENT_TYPES.CHAT_MESSAGE_UPDATED, {
            meetingId,
            chatMessageId: chatMessage.id
        });
    });
    return { message: projectChatMessage(chatMessage, viewer, meetingId) };
}

export async function appendGuestRoomChat(context, { meetingId, participantId, message, replyToId = '' }, deps = {}) {
    return appendRoomChatMutation(context, {
        meetingId,
        message,
        replyToId,
        authorizeMutation: (record, payload) => {
            assertGuestRoomAccess(record);
            const participant = assertVerifiedGuestParticipantIdentity(context, meetingId, payload, participantId);
            return {
                authorId: participant.id,
                authorName: participant.displayName || 'Guest',
                guestOwner: getVerifiedGuestParticipantOwner(context, meetingId)
            };
        }
    }, deps);
}
