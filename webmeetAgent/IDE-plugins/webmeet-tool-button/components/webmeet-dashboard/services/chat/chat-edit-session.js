// Inline edit of one message. The cached message node stays in the feed: the text container
// is hidden and an editor is inserted beside it, so a refresh never replaces the node being
// edited and Cancel needs no rebuild.

// The edit box cannot be resized by hand, so it grows with its text up to this height, then scrolls.
export const EDIT_INPUT_MAX_HEIGHT = 160;

export function fitEditInput(textarea) {
    if (!textarea?.style) return;
    textarea.style.height = 'auto';
    const needed = Number(textarea.scrollHeight);
    if (!Number.isFinite(needed) || needed <= 0) {
        textarea.style.height = '';
        return;
    }
    textarea.style.height = `${Math.min(needed + 2, EDIT_INPUT_MAX_HEIGHT)}px`;
}

export const EDIT_MAX_LENGTH = 4000;

export class ChatEditSession {
    constructor({ onSave, onEnd, onError, document: doc = globalThis.document } = {}) {
        this.onSave = onSave;
        this.onEnd = typeof onEnd === 'function' ? onEnd : () => {};
        this.onError = typeof onError === 'function' ? onError : () => {};
        this.document = doc;
        this.active = null;
    }

    get id() {
        return this.active?.id || '';
    }

    isEditing(id) {
        return Boolean(this.active) && this.active.id === String(id || '');
    }

    start({ id, text, textContainer }) {
        const messageId = String(id || '');
        if (!messageId || !textContainer?.parentNode) return false;
        if (this.isEditing(messageId)) {
            this.active.textarea.focus?.();
            return true;
        }
        if (this.active) this.end();
        const doc = this.document;
        const editor = doc.createElement('div');
        editor.className = 'webmeet-chat-edit';
        const textarea = doc.createElement('textarea');
        textarea.className = 'webmeet-chat-edit-input form-input';
        textarea.value = String(text ?? '');
        textarea.maxLength = EDIT_MAX_LENGTH;
        textarea.rows = 2;
        textarea.setAttribute?.('aria-label', 'Edit message');
        const hint = doc.createElement('div');
        hint.className = 'webmeet-chat-edit-hint';
        hint.textContent = 'Escape to cancel · Enter to save · Shift+Enter for a new line';
        const buttons = doc.createElement('div');
        buttons.className = 'webmeet-chat-edit-buttons';
        const cancel = doc.createElement('button');
        cancel.type = 'button';
        cancel.className = 'webmeet-chat-edit-cancel';
        cancel.textContent = 'Cancel';
        const save = doc.createElement('button');
        save.type = 'button';
        save.className = 'webmeet-chat-edit-save';
        save.textContent = 'Save';
        buttons.append(cancel);
        buttons.append(save);
        editor.append(textarea);
        editor.append(hint);
        editor.append(buttons);
        const session = { id: messageId, original: String(text ?? ''), editor, textarea, textContainer, busy: false, controls: [cancel, save] };
        textarea.addEventListener?.('keydown', (event) => this.handleKeydown(event, session));
        textarea.addEventListener?.('input', () => fitEditInput(textarea));
        cancel.addEventListener?.('click', () => this.cancel());
        save.addEventListener?.('click', () => { void this.save(); });
        textContainer.hidden = true;
        textContainer.parentNode.insertBefore(editor, textContainer.nextSibling || null);
        fitEditInput(textarea);
        this.active = session;
        textarea.focus?.();
        textarea.setSelectionRange?.(textarea.value.length, textarea.value.length);
        return true;
    }

    handleKeydown(event, session) {
        if (this.active !== session) return;
        if (event.key === 'Escape') {
            event.preventDefault?.();
            event.stopPropagation?.();
            if (!session.busy) this.cancel();
            return;
        }
        if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        void this.save();
    }

    async save() {
        const session = this.active;
        if (!session || session.busy) return;
        const text = String(session.textarea.value || '').trim();
        if (!text) {
            this.onError('A message cannot be empty. Press Escape to cancel, or delete the message.');
            return;
        }
        if (text === session.original.trim()) {
            this.cancel();
            return;
        }
        this.setBusy(session, true);
        try {
            await this.onSave(session.id, text);
        } catch (error) {
            if (this.active === session) {
                this.setBusy(session, false);
                session.textarea.focus?.();
            }
            this.onError(`Failed to edit message: ${error?.message || error}`);
            return;
        }
        if (this.active === session) this.end();
        this.onEnd(session.id, 'saved');
    }

    setBusy(session, busy) {
        session.busy = busy;
        session.textarea.disabled = busy;
        for (const control of session.controls) control.disabled = busy;
    }

    cancel() {
        const session = this.active;
        if (!session || session.busy) return;
        this.end();
        this.onEnd(session.id, 'cancelled');
    }

    /** Removes the editor and shows the text again, without notifying `onEnd`. */
    end() {
        const session = this.active;
        if (!session) return;
        this.active = null;
        session.editor.remove();
        session.textContainer.hidden = false;
    }

    /** Called by the renderer: stops the session when the message left the visible feed. */
    reconcile(visibleIds) {
        if (this.active && !visibleIds.has(this.active.id)) this.end();
    }
}
