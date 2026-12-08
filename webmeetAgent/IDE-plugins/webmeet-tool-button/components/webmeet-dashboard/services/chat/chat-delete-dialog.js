import { truncatePreview } from './chat-reply.js';

/**
 * Confirmation dialog for deleting a message. Resolves true on Delete and false on Cancel,
 * Escape or a click outside. The message text is shown through `textContent` only.
 */
export function confirmDeleteMessage({ host, entry, document: doc = globalThis.document } = {}) {
    const root = host || doc?.body;
    if (!root) return Promise.resolve(false);
    return new Promise((resolve) => {
        const backdrop = doc.createElement('div');
        backdrop.className = 'webmeet-chat-dialog-backdrop';
        const dialog = doc.createElement('div');
        dialog.className = 'webmeet-chat-dialog';
        dialog.setAttribute?.('role', 'dialog');
        dialog.setAttribute?.('aria-modal', 'true');
        dialog.setAttribute?.('aria-label', 'Delete message');
        const title = doc.createElement('h3');
        title.className = 'webmeet-chat-dialog-title';
        title.textContent = 'Delete message';
        const body = doc.createElement('p');
        body.className = 'webmeet-chat-dialog-body';
        body.textContent = 'Are you sure you want to delete this message? This cannot be undone.';
        const preview = doc.createElement('div');
        preview.className = 'webmeet-chat-dialog-preview';
        const author = doc.createElement('strong');
        author.textContent = String(entry?.authorName || entry?.authorId || 'unknown');
        const text = doc.createElement('span');
        text.textContent = truncatePreview(entry?.message, 200);
        preview.append(author);
        preview.append(text);
        const buttons = doc.createElement('div');
        buttons.className = 'webmeet-chat-dialog-buttons';
        const cancel = doc.createElement('button');
        cancel.type = 'button';
        cancel.className = 'webmeet-chat-dialog-cancel';
        cancel.textContent = 'Cancel';
        const confirm = doc.createElement('button');
        confirm.type = 'button';
        confirm.className = 'webmeet-chat-dialog-confirm';
        confirm.textContent = 'Delete';
        buttons.append(cancel);
        buttons.append(confirm);
        dialog.append(title);
        dialog.append(body);
        dialog.append(preview);
        dialog.append(buttons);
        backdrop.append(dialog);
        const previousFocus = doc.activeElement;
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            backdrop.remove();
            previousFocus?.focus?.();
            resolve(value);
        };
        cancel.addEventListener?.('click', () => finish(false));
        confirm.addEventListener?.('click', () => finish(true));
        backdrop.addEventListener?.('click', (event) => { if (event.target === backdrop) finish(false); });
        backdrop.addEventListener?.('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault?.();
                event.stopPropagation?.();
                finish(false);
            } else if (event.key === 'Tab') {
                const next = event.shiftKey ? (doc.activeElement === cancel ? confirm : cancel) : (doc.activeElement === confirm ? cancel : confirm);
                event.preventDefault?.();
                next.focus?.();
            }
        });
        root.append(backdrop);
        confirm.focus?.();
    });
}
