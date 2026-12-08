// Local entries for chat sends that have not been confirmed by the server. An entry lives in
// `state.chat` with `localState: 'pending' | 'failed'`; this queue's own records (text, room,
// reply target) are the source of truth, because a chat reload can replace `state.chat`.

export const LOCAL_ID_PREFIX = 'local-';

function newLocalId() {
    const random = globalThis.crypto?.randomUUID?.()
        || `${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`;
    return `${LOCAL_ID_PREFIX}${random}`;
}

export function isLocalEntry(entry) {
    return Boolean(entry?.localState);
}

// Live queues. A chat reload replaces `state.chat` from the server list, so the reload path
// asks every queue for the entries of the room it is applying (`queuedEntriesForRoom`).
const liveQueues = new Set();

export function queuedEntriesForRoom(roomId) {
    const room = String(roomId || '').trim();
    if (!room) return [];
    return [...liveQueues].flatMap((queue) => queue.entriesForRoom(room));
}

export class ChatSendQueue {
    constructor({ getState = () => ({}), render = () => {}, now = () => new Date() } = {}) {
        this.getState = getState;
        this.render = render;
        this.now = now;
        this.records = new Map();
        liveQueues.add(this);
    }

    /** Stops answering reloads. Records that were never shown are the caller's to park first. */
    dispose() {
        liveQueues.delete(this);
        this.records.clear();
    }

    chat() {
        const state = this.getState();
        if (!Array.isArray(state.chat)) state.chat = [];
        return state.chat;
    }

    indexOf(localId) {
        return this.chat().findIndex((entry) => entry?.id === localId);
    }

    /** Adds a pending entry for a text message and returns its local id. */
    add({ roomId, text, replyToId = '', authorId = '', authorName = '' }) {
        const id = newLocalId();
        const record = {
            id,
            roomId: String(roomId || ''),
            text: String(text ?? ''),
            replyToId: String(replyToId || ''),
            authorId,
            authorName,
            localState: 'pending',
            createdAt: this.now().toISOString()
        };
        this.records.set(id, record);
        this.insert(record, 'pending');
        this.render();
        return id;
    }

    buildEntry(record) {
        return {
            id: record.id,
            localState: record.localState,
            kind: 'user',
            meetingId: record.roomId,
            authorId: record.authorId || '',
            authorName: record.authorName || '',
            message: record.text,
            createdAt: record.createdAt,
            viewerIsOwner: true,
            viewerCanDelete: false,
            reactions: [],
            ...(record.replyToId ? { replyTo: { id: record.replyToId } } : {})
        };
    }

    /** The entries of one room, whatever room is shown now; used when that room's chat is applied. */
    entriesForRoom(roomId) {
        return [...this.records.values()]
            .filter((record) => record.roomId === String(roomId || ''))
            .map((record) => this.buildEntry(record));
    }

    insert(record, localState) {
        record.localState = localState;
        const entry = this.buildEntry(record);
        const chat = this.chat();
        const index = this.indexOf(record.id);
        if (index >= 0) chat[index] = { ...chat[index], ...entry };
        else chat.push(entry);
    }

    record(localId) {
        return this.records.get(localId) || null;
    }

    stateOf(localId) {
        const index = this.indexOf(localId);
        return index >= 0 ? this.chat()[index].localState || '' : '';
    }

    /**
     * Marks the record failed and keeps its text. `visible` is false when the send belongs to
     * a room that is not shown: the entry then appears when that room's chat is applied.
     */
    markFailed(localId, visible = true) {
        const record = this.record(localId);
        if (!record) return false;
        record.localState = 'failed';
        if (visible) {
            this.insert(record, 'failed');
            this.render();
        }
        return true;
    }

    markPending(localId) {
        const record = this.record(localId);
        if (!record) return false;
        this.insert(record, 'pending');
        this.render();
        return true;
    }

    /**
     * Swaps the local entry for the server's message in the same place. When the message is
     * already present (a reload delivered it first) only the local entry is removed.
     */
    resolve(localId, message) {
        const chat = this.chat();
        const index = this.indexOf(localId);
        const known = message?.id ? chat.findIndex((entry) => entry?.id === message.id) : -1;
        if (index >= 0 && known < 0 && message) chat[index] = message;
        else if (index >= 0) chat.splice(index, 1);
        this.records.delete(localId);
        return index >= 0;
    }

    /** Removes the local entry and its record. Used for discards and for sends that changed room. */
    drop(localId) {
        const index = this.indexOf(localId);
        if (index >= 0) this.chat().splice(index, 1);
        const had = this.records.delete(localId);
        if (index >= 0 || had) this.render();
        return index >= 0 || had;
    }

    clear() {
        this.records.clear();
    }
}
