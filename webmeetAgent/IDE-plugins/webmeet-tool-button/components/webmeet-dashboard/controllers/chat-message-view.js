import { formatChatTooltip, toChatDate } from '../services/chat/chat-time-format.js';
import { renderReactionChips } from '../services/chat/chat-reactions.js';
import { canReactToEntry } from '../services/chat/chat-message-rules.js';

export const HIGHLIGHT_MS = 1600;

/** Scrolls a rendered message into view and highlights it briefly. */
export function highlightMessage(node, { setTimer = setTimeout } = {}) {
    if (!node) return;
    node.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    node.classList?.toggle('webmeet-chat-highlight', true);
    const timer = setTimer(() => node.classList?.toggle('webmeet-chat-highlight', false), HIGHLIGHT_MS);
    timer?.unref?.();
}

/** "(edited)" after the text; `editedAt` is its tooltip. Only people edits set `editedAt`. */
export function appendEditedLabel(textContainer, entry) {
    if (!entry?.editedAt) return null;
    const label = document.createElement('span');
    label.className = 'webmeet-chat-edited';
    label.textContent = '(edited)';
    const date = toChatDate(entry.editedAt);
    if (date) label.title = `Edited ${formatChatTooltip(date)}`;
    textContainer.append(label);
    return label;
}

/**
 * Reply line above the author row: author and the first 100 characters of the original,
 * or a fixed notice when it was deleted. `onJump` runs when a live original is clicked.
 */
export function buildReplyPreview(preview, onJump) {
    const live = preview.state === 'ok';
    const line = document.createElement(live ? 'button' : 'div');
    line.className = live ? 'webmeet-chat-reply' : 'webmeet-chat-reply webmeet-chat-reply-unavailable';
    if (live) {
        line.type = 'button';
        line.title = 'Jump to the original message';
        line.addEventListener?.('click', (event) => {
            event.preventDefault?.();
            onJump?.(preview.id);
        });
    }
    if (live) {
        const author = document.createElement('strong');
        author.className = 'webmeet-chat-reply-author';
        author.textContent = preview.authorName;
        line.append(author);
    }
    const text = document.createElement('span');
    text.className = 'webmeet-chat-reply-text';
    text.textContent = preview.text;
    line.append(text);
    return line;
}

/**
 * Adds the reply line, the "(edited)" label and the reaction row to a freshly built
 * message node. Everything is built from DOM nodes; nothing is interpolated as HTML.
 */
export function decorateMessage({ item, chatEntry, textContainer, entry, preview, handlers, joined, onJump }) {
    if (String(entry?.kind || 'user') === 'event') return;
    if (preview) {
        const content = item.querySelector?.('.webmeet-chat-message-content') || chatEntry;
        content.insertBefore(buildReplyPreview(preview, onJump), content.childNodes[0] || null);
    }
    appendEditedLabel(textContainer, entry);
    const chips = renderReactionChips(entry, {
        canReact: Boolean(handlers) && canReactToEntry(entry, joined),
        onToggle: (emoji) => handlers.toggleReaction(entry, emoji),
        onAdd: (button) => handlers.openReactionPicker(entry, button)
    });
    if (chips) {
        const parent = textContainer.parentNode || chatEntry;
        parent.insertBefore(chips, textContainer.nextSibling || null);
    }
}
