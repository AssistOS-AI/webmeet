// In-call typing indicator. Typing is LiveKit-only: it is never stored and never
// travels through the server. The sender throttles; each receiver expires an
// entry 6 s after the last event for that participant.

export const TYPING_SEND_INTERVAL_MS = 3000;
export const TYPING_EXPIRE_MS = 6000;
export const TYPING_FALLBACK_NAME = 'Someone';
export const TYPING_ELEMENT_ID = 'webmeetChatTyping';

export function formatTypingLabel(names = []) {
    const list = names.map((name) => String(name || '').trim() || TYPING_FALLBACK_NAME);
    if (list.length === 0) return '';
    if (list.length === 1) return `${list[0]} is typing…`;
    if (list.length === 2) return `${list[0]} and ${list[1]} are typing…`;
    return 'Several people are typing…';
}

export class ChatTypingController {
    constructor(options = {}) {
        this.publish = typeof options.publish === 'function' ? options.publish : (async () => {});
        this.canSend = typeof options.canSend === 'function' ? options.canSend : (() => false);
        this.getSelfId = typeof options.getSelfId === 'function' ? options.getSelfId : (() => '');
        this.resolveName = typeof options.resolveName === 'function' ? options.resolveName : (() => '');
        this.getMeetingId = typeof options.getMeetingId === 'function' ? options.getMeetingId : (() => '');
        this.documentTarget = options.documentTarget === undefined ? globalThis.document : options.documentTarget;
        this.now = options.now || (() => Date.now());
        this.setTimer = options.setTimer || ((fn, ms) => globalThis.setTimeout(fn, ms));
        this.clearTimer = options.clearTimer || ((id) => globalThis.clearTimeout(id));
        this.sendIntervalMs = options.sendIntervalMs || TYPING_SEND_INTERVAL_MS;
        this.expireMs = options.expireMs || TYPING_EXPIRE_MS;
        this.lastSentAt = null;
        this.entries = new Map();
        this.element = null;
    }

    // Called on every non-empty composer input. Returns true when an event was published.
    notifyLocalInput() {
        if (!this.canSend()) return false;
        const meetingId = String(this.getMeetingId() || '').trim();
        const participantId = String(this.getSelfId() || '').trim();
        if (!meetingId || !participantId) return false;
        const at = this.now();
        if (this.lastSentAt !== null && at - this.lastSentAt < this.sendIntervalMs) return false;
        this.lastSentAt = at;
        Promise.resolve()
            .then(() => this.publish({ meetingId, participantId }))
            .catch(() => {});
        return true;
    }

    // The local user sent the message, left, or the dashboard is closing.
    stopLocal() {
        this.lastSentAt = null;
    }

    receive(participantId, name = '') {
        const id = String(participantId || '').trim();
        if (!id || id === String(this.getSelfId() || '').trim()) return false;
        const previous = this.entries.get(id);
        if (previous) this.clearTimer(previous.timer);
        const resolved = String(this.resolveName(id) || name || '').trim() || TYPING_FALLBACK_NAME;
        const timer = this.setTimer(() => this.remove(id), this.expireMs);
        this.entries.set(id, { name: resolved, timer });
        this.render();
        return true;
    }

    remove(participantId) {
        const id = String(participantId || '').trim();
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.clearTimer(entry.timer);
        this.entries.delete(id);
        this.render();
        return true;
    }

    clear() {
        for (const entry of this.entries.values()) this.clearTimer(entry.timer);
        this.entries.clear();
        this.stopLocal();
        this.render();
    }

    names() {
        return [...this.entries.values()].map((entry) => entry.name);
    }

    label() {
        return formatTypingLabel(this.names());
    }

    dispose() {
        this.clear();
        this.element?.remove?.();
        this.element = null;
    }

    ensureElement() {
        if (this.element?.isConnected) return this.element;
        const doc = this.documentTarget;
        const list = doc?.getElementById?.('webmeetChatList');
        const parent = list?.parentNode;
        if (!doc || !parent) return null;
        const element = doc.createElement('div');
        element.id = TYPING_ELEMENT_ID;
        element.className = 'webmeet-chat-typing';
        element.setAttribute('aria-live', 'polite');
        element.hidden = true;
        parent.insertBefore(element, list.nextSibling);
        this.element = element;
        return element;
    }

    render() {
        const element = this.ensureElement();
        if (!element) return;
        const label = this.label();
        element.textContent = '';
        if (!label) {
            element.hidden = true;
            return;
        }
        const text = this.documentTarget.createElement('span');
        text.className = 'webmeet-chat-typing-text';
        text.textContent = label.replace(/…$/, '');
        const dots = this.documentTarget.createElement('span');
        dots.className = 'webmeet-chat-typing-dots';
        dots.setAttribute('aria-hidden', 'true');
        for (let index = 0; index < 3; index += 1) {
            const dot = this.documentTarget.createElement('span');
            dot.textContent = '.';
            dots.appendChild(dot);
        }
        element.appendChild(text);
        element.appendChild(dots);
        element.hidden = false;
    }
}
