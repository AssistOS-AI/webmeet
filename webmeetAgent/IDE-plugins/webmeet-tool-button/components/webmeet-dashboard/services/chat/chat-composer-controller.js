import { ChatDrafts } from './chat-drafts.js';
import { ChatUploadTray } from './chat-upload-tray.js';
import { ChatEmojiPicker } from './chat-emoji-picker.js';
import { fitComposerHeight, insertTextAtCaret } from './chat-composer-text.js';

/**
 * Everything about the composer textarea that is not sending: auto-grow, drafts per room,
 * the emoji picker, the upload tray and the typing notification. `getElements` is read on
 * every call because the dashboard rebuilds its elements when it re-renders.
 */
export class ChatComposerController {
    constructor({
        getElements = () => ({}),
        getRoomId = () => '',
        getMirrors = () => [],
        afterValueChange = () => {},
        notifyTyping = () => {},
        drafts = new ChatDrafts(),
        tray = new ChatUploadTray(),
        createPicker = (options) => new ChatEmojiPicker(options)
    } = {}) {
        this.getElements = getElements;
        this.getRoomId = getRoomId;
        this.getMirrors = getMirrors;
        this.afterValueChange = afterValueChange;
        this.notifyTyping = notifyTyping;
        this.drafts = drafts;
        this.tray = tray;
        this.createPicker = createPicker;
        this.picker = null;
        this.roomId = null;
        this.boundInput = null;
        this.inputHandler = null;
    }

    get input() {
        return this.getElements()?.chatInput || null;
    }

    // ---- element lifecycle -----------------------------------------------

    /** Call after the dashboard handed over new elements. Unsent text is kept as a draft first. */
    bind(elements = {}) {
        this.saveBoundInput();
        this.unbindInput();
        this.closePicker();
        this.picker = null;
        const input = elements?.chatInput || null;
        this.roomId = String(this.getRoomId() || '');
        this.tray.setHost(elements?.chatUploadTray || null);
        if (input && typeof input.addEventListener === 'function') {
            this.inputHandler = () => this.handleInput();
            input.addEventListener('input', this.inputHandler);
            this.boundInput = input;
        }
        if (input && !String(input.value || '')) {
            const draft = this.drafts.load(this.roomId);
            if (draft) input.value = draft;
        }
        this.autoGrow();
        this.afterValueChange();
    }

    saveBoundInput() {
        if (this.boundInput && this.roomId) this.drafts.schedule(this.roomId, this.boundInput.value);
        this.drafts.flush();
    }

    unbindInput() {
        if (this.boundInput && this.inputHandler) this.boundInput.removeEventListener?.('input', this.inputHandler);
        this.boundInput = null;
        this.inputHandler = null;
    }

    destroy() {
        this.saveBoundInput();
        this.unbindInput();
        this.closePicker();
        this.picker = null;
        this.tray.destroy();
    }

    // ---- typing, growth, drafts ---------------------------------------------

    handleInput() {
        const input = this.boundInput;
        if (!input) return;
        this.autoGrow();
        this.drafts.schedule(this.roomId, input.value);
        if (String(input.value || '').trim()) this.notifyTyping();
    }

    autoGrow() {
        const input = this.input;
        if (input) fitComposerHeight(input, this.getMirrors());
    }

    /** Programmatic change of the text: sizes the box and refreshes the mirrors, no typing event. */
    setValue(text) {
        const input = this.input;
        if (!input) return;
        const value = String(text ?? '');
        input.value = value;
        try { input.setSelectionRange?.(value.length, value.length); } catch (_) { /* Best effort. */ }
        this.autoGrow();
        this.afterValueChange();
    }

    /** The composer was sent: empty it, shrink it and forget the draft. */
    clearAfterSend() {
        this.drafts.clear(this.roomId);
        this.setValue('');
    }

    /** The viewer selected another room: park this room's draft, show the other room's. */
    switchRoom(nextRoomId) {
        const next = String(nextRoomId || '');
        if (next === this.roomId) return false;
        if (this.boundInput && this.roomId) this.drafts.schedule(this.roomId, this.boundInput.value);
        this.drafts.flush();
        this.roomId = next;
        this.tray.clear();
        this.closePicker();
        this.setValue(this.drafts.load(next));
        return true;
    }

    // ---- emoji -----------------------------------------------------------

    get isPickerOpen() {
        return this.picker?.isOpen === true;
    }

    closePicker() {
        this.picker?.close();
    }

    insertEmoji(char) {
        const input = this.input;
        if (!input || !char) return false;
        insertTextAtCaret(input, char);
        this.autoGrow();
        this.afterValueChange();
        this.drafts.schedule(this.roomId, input.value);
        this.notifyTyping();
        input.focus?.();
        return true;
    }

    toggleEmojiPicker() {
        if (this.isPickerOpen) {
            this.picker.close();
            return false;
        }
        const elements = this.getElements() || {};
        if (!this.picker) {
            // Every emoji may be typed; only reactions are limited to what the server accepts.
            this.picker = this.createPicker({ host: elements.popoverHost, accepts: () => true });
        }
        return this.picker.open(elements.chatEmojiButton, (char) => { this.insertEmoji(char); });
    }

    // ---- upload tray -----------------------------------------------------

    get hasUploads() {
        return !this.tray.isEmpty;
    }

    /** Escape in an empty composer clears the tray; returns whether it did. */
    clearUploadsIfComposerEmpty() {
        if (this.tray.isEmpty || String(this.input?.value || '') !== '') return false;
        return this.tray.clear();
    }
}
