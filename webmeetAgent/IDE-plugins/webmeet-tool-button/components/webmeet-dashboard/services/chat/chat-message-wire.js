// Peer (LiveKit) shape of a chat message. The sender republishes only an
// allow-listed set of projected fields, and the receiver rebuilds the viewer
// flags locally, so a peer can never claim ownership or delete rights.

const PEER_TEXT_FIELDS = ['id', 'meetingId', 'authorId', 'authorName', 'message', 'kind', 'createdAt', 'updatedAt', 'editedAt'];

function cloneJson(value) {
    try {
        return JSON.parse(JSON.stringify(value));
    } catch (_) {
        return undefined;
    }
}

function toPeerReactions(reactions) {
    if (!Array.isArray(reactions)) return [];
    const result = [];
    for (const reaction of reactions) {
        const emoji = typeof reaction?.emoji === 'string' ? reaction.emoji : '';
        if (!emoji) continue;
        const names = Array.isArray(reaction.names)
            ? reaction.names.filter((name) => typeof name === 'string')
            : [];
        const count = Number.isFinite(reaction.count) ? Math.max(0, Math.floor(reaction.count)) : names.length;
        result.push({ emoji, count, names });
    }
    return result;
}

function toPeerFields(message) {
    const peer = {};
    for (const field of PEER_TEXT_FIELDS) {
        if (typeof message[field] === 'string') peer[field] = message[field];
    }
    const replyToId = typeof message.replyTo?.id === 'string' ? message.replyTo.id : '';
    if (replyToId) peer.replyTo = { id: replyToId };
    if (message.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata)) {
        const metadata = cloneJson(message.metadata);
        if (metadata) peer.metadata = metadata;
    }
    peer.reactions = toPeerReactions(message.reactions);
    return peer;
}

// Fields the sender publishes: no viewerIsOwner, viewerCanDelete or viewerReacted.
export function toPeerChatMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
    return toPeerFields(message);
}

// Receiver side: rebuilds the viewer flags. Peers never own the message; only an
// admin who can manage rooms (canDelete) gets the delete flag.
export function fromPeerChatMessage(message, { canDelete = false } = {}) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
    const stored = toPeerFields(message);
    stored.reactions = stored.reactions.map((reaction) => ({ ...reaction, viewerReacted: false }));
    stored.viewerIsOwner = false;
    // The server refuses to delete audit (`event`) entries, so only user messages get the flag.
    stored.viewerCanDelete = canDelete === true && String(stored.kind || 'user') === 'user';
    return stored;
}
