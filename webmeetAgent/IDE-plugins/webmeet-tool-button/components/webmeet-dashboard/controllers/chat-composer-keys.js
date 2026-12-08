/**
 * Keyboard shortcuts of the chat composer that belong to message actions. Returns true
 * when the key was handled (the caller must not process it further).
 *
 * Escape: closes the emoji picker, then cancels a reply, then (in an empty composer) clears the
 * upload tray (the add menu and the inline editor handle their own Escape first). Up-arrow:
 * edits the viewer's newest message, only while the composer is empty and no modifier or IME
 * composition is active. `composer` is the optional composer controller (picker and tray).
 */
export function handleComposerActionKey(event, messages, composer = null) {
    if (!messages || event.defaultPrevented) return false;
    const target = event.target;
    const inComposer = Boolean(target?.matches?.('#webmeetChatInput'));
    if (event.key === 'Escape') {
        const inReplyBar = Boolean(target?.closest?.('#webmeetChatReplyBar'));
        const pickerOpen = messages.picker?.isOpen === true || composer?.isPickerOpen === true;
        if (!inComposer && !inReplyBar && !pickerOpen) return false;
        if (composer?.isPickerOpen === true) composer.closePicker();
        else if (!messages.cancelTransient() && !(inComposer && composer?.clearUploadsIfComposerEmpty?.())) return false;
        event.preventDefault();
        return true;
    }
    if (event.key === 'ArrowUp' && inComposer) {
        if (event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
        if (String(target.value || '') !== '') return false;
        if (!messages.editLastOwn()) return false;
        event.preventDefault();
        return true;
    }
    return false;
}
