import {
    getAuthDisplayName,
    isVerifiedAdminAuthInfo
} from '../store/accessPolicy.mjs';

// The one place that decides who owns a chat message and what a viewer is
// allowed to see of it. It is a leaf module: it never imports the participant
// service, so callers that already hold a verified guest owner pass it in.

export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_DISTINCT_REACTIONS = 20;
export const MAX_PINNED_MESSAGES = 50;
export const OWNER_KIND_USER = 'authenticated-user';
export const OWNER_KIND_GUEST = 'guest-session';

// The chat author of a verified caller. The id is the user id (or the agent
// principal), the name is the display-name precedence of getAuthDisplayName.
export function deriveAuthChatAuthor(authInfo = null) {
    if (!authInfo || typeof authInfo !== 'object') {
        return null;
    }
    const user = authInfo.user && typeof authInfo.user === 'object' ? authInfo.user : authInfo;
    const agent = authInfo.agent && typeof authInfo.agent === 'object' ? authInfo.agent : null;
    const authorId = String(user.id || agent?.principalId || authInfo.principalId || user.username || user.email || '').trim();
    if (!authorId) {
        return null;
    }
    return {
        authorId,
        authorName: getAuthDisplayName(authInfo) || 'Participant'
    };
}

// A guest invocation never owns messages as an authenticated user, even when
// its principal id would also pass deriveAuthChatAuthor.
export function isGuestLikeAuthInfo(authInfo = null) {
    if (!authInfo || typeof authInfo !== 'object') return false;
    const user = authInfo.user && typeof authInfo.user === 'object' ? authInfo.user : authInfo;
    const roles = Array.isArray(user.roles)
        ? user.roles.map((role) => String(role || '').trim().toLowerCase())
        : [];
    const ids = [user.id, authInfo.principalId, authInfo.invocation?.subject]
        .map((value) => String(value || '').trim());
    return roles.includes('guest')
        || ids.some((id) => id.startsWith('user:guest:') || id.startsWith('guest:'))
        || String(authInfo.invocation?.actor?.kind || '').trim().toLowerCase() === 'guest'
        || String(authInfo.invocation?.caller?.kind || '').trim().toLowerCase() === 'guest';
}

// The stored owner of a new user message written by an authenticated caller.
export function resolveAuthenticatedChatOwner(authInfo = null) {
    if (isGuestLikeAuthInfo(authInfo)) return null;
    const author = deriveAuthChatAuthor(authInfo);
    return author ? { kind: OWNER_KIND_USER, id: author.authorId } : null;
}

function collectGuestBoundParticipantIds(payload) {
    const bindings = Array.isArray(payload?.participantIdentityOwners?.bindings)
        ? payload.participantIdentityOwners.bindings
        : [];
    return new Set(bindings
        .filter((binding) => binding?.owner?.kind === OWNER_KIND_GUEST)
        .map((binding) => String(binding.participantId || '').trim())
        .filter(Boolean));
}

// A viewer is the verified caller for one request: who they own messages as,
// whether a verified administrator, and the participant ids that carry a
// guest-session binding (never legacy-owned through a user id).
export function createChatViewer({ authInfo = null, payload = null, guestOwner = null, name = '' } = {}) {
    let owner = null;
    let legacyAuthorId = '';
    let isAdmin = false;
    let displayName = String(name || '').trim();
    if (guestOwner) {
        owner = { kind: OWNER_KIND_GUEST, id: String(guestOwner.id || '').trim() };
        displayName = displayName || 'Guest';
    } else if (!isGuestLikeAuthInfo(authInfo)) {
        const author = deriveAuthChatAuthor(authInfo);
        if (author) {
            owner = { kind: OWNER_KIND_USER, id: author.authorId };
            legacyAuthorId = author.authorId;
            displayName = displayName || author.authorName;
        }
        isAdmin = isVerifiedAdminAuthInfo(authInfo);
    }
    return {
        owner: owner && owner.id ? owner : null,
        legacyAuthorId,
        isAdmin,
        displayName: displayName || 'Participant',
        guestBoundParticipantIds: collectGuestBoundParticipantIds(payload)
    };
}

export function isTombstone(message) {
    return Boolean(message && typeof message === 'object' && message.deletedAt);
}

