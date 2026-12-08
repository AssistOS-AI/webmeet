import { buildChatToolCall } from './chat-message-tools.js';

/**
 * Delivers the text messages held by a `ChatSendQueue`: sends, resolves the local entry with
 * the stored message, and turns it into a failed entry (with Retry and Discard) on error.
 * Every dependency is a function read at call time, because the chat component's callbacks
 * can be replaced after construction.
 */
export class ChatTextSender {
    constructor({
        queue,
        getSelectedRoomId = () => '',
        getSession = () => null,
        isGuestSession = () => false,
        sendPublicChat = null,
        runTool = null,
        upsertChatMessage = () => {},
        publishPeerMessage = async () => {},
        afterAuthenticatedSend = () => {},
        setError = () => {}
    } = {}) {
        this.queue = queue;
        this.getSelectedRoomId = getSelectedRoomId;
        this.getSession = getSession;
        this.isGuestSession = isGuestSession;
        this.sendPublicChat = sendPublicChat;
        this.runTool = runTool;
        this.upsertChatMessage = upsertChatMessage;
        this.publishPeerMessage = publishPeerMessage;
        this.afterAuthenticatedSend = afterAuthenticatedSend;
        this.setError = setError;
    }

    isSelectedRoom(roomId) {
        return String(this.getSelectedRoomId() || '') === String(roomId || '');
    }

    async deliver(localId) {
        const record = this.queue.record(localId);
        if (!record || record.inFlight) return false;
        record.inFlight = true;
        let sent = null;
        try {
            sent = await this.request(record);
        } catch (error) {
            record.inFlight = false;
            // Failed in its own room, shown or not: the entry returns when that room is applied.
            this.queue.markFailed(localId, this.isSelectedRoom(record.roomId));
            this.setError(`Failed to send message: ${error.message}`);
            return false;
        }
        record.inFlight = false;
        // A result for a room that is no longer shown must not enter this room's feed.
        if (!this.isSelectedRoom(record.roomId)) {
            // Stored; its room shows the message when it is next loaded.
            this.queue.drop(localId);
            return true;
        }
        this.queue.resolve(localId, sent);
        this.upsertChatMessage(sent);
        const guest = this.isGuestSession();
        // Receivers accept a chat payload only from the LiveKit identity that authored it.
        await this.publishPeerMessage(record.roomId, sent, guest ? '' : (this.getSession()?.participantIdentity || ''));
        if (!guest) this.afterAuthenticatedSend();
        return true;
    }

    async request(record) {
        const guest = this.isGuestSession();
        let result;
        // The shared guest send path does not carry `replyToId`, so a guest reply uses the tool.
        if (guest && !record.replyToId) {
            result = await this.sendPublicChat(record.roomId, record.text);
        } else {
            const { name, args } = buildChatToolCall('send', {
                guest,
                roomId: record.roomId,
                participantId: this.getSession()?.participantIdentity,
                message: record.text,
                replyToId: record.replyToId
            });
            result = await this.runTool(name, args);
        }
        const sent = result?.message && typeof result.message === 'object' ? result.message : null;
        if (!sent) throw new Error('Chat send did not return a message.');
        return sent;
    }

    retry(localId) {
        const record = this.queue.record(String(localId || ''));
        if (!record || record.inFlight) return Promise.resolve(false);
        // Retry is offered in the failed entry's own room only; its text stays queued meanwhile.
        if (!this.isSelectedRoom(record.roomId)) return Promise.resolve(false);
        this.queue.markPending(record.id);
        return this.deliver(record.id);
    }

    discard(localId) {
        const record = this.queue.record(String(localId || ''));
        if (!record || record.inFlight) return false;
        return this.queue.drop(record.id);
    }
}
