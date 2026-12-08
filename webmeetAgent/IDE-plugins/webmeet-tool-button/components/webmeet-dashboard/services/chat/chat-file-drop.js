export function getTransferredFiles(transfer = null) {
    const itemFiles = Array.from(transfer?.items || [])
        .filter((item) => item?.kind === 'file')
        .map((item) => item.getAsFile?.())
        .filter(Boolean);
    return itemFiles.length ? itemFiles : Array.from(transfer?.files || []).filter(Boolean);
}

export function hasTransferredFiles(transfer = null) {
    if (Array.from(transfer?.items || []).some((item) => item?.kind === 'file')) return true;
    if (Array.from(transfer?.files || []).length) return true;
    return Array.from(transfer?.types || []).includes('Files');
}

export const NOT_JOINED_MESSAGE = 'Join the room to share files';
export const GUEST_MESSAGE = "Guests can't share files";
// Browsers fire dragover every 50-350 ms (up to ~550 ms) while a drag is over a target.
const DRAG_SILENCE_MS = 500;

/**
 * Drop controller for the whole WebMeet panel. Listens on the dashboard root:
 * bubble phase for the upload (the Blackboard board and filmstrip stop
 * propagation for their positioned drops), capture phase only to reset the
 * overlay, because a drop the board consumes never reaches the bubble listener.
 * `dragend` is not used: it does not fire for files dragged in from the OS.
 */
export function createChatFileDrop({
    root,
    getOverlay = () => null,
    getRoomName = () => '',
    getBlockedMessage = () => '',
    onFiles = () => {},
    onDenied = () => {},
    windowTarget = globalThis.window || null,
    setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimer = (id) => globalThis.clearTimeout(id),
    silenceMs = DRAG_SILENCE_MS
} = {}) {
    if (!root || typeof root.addEventListener !== 'function') {
        return { destroy() {} };
    }
    let depth = 0;
    let shownOverlay = null;
    let internalDrag = false;
    let silenceTimer = null;

    const setActive = (active) => {
        const overlay = active ? getOverlay() : (shownOverlay || getOverlay());
        if (!overlay) return;
        if (active) {
            const label = overlay.querySelector?.('[data-role="drop-label"]');
            const roomName = String(getRoomName() || '').trim();
            const text = getBlockedMessage()
                || `Drop files to share in ${roomName || 'this room'}`;
            if (label) label.textContent = text;
            shownOverlay = overlay;
        } else {
            shownOverlay = null;
        }
        overlay.hidden = !active;
        overlay.setAttribute?.('aria-hidden', active ? 'false' : 'true');
    };

    const disarm = () => {
        if (silenceTimer === null) return;
        clearTimer(silenceTimer);
        silenceTimer = null;
    };

    const reset = () => {
        disarm();
        depth = 0;
        internalDrag = false;
        setActive(false);
    };

    // A removed element never fires dragleave, and a blur or Escape mid-drag can
    // desync the depth; silence on the root's dragover means the drag is over.
    const armSilence = () => {
        disarm();
        silenceTimer = setTimer(() => {
            silenceTimer = null;
            reset();
        }, silenceMs);
    };

    const isFileDrag = (event) => !internalDrag && hasTransferredFiles(event.dataTransfer);

    const onDragStart = () => { internalDrag = true; };
    const onDragEnd = () => reset();
    const onDragEnter = (event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault?.();
        depth += 1;
        setActive(true);
        armSilence();
    };
    const onDragOver = (event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault?.();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        if (!depth) depth = 1;
        setActive(true);
        armSilence();
    };
    const onDragLeave = () => {
        if (!depth) return;
        depth = Math.max(0, depth - 1);
        if (!depth) setActive(false);
    };
    let dropWasInternal = false;
    const onDropCapture = () => {
        dropWasInternal = internalDrag;
        if (depth || shownOverlay || internalDrag || silenceTimer !== null) reset();
    };
    const onDrop = (event) => {
        const internal = dropWasInternal;
        dropWasInternal = false;
        if (internal || !hasTransferredFiles(event.dataTransfer)) return;
        // Always cancel so the browser never navigates to the dropped file.
        event.preventDefault?.();
        reset();
        const blocked = getBlockedMessage();
        if (blocked) {
            onDenied(blocked);
            return;
        }
        const files = getTransferredFiles(event.dataTransfer);
        if (files.length) onFiles(files);
    };
    const onKeydown = (event) => {
        if (event?.key === 'Escape') reset();
    };

    root.addEventListener('dragstart', onDragStart);
    root.addEventListener('dragend', onDragEnd);
    root.addEventListener('dragenter', onDragEnter);
    root.addEventListener('dragover', onDragOver);
    root.addEventListener('dragleave', onDragLeave);
    root.addEventListener('drop', onDropCapture, true);
    root.addEventListener('drop', onDrop);
    windowTarget?.addEventListener?.('blur', reset);
    windowTarget?.addEventListener?.('keydown', onKeydown);

    return {
        reset,
        destroy() {
            root.removeEventListener('dragstart', onDragStart);
            root.removeEventListener('dragend', onDragEnd);
            root.removeEventListener('dragenter', onDragEnter);
            root.removeEventListener('dragover', onDragOver);
            root.removeEventListener('dragleave', onDragLeave);
            root.removeEventListener('drop', onDropCapture, true);
            root.removeEventListener('drop', onDrop);
            windowTarget?.removeEventListener?.('blur', reset);
            windowTarget?.removeEventListener?.('keydown', onKeydown);
            reset();
        }
    };
}
