// Keeps the chat feed in step with the server.
//
// Reloads are coalesced: at most one chat read is in flight plus one trailing
// read, however many hints arrive. Viewers outside the call (signed-in only)
// also poll the room events every 5 s; guests never poll and read chat through
// the read-only guest list tool.

import { parseWebMeetEvent } from '../services/webmeet-events.js';
import { queuedEntriesForRoom } from '../services/chat/chat-send-queue.js';

export const CHAT_POLL_INTERVAL_MS = 5000;
export const CHAT_POLL_BACKOFF_MS = 30000;

const CHAT_EVENT_PREFIX = 'chat.message.';

// A full reload replaces the feed with the server list. Entries the composer created
// locally (`localState` 'pending' or 'failed') that the server does not know yet stay. Entries of
// the send queue for this room come back too, so a failed message that a switch to another room
// dropped from the feed is shown again when its room is applied. `queued` defaults to the live
// queues; tests pass their own.
export function keepLocalChatEntries(serverMessages, currentChat, roomId = '', queued = queuedEntriesForRoom(roomId)) {
    const server = Array.isArray(serverMessages) ? serverMessages : [];
    const current = Array.isArray(currentChat) ? currentChat : [];
    const known = new Set(server.map((entry) => String(entry?.id || '').trim()).filter(Boolean));
    const room = String(roomId || '').trim();
    const local = current.filter((entry) => {
        if (entry?.localState !== 'pending' && entry?.localState !== 'failed') return false;
        const id = String(entry?.id || '').trim();
        if (id && known.has(id)) return false;
        const entryRoom = String(entry?.meetingId || '').trim();
        return !room || !entryRoom || entryRoom === room;
    });
    const queuedList = Array.isArray(queued) ? queued : [];
    const queuedById = new Map(queuedList.map((entry) => [String(entry?.id || '').trim(), entry]));
    // The queue's record is the source of truth for the text and state of its own entries.
    const keptLocal = local.map((entry) => queuedById.get(String(entry?.id || '').trim()) || entry);
    const shown = new Set(keptLocal.map((entry) => String(entry?.id || '').trim()));
    const restored = queuedList.filter((entry) => {
        const id = String(entry?.id || '').trim();
        return id && !shown.has(id) && !known.has(id);
    });
    const all = [...keptLocal, ...restored];
    return all.length ? [...server, ...all] : server;
}

function eventTypeOf(encodedEvent) {
    const raw = String(encodedEvent || '');
    const first = raw.indexOf(':');
    const second = first >= 0 ? raw.indexOf(':', first + 1) : -1;
    return first > 0 && second > first ? raw.slice(first + 1, second) : '';
}

function lastEventId(events) {
    if (!events.length) return '';
    try {
        return parseWebMeetEvent(events[events.length - 1]).id;
    } catch (_) {
        return '';
    }
}

export class ChatSyncController {
    constructor(options = {}) {
        this.runTool = options.runTool;
        this.getContext = typeof options.getContext === 'function' ? options.getContext : (() => ({}));
        this.applyMessages = typeof options.applyMessages === 'function' ? options.applyMessages : (() => {});
        this.onError = typeof options.onError === 'function' ? options.onError : (() => {});
        this.documentTarget = options.documentTarget === undefined ? globalThis.document : options.documentTarget;
        this.setTimer = options.setTimer || ((fn, ms) => globalThis.setTimeout(fn, ms));
        this.clearTimer = options.clearTimer || ((id) => globalThis.clearTimeout(id));
        this.now = options.now || (() => Date.now());
        this.intervalMs = options.intervalMs || CHAT_POLL_INTERVAL_MS;
        this.backoffMs = options.backoffMs || CHAT_POLL_BACKOFF_MS;

        this.disposed = false;
        this.started = false;
        this.reloadInFlight = false;
        this.reloadTrailing = false;
        this.mutationSeq = 0;
        this.pollTimer = null;
        this.pollInFlight = false;
        this.pollRoomId = '';
        this.pollCursor = '';
        this.pollBaselined = false;
        this.skipFirstPollReload = false;
        this.gateOpen = false;
        this.backoffUntil = 0;
        this.handleVisibilityChange = () => this.sync();
    }

    // Marks a locally applied (trusted) message so an older in-flight read
    // cannot overwrite it.
    noteLocalMutation() {
        this.mutationSeq += 1;
    }

    scheduleReload(reason = '') {
        if (this.disposed) return;
        if (this.reloadInFlight) {
            this.reloadTrailing = true;
            return;
        }
        void this.runReload(reason);
    }

    async runReload() {
        this.reloadInFlight = true;
        this.reloadTrailing = false;
        try {
            const context = this.getContext() || {};
            const roomId = String(context.roomId || '').trim();
            if (!roomId) return;
            const request = this.buildReloadRequest(context, roomId);
            if (!request) return;
            const mutationSeq = this.mutationSeq;
            const result = await this.runTool(request.tool, request.args);
            if (this.disposed) return;
            if (String(this.getContext()?.roomId || '').trim() !== roomId) return;
            if (mutationSeq !== this.mutationSeq) {
                // A trusted local update landed while reading; read again instead of applying stale data.
                this.reloadTrailing = true;
                return;
            }
            if (Array.isArray(result?.messages)) this.applyMessages(roomId, result.messages);
        } catch (error) {
            this.onError(error);
        } finally {
            this.reloadInFlight = false;
            if (this.reloadTrailing && !this.disposed) {
                this.reloadTrailing = false;
                void this.runReload();
            }
        }
    }

