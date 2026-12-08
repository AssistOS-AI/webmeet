// Deep links to one message: the room link plus `messageId=<id>`.

export const MESSAGE_ID_PARAM = 'messageId';
const MESSAGE_ID_PATTERN = /^[\w.:-]{1,200}$/;
const ROOM_ID_PATTERN = /^room_[0-9a-fA-F-]{36}$/;

export function isLinkableMessageId(value) {
    return MESSAGE_ID_PATTERN.test(String(value ?? '')) && !String(value).startsWith('local-');
}

/** `roomLink` is what `buildRoomLink(roomId)` returns (the room loader URL). */
export function buildMessageLink(roomLink, messageId) {
    const id = String(messageId ?? '').trim();
    if (!roomLink || !isLinkableMessageId(id)) return '';
    const url = new URL(String(roomLink));
    url.searchParams.set(MESSAGE_ID_PARAM, id);
    return url.toString();
}

function paramsOf(location) {
    const sets = [new URLSearchParams(String(location?.search || ''))];
    const hash = String(location?.hash || '');
    const queryStart = hash.indexOf('?');
    if (queryStart >= 0) sets.push(new URLSearchParams(hash.slice(queryStart + 1)));
    return sets;
}

/** Reads `{ roomId, messageId }` from a location's query string or Explorer hash query. Empty fields when absent. */
export function readMessageLink(location = globalThis.window?.location, globals = globalThis) {
    let roomId = String(globals?.__WEBMEET_INITIAL_ROOM_ID__ || '');
    let messageId = String(globals?.__WEBMEET_INITIAL_MESSAGE_ID__ || '');
    try {
        for (const params of paramsOf(location)) {
            roomId = roomId || String(params.get('roomId') || '').trim();
            messageId = messageId || String(params.get(MESSAGE_ID_PARAM) || '').trim();
        }
    } catch {
        return { roomId: '', messageId: '' };
    }
    return {
        roomId: ROOM_ID_PATTERN.test(roomId) ? roomId : '',
        messageId: isLinkableMessageId(messageId) ? messageId : ''
    };
}

// The dashboard rewrites the address bar when it joins a room, which drops `messageId`, so the
// link is captured once when this module loads, before any room is joined.
let pending = (() => {
    const link = readMessageLink();
    return link.roomId && link.messageId ? link : null;
})();

export function setPendingMessageTarget(roomId, messageId) {
    pending = roomId && isLinkableMessageId(messageId) ? { roomId: String(roomId), messageId: String(messageId) } : null;
}

export function getPendingMessageTarget() {
    return pending;
}

/**
 * Called after every feed render with the selected room and a `find(id)` that returns the rendered
 * node. Highlights the target once it is rendered and then forgets it; it is dropped when another
 * room is selected after the linked room was shown. Returns true when the jump happened.
 */
export function resolvePendingMessageTarget(selectedRoomId, find, jump) {
    if (!pending) return false;
    const room = String(selectedRoomId || '');
    if (!room) return false;
    if (room !== pending.roomId) {
        // Another room may be shown first while the linked one loads; give up only after leaving it.
        if (pending.seen) pending = null;
        return false;
    }
    pending.seen = true;
    const node = find(pending.messageId);
    if (!node) return false;
    pending = null;
    jump(node);
    return true;
}