export function hasAttachments(message) {
    const metadata = message?.metadata;
    return (Array.isArray(metadata?.attachments) && metadata.attachments.length > 0)
        || Boolean(metadata?.blackboardWidgetId);
}

export function isSameOwner(left, right) {
    return Boolean(left && right)
        && String(left.kind || '') === String(right.kind || '')
        && String(left.id || '') === String(right.id || '')
        && Boolean(String(left.id || ''));
}

// Stored owner first. A message without one is owned only in the one legacy
// case webmeet_chat_send produced: a plain user text whose author id is the
// caller's own user id and that id was never a guest participant.
export function isOwnedMessage(message, viewer) {
    if (!viewer?.owner || !message || isTombstone(message) || message.kind !== 'user') return false;
    if (message.owner) return isSameOwner(message.owner, viewer.owner);
    const authorId = String(message.authorId || '').trim();
    return !hasAttachments(message)
        && Boolean(viewer.legacyAuthorId)
        && authorId === viewer.legacyAuthorId
        && !viewer.guestBoundParticipantIds.has(authorId);
}

function cloneJson(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function projectReactions(message, viewer) {
    const reactions = Array.isArray(message.reactions) ? message.reactions : [];
    return reactions
        .filter((entry) => entry && entry.emoji && Array.isArray(entry.owners) && entry.owners.length > 0)
        .map((entry) => ({
            emoji: String(entry.emoji),
            count: entry.owners.length,
            viewerReacted: entry.owners.some((owner) => isSameOwner(owner, viewer?.owner)),
            names: entry.owners.map((owner) => String(owner?.name || 'Participant'))
        }));
}

// The one projector. It returns a fresh object and never carries `owner`,
// `pinnedBy`, reaction owner ids or `deletedBy`, whatever the caller hands in.
export function projectChatMessage(message, viewer, meetingId = '') {
    const roomId = String(message?.meetingId || meetingId || '').trim();
    if (isTombstone(message)) {
        return {
            id: message.id,
            meetingId: roomId,
            kind: message.kind || 'user',
            createdAt: message.createdAt,
            deletedAt: message.deletedAt,
            reactions: [],
            viewerIsOwner: false,
            viewerCanDelete: false
        };
    }
    const projected = {
        id: message.id,
        meetingId: roomId,
        authorId: message.authorId,
        authorName: message.authorName,
        message: message.message,
        kind: message.kind || 'user',
        createdAt: message.createdAt
    };
    if (message.metadata && typeof message.metadata === 'object') {
        projected.metadata = cloneJson(message.metadata);
    }
    if (message.updatedAt) projected.updatedAt = message.updatedAt;
    if (message.kind !== 'user') {
        return { ...projected, reactions: [], viewerIsOwner: false, viewerCanDelete: false };
    }
    if (message.editedAt) projected.editedAt = message.editedAt;
    if (message.pinnedAt) projected.pinnedAt = message.pinnedAt;
    if (message.replyTo?.id) projected.replyTo = { id: String(message.replyTo.id) };
    const owned = isOwnedMessage(message, viewer);
    return {
        ...projected,
        reactions: projectReactions(message, viewer),
        viewerIsOwner: owned,
        viewerCanDelete: owned || Boolean(viewer?.isAdmin)
    };
}

export function projectChatMessages(messages, viewer, meetingId = '') {
    return (Array.isArray(messages) ? messages : [])
        .map((message) => projectChatMessage(message, viewer, meetingId));
}

export function countChatCharacters(text) {
    return Array.from(String(text ?? '')).length;
}

export function assertChatTextWithinLimit(text) {
    if (countChatCharacters(text) > MAX_CHAT_MESSAGE_CHARS) {
        throw new Error(`Chat message is too long (maximum ${MAX_CHAT_MESSAGE_CHARS} characters).`);
    }
}

// An optional attachment caption: trimmed, at most MAX_CHAT_MESSAGE_CHARS code
// points. An empty caption means none, so the default text applies.
export function normalizeAttachmentCaption(value) {
    const caption = String(value ?? '').trim();
    if (countChatCharacters(caption) > MAX_CHAT_MESSAGE_CHARS) {
        throw new Error(`Attachment caption is too long (maximum ${MAX_CHAT_MESSAGE_CHARS} characters).`);
    }
    return caption;
}