    buildReloadRequest(context, roomId) {
        if (context.guest === true) {
            const participantId = String(context.participantId || '').trim();
            if (!participantId) return null;
            return { tool: 'webmeet_chat_list_guest', args: { roomId, participantId } };
        }
        return { tool: 'webmeet_chat_list', args: { roomId } };
    }

    isDocumentVisible() {
        const target = this.documentTarget;
        if (!target) return true;
        if (typeof target.visibilityState === 'string') return target.visibilityState !== 'hidden';
        return target.hidden !== true;
    }

    canPoll(context = this.getContext() || {}) {
        return !this.disposed
            && context.guest !== true
            && Boolean(String(context.roomId || '').trim())
            && context.connected !== true
            && context.chatVisible !== false
            && this.isDocumentVisible();
    }

    start() {
        if (this.disposed || this.started) return;
        this.started = true;
        this.documentTarget?.addEventListener?.('visibilitychange', this.handleVisibilityChange);
        this.sync();
    }

    stop() {
        this.started = false;
        this.documentTarget?.removeEventListener?.('visibilitychange', this.handleVisibilityChange);
        this.cancelTimer();
    }

    dispose() {
        this.disposed = true;
        this.stop();
    }

    cancelTimer() {
        if (this.pollTimer === null) return;
        this.clearTimer(this.pollTimer);
        this.pollTimer = null;
    }

    // Re-evaluates the polling gates now (room select, join/leave, visibility).
    sync() {
        if (this.disposed || !this.started) return;
        if (!this.isDocumentVisible()) {
            this.gateOpen = false;
            this.cancelTimer();
            return;
        }
        const open = this.canPoll();
        const opened = open && !this.gateOpen;
        this.gateOpen = open;
        if (this.pollInFlight) return;
        const wait = Math.max(0, this.backoffUntil - this.now());
        // A gate that just opened (room selected, call left) polls now, not at the next tick.
        if (opened) this.armTimer(wait);
        else if (this.pollTimer === null) this.armTimer(wait);
    }

    armTimer(delayMs) {
        this.cancelTimer();
        this.pollTimer = this.setTimer(() => {
            this.pollTimer = null;
            void this.tick();
        }, delayMs);
    }

    async tick() {
        if (this.disposed || !this.started || this.pollInFlight) return;
        if (!this.isDocumentVisible()) return;
        const context = this.getContext() || {};
        if (!this.canPoll(context)) {
            // Local gate check only; no tool call is made while a gate is closed.
            this.armTimer(this.intervalMs);
            return;
        }
        const roomId = String(context.roomId).trim();
        if (roomId !== this.pollRoomId) {
            this.pollRoomId = roomId;
            this.pollCursor = '';
            this.pollBaselined = false;
            this.skipFirstPollReload = false;
        }
        this.gateOpen = true;
        this.pollInFlight = true;
        let delay = this.intervalMs;
        try {
            const args = { roomId };
            if (this.pollCursor) args.afterId = this.pollCursor;
            const result = await this.runTool('webmeet_room_events_list', args);
            if (this.disposed || !this.started || this.pollRoomId !== roomId) return;
            if (!Array.isArray(result?.events)) throw new Error('Invalid room events response.');
            const events = result.events;
            if (this.pollCursor && result.cursorFound === false) {
                // The server no longer knows our cursor: start over with the full feed
                // on the next poll and reload chat now, since changes may have been missed.
                this.pollCursor = '';
                this.pollBaselined = false;
                this.skipFirstPollReload = true;
                this.backoffUntil = 0;
                this.scheduleReload('poll-reset');
                return;
            }
            const nextCursor = typeof result.nextCursor === 'string' && result.nextCursor
                ? result.nextCursor
                : (lastEventId(events) || this.pollCursor);
            const sawChat = events.some((event) => eventTypeOf(event).startsWith(CHAT_EVENT_PREFIX));
            const reset = result.cursorReset === true;
            // The first poll of a room adopts the cursor and reloads chat once: a message
            // sent between the chat load and this poll would otherwise never show.
            if (this.pollBaselined && (sawChat || reset)) this.scheduleReload('poll');
            else if (reset) this.scheduleReload('poll-reset');
            else if (!this.pollBaselined && !this.skipFirstPollReload) this.scheduleReload('poll-first');
            this.skipFirstPollReload = false;
            this.pollBaselined = true;
            this.pollCursor = nextCursor;
            this.backoffUntil = 0;
        } catch (error) {
            delay = this.backoffMs;
            this.backoffUntil = this.now() + this.backoffMs;
            this.onError(error);
        } finally {
            this.pollInFlight = false;
            if (!this.disposed && this.started && this.isDocumentVisible()) this.armTimer(delay);
        }
    }
}
