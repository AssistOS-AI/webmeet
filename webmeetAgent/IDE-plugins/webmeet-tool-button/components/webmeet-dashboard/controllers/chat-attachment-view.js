import { openImageLightbox } from '../services/chat/chat-lightbox.js';

function formatFileSize(value) {
    const bytes = Math.max(0, Number(value || 0));
    if (bytes < 1024) return `${bytes} B`;
    const megabytes = bytes / (1024 * 1024);
    if (megabytes >= 1) return `${megabytes >= 10 ? megabytes.toFixed(0) : megabytes.toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1)} KB`;
}

export function attachmentRoute(attachment = {}) {
    const workspaceUrl = String(attachment.workspaceUrl || '').trim();
    return workspaceUrl
        ? `/workspace-files/${workspaceUrl.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`
        : '';
}

export function cloneDashboardTemplate(owner, name, selector) {
    return owner.element?.querySelector?.(`template[data-template="${name}"]`)
        ?.content?.cloneNode(true)?.querySelector?.(selector) || null;
}

/**
 * An image thumbnail opens the full-size viewer; its "Open on Blackboard" button does what the
 * thumbnail click did before (`openChatAttachment` with the same button, so the widget and board ids
 * stay on its dataset). The template's `data-local-action` is removed so the host does not also
 * run it on the click.
 */
function wireImageButton(owner, button, route, attachment) {
    button.removeAttribute?.('data-local-action');
    button.addEventListener?.('click', (event) => {
        event?.preventDefault?.();
        openImageLightbox({
            host: owner.element,
            src: route,
            alt: String(attachment.filename || 'Image'),
            filename: String(attachment.filename || ''),
            onOpenBlackboard: () => {
                Promise.resolve(owner.openChatAttachment?.(button))
                    .catch((error) => owner.setError?.(error?.message || 'Could not open the attachment.'));
            }
        });
    });
}

export function appendChatAttachments(owner, container, entry) {
    const attachments = Array.isArray(entry?.metadata?.attachments) ? entry.metadata.attachments : [];
    const widgetId = String(entry?.metadata?.blackboardWidgetId || '');
    const boardId = String(entry?.metadata?.boardId || '');
    for (const attachment of attachments) {
        const route = attachmentRoute(attachment);
        if (!route) continue;
        if (attachment?.kind === 'image') {
            const button = cloneDashboardTemplate(owner, 'chat-image-attachment', '.webmeet-chat-attachment-button');
            if (!button) continue;
            button.dataset.chatBlackboardWidget = widgetId;
            button.dataset.chatBlackboardBoard = boardId;
            button.setAttribute('aria-label', `View ${String(attachment.filename || 'image')}`);
            const image = button.querySelector('[data-role="attachment-image"]');
            image.src = route;
            image.alt = String(attachment.filename || 'Image');
            wireImageButton(owner, button, route, attachment);
            container.append(button);
            continue;
        }
        const card = cloneDashboardTemplate(owner, 'chat-file-attachment', '.webmeet-chat-file-attachment');
        if (!card) continue;
        const open = card.querySelector('[data-local-action="openChatAttachment"]');
        open.dataset.chatBlackboardWidget = widgetId;
        open.dataset.chatBlackboardBoard = boardId;
        open.setAttribute('aria-label', `Open ${String(attachment.filename || 'file')} on Blackboard`);
        card.querySelector('[data-role="attachment-extension"]').textContent = String(attachment.extension || 'FILE').toUpperCase();
        card.querySelector('[data-role="attachment-name"]').textContent = String(attachment.filename || 'File');
        card.querySelector('[data-role="attachment-meta"]').textContent = [
            String(attachment.mimeType || 'application/octet-stream'),
            formatFileSize(attachment.size)
        ].join(' · ');
        const download = card.querySelector('[data-local-action="downloadChatAttachment"]');
        download.dataset.attachmentUrl = route;
        download.dataset.attachmentName = String(attachment.filename || 'file');
        download.setAttribute('aria-label', `Download ${String(attachment.filename || 'file')}`);
        container.append(card);
    }
}
