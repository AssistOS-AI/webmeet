// Unsent composer text, kept per room in localStorage and written after a short pause.

export const DRAFT_KEY_PREFIX = 'webmeet.chat.draft.';
export const DRAFT_SAVE_DELAY_MS = 300;

function safeStorage() {
    try { return globalThis.localStorage || null; } catch (_) { return null; }
}

export function draftKey(roomId) {
    const id = String(roomId ?? '').trim();
    return id ? `${DRAFT_KEY_PREFIX}${id}` : '';
}

export class ChatDrafts {
    constructor({
        storage,
        delayMs = DRAFT_SAVE_DELAY_MS,
        setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
        clearTimer = (id) => globalThis.clearTimeout(id)
    } = {}) {
        this.storage = storage === undefined ? safeStorage() : storage;
        this.delayMs = delayMs;
        this.setTimer = setTimer;
        this.clearTimer = clearTimer;
        this.timer = null;
        // The room is captured when the save is scheduled, so a room switch cannot misfile it.
        this.pending = null;
    }

    load(roomId) {
        const key = draftKey(roomId);
        if (!key) return '';
        try {
            return String(this.storage?.getItem?.(key) ?? '');
        } catch (_) {
            return '';
        }
    }

    write(roomId, text) {
        const key = draftKey(roomId);
        if (!key) return;
        try {
            if (String(text ?? '').trim()) this.storage?.setItem?.(key, String(text));
            else this.storage?.removeItem?.(key);
        } catch (_) { /* Storage may be full or blocked; a draft is best effort. */ }
    }

    schedule(roomId, text) {
        if (!draftKey(roomId)) return;
        // A pending save for another room is written now, never dropped.
        if (this.pending && this.pending.roomId !== String(roomId)) this.flush();
        this.pending = { roomId: String(roomId), text: String(text ?? '') };
        if (this.timer !== null) this.clearTimer(this.timer);
        this.timer = this.setTimer(() => {
            this.timer = null;
            this.flush();
        }, this.delayMs);
    }

    flush() {
        if (this.timer !== null) {
            this.clearTimer(this.timer);
            this.timer = null;
        }
        const pending = this.pending;
        this.pending = null;
        if (pending) this.write(pending.roomId, pending.text);
    }

    /** Removes the draft, including a save that has not run yet. */
    clear(roomId) {
        if (this.pending && this.pending.roomId === String(roomId ?? '')) {
            this.pending = null;
            if (this.timer !== null) {
                this.clearTimer(this.timer);
                this.timer = null;
            }
        }
        this.write(roomId, '');
    }

    destroy() {
        this.flush();
    }
}
