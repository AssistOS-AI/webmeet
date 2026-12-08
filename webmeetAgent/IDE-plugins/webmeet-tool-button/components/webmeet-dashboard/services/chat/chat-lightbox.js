// Full-size image viewer for chat attachments. Escape, the Close button or a click on the
// backdrop closes it; Tab stays inside it and focus returns to what had it before.

let active = null;

export function closeActiveLightbox() {
    active?.close();
}

/**
 * `onOpenBlackboard` (optional) runs after the viewer closes, from the "Open on Blackboard" button.
 * Returns `{ close, backdrop }`, or null when there is no host.
 */
export function openImageLightbox({ host, src, alt = '', filename = '', onOpenBlackboard, document: doc = globalThis.document } = {}) {
    const root = host || doc?.body;
    if (!root || !src) return null;
    closeActiveLightbox();
    const backdrop = doc.createElement('div');
    backdrop.className = 'webmeet-chat-lightbox-backdrop';
    const dialog = doc.createElement('div');
    dialog.className = 'webmeet-chat-lightbox';
    dialog.setAttribute?.('role', 'dialog');
    // Focusable, so a click on the image keeps focus (and Escape/Tab) inside the viewer.
    dialog.setAttribute?.('tabindex', '-1');
    dialog.setAttribute?.('aria-modal', 'true');
    dialog.setAttribute?.('aria-label', filename ? `Image ${filename}` : 'Image');
    const bar = doc.createElement('div');
    bar.className = 'webmeet-chat-lightbox-bar';
    const title = doc.createElement('span');
    title.className = 'webmeet-chat-lightbox-title';
    title.textContent = String(filename || alt || 'Image');
    bar.append(title);
    const focusable = [];
    if (typeof onOpenBlackboard === 'function') {
        const open = doc.createElement('button');
        open.type = 'button';
        open.className = 'webmeet-chat-lightbox-open';
        open.textContent = 'Open on Blackboard';
        open.setAttribute?.('data-lightbox-action', 'blackboard');
        bar.append(open);
        focusable.push(open);
        open.addEventListener?.('click', () => {
            close();
            onOpenBlackboard();
        });
    }
    const closeButton = doc.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'webmeet-chat-lightbox-close';
    closeButton.textContent = 'Close';
    closeButton.setAttribute?.('aria-label', 'Close image viewer');
    closeButton.setAttribute?.('data-lightbox-action', 'close');
    bar.append(closeButton);
    focusable.push(closeButton);
    const image = doc.createElement('img');
    image.className = 'webmeet-chat-lightbox-image';
    image.src = src;
    image.alt = String(alt || filename || 'Image');
    dialog.append(bar);
    dialog.append(image);
    backdrop.append(dialog);

    const previousFocus = doc.activeElement;
    let closed = false;
    function close() {
        if (closed) return;
        closed = true;
        if (active === handle) active = null;
        backdrop.remove();
        previousFocus?.focus?.();
    }
    const handle = { close, backdrop };
    closeButton.addEventListener?.('click', close);
    backdrop.addEventListener?.('click', (event) => { if (event.target === backdrop) close(); });
    backdrop.addEventListener?.('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault?.();
            event.stopPropagation?.();
            close();
        } else if (event.key === 'Tab') {
            event.preventDefault?.();
            const at = focusable.indexOf(doc.activeElement);
            const step = event.shiftKey ? -1 : 1;
            focusable[(at + step + focusable.length) % focusable.length].focus?.();
        }
    });
    root.append(backdrop);
    active = handle;
    closeButton.focus?.();
    return handle;
}
