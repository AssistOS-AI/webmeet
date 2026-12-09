/**
 * Hover/focus action bar of a chat message. Buttons are described by data: each action has a
 * pure `visible(context)` predicate, so the bar for a message is decided without any DOM.
 * `context`: { entry, text, node, joined, handlers } where `handlers` is the message controller.
 */
import { canDeleteEntry, canEditEntry, canReactToEntry, canReplyToEntry } from '../services/chat/chat-message-rules.js';
import { canPinEntry, isLocalEntry } from '../services/chat/chat-pins.js';
import { isLinkableMessageId } from '../services/chat/chat-message-link.js';
import { setButtonIcon } from '../services/chat/chat-icons.js';

export const COPIED_RESET_MS = 1500;

export async function copyText(text, { clipboard = globalThis.navigator?.clipboard, doc = globalThis.document } = {}) {
    const value = String(text ?? '');
    if (clipboard && typeof clipboard.writeText === 'function') {
        try {
            await clipboard.writeText(value);
            return true;
        } catch {
            // Fall through to the legacy path when the permission is denied.
        }
    }
    return legacyCopy(value, doc);
}

function legacyCopy(value, doc) {
    if (!doc?.createElement || typeof doc.execCommand !== 'function') return false;
    const host = doc.body || doc.documentElement;
    if (!host) return false;
    const selection = doc.getSelection?.();
    const ranges = [];
    for (let index = 0; index < (selection?.rangeCount || 0); index += 1) ranges.push(selection.getRangeAt(index));
    const active = doc.activeElement;
    const area = doc.createElement('textarea');
    area.value = value;
    area.setAttribute?.('readonly', '');
    area.setAttribute?.('aria-hidden', 'true');
    if (area.style) area.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
    host.append(area);
    try {
        area.focus?.();
        area.select?.();
        return Boolean(doc.execCommand('copy'));
    } catch {
        return false;
    } finally {
        area.remove();
        if (selection?.removeAllRanges) {
            selection.removeAllRanges();
            ranges.forEach((range) => selection.addRange(range));
        }
        active?.focus?.();
    }
}

export const MESSAGE_ACTIONS = [
    {
        id: 'react',
        icon: 'react',
        ariaLabel: 'Add reaction',
        title: 'Add reaction',
        visible: (context) => Boolean(context.handlers) && canReactToEntry(context.entry, context.joined),
        run(context, button) {
            context.handlers.openReactionPicker(context.entry, button);
        }
    },
    {
        id: 'reply',
        icon: 'reply',
        ariaLabel: 'Reply to message',
        title: 'Reply',
        visible: (context) => Boolean(context.handlers) && canReplyToEntry(context.entry, context.joined),
        run(context) {
            context.handlers.setReplyTarget(context.entry);
        }
    },
    {
        id: 'copy',
        icon: 'copy',
        ariaLabel: 'Copy message text',
        title: 'Copy text',
        visible: () => true,
        async run(context, button) {
            const copied = await copyText(context.text);
            flashButton(button, copied ? 'check' : 'close', copied ? 'Copied' : 'Copy failed');
        }
    },
    {
        id: 'edit',
        icon: 'edit',
        ariaLabel: 'Edit message',
        title: 'Edit',
        visible: (context) => Boolean(context.handlers) && canEditEntry(context.entry),
        run(context) {
            context.handlers.startEdit(context.entry, context.node);
        }
    },
    {
        id: 'delete',
        icon: 'delete',
        ariaLabel: 'Delete message',
        title: 'Delete (Shift+click skips the confirmation)',
        visible: (context) => Boolean(context.handlers) && canDeleteEntry(context.entry),
        run(context, _button, event) {
            void context.handlers.requestDelete(context.entry, { skipConfirm: event?.shiftKey === true });
        }
    },
    {
        id: 'more',
        icon: 'more',
        ariaLabel: 'More actions',
        title: 'More',
        visible: (context) => moreItems(context).length > 0,
        run(context, button) {
            toggleMoreMenu(context, button);
        }
    }
];

/**
 * Items of the More menu. `label` may be a function of the context; `danger` colors the item.
 * Pin needs an admin (`context.isAdmin()` is read when the menu opens, so a late admin flag works);
 * Copy link needs the dashboard to provide `context.messageLink(entry)`.
 */
export const MORE_ITEMS = [
    {
        id: 'pin',
        label: (context) => (context.isPinned ? 'Unpin message' : 'Pin message'),
        visible: (context) => typeof context.pinMessage === 'function' && canPinEntry(context.entry, context.isAdmin?.()),
        run(context) {
            void context.pinMessage(context.entry, !context.isPinned);
        }
    },
    {
        id: 'copy-link',
        label: 'Copy message link',
        visible: (context) => typeof context.messageLink === 'function'
            && String(context.entry?.kind || 'user') !== 'event'
            && !isLocalEntry(context.entry) && isLinkableMessageId(context.entry?.id),
        async run(context) {
            const link = context.messageLink(context.entry);
            const copied = link ? await copyText(link) : false;
            context.notify?.(copied ? 'Message link copied to clipboard.' : `Message link: ${link}`);
        }
    },
    {
        id: 'delete',
        label: 'Delete message',
        danger: true,
        visible: (context) => Boolean(context.handlers) && canDeleteEntry(context.entry),
        run(context, _button, event) {
            void context.handlers.requestDelete(context.entry, { skipConfirm: event?.shiftKey === true });
        }
    }
];

export function moreItems(context) {
    return MORE_ITEMS.filter((item) => item.visible(context));
}

/** Ids of the buttons the bar shows for a message, in order. Pure; used by tests and the renderer. */
export function visibleActionIds(context, actions = MESSAGE_ACTIONS) {
    return actions.filter((action) => action.visible?.(context) !== false).map((action) => action.id);
}

function closeMoreMenu(bar, { restoreFocus = false } = {}) {
    const open = bar.moreMenu;
    if (!open) return;
    open.remove();
    bar.moreMenu = null;
    bar.moreCloser && document.removeEventListener?.('pointerdown', bar.moreCloser, true);
    bar.moreCloser = null;
    if (restoreFocus) bar.querySelector?.('[data-chat-action="more"]')?.focus?.();
}

function toggleMoreMenu(context, button) {
    const bar = button.parentNode;
    if (!bar) return;
    if (bar.moreMenu) {
        closeMoreMenu(bar);
        return;
    }
    const menu = document.createElement('div');
    menu.className = 'webmeet-chat-more-menu';
    menu.setAttribute?.('role', 'menu');
    for (const item of moreItems(context)) {
        const entry = document.createElement('button');
        entry.type = 'button';
        entry.className = 'webmeet-chat-more-item';
        entry.textContent = typeof item.label === 'function' ? item.label(context) : item.label;
        if (item.danger) entry.className = 'webmeet-chat-more-item webmeet-chat-more-item-danger';
        entry.setAttribute?.('role', 'menuitem');
        entry.setAttribute?.('data-chat-more', item.id);
        menu.append(entry);
    }
    // Escape listens on the menu (focus moves into it), so the bar keeps its single delegated listener.
    menu.addEventListener?.('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault?.();
        event.stopPropagation?.();
        closeMoreMenu(bar, { restoreFocus: true });
    });
    bar.append(menu);
    bar.moreMenu = menu;
    bar.moreCloser = (event) => {
        if (!bar.contains?.(event.target)) closeMoreMenu(bar);
    };
    document.addEventListener?.('pointerdown', bar.moreCloser, true);
    menu.querySelector?.('.webmeet-chat-more-item')?.focus?.();
}

// Flashes in progress, so a second click during a flash restores the button's real label, not the flash.
const activeFlashes = new WeakMap();

function flashButton(button, iconName, announcement) {
    if (!button) return;
    const previous = activeFlashes.get(button);
    if (previous) clearTimeout(previous.timer);
    const original = previous?.original || {
        icon: button.dataset?.icon || '',
        title: button.title,
        ariaLabel: button.getAttribute?.('aria-label') ?? button.title
    };
    setButtonIcon(button, iconName);
    button.title = announcement;
    button.setAttribute?.('aria-label', announcement);
    button.dataset && (button.dataset.state = iconName === 'check' ? 'done' : 'failed');
    const timer = setTimeout(() => {
        activeFlashes.delete(button);
        setButtonIcon(button, original.icon);
        button.title = original.title;
        button.setAttribute?.('aria-label', original.ariaLabel);
        button.dataset && delete button.dataset.state;
    }, COPIED_RESET_MS);
    timer?.unref?.();
    activeFlashes.set(button, { timer, original });
}

function createActionButton(action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'webmeet-chat-action-button-item';
    setButtonIcon(button, action.icon);
    button.title = action.title || action.ariaLabel;
    button.setAttribute?.('aria-label', action.ariaLabel);
    button.setAttribute?.('data-chat-action', action.id);
    if (button.dataset) button.dataset.icon = action.icon;
    return button;
}

/** Appends the action bar to a rendered message. Returns null when no button applies. */
export function attachMessageActions(container, context, actions = MESSAGE_ACTIONS) {
    const visible = actions.filter((action) => action.visible?.(context) !== false);
    if (!visible.length) return null;
    const bar = document.createElement('div');
    bar.className = 'webmeet-chat-actions';
    bar.setAttribute?.('role', 'toolbar');
    bar.setAttribute?.('aria-label', 'Message actions');
    const byId = new Map();
    for (const action of visible) {
        byId.set(action.id, action);
        bar.append(createActionButton(action));
    }
    bar.addEventListener?.('click', (event) => {
        const item = event.target?.closest?.('[data-chat-more]');
        if (item) {
            const more = MORE_ITEMS.find((candidate) => candidate.id === item.getAttribute('data-chat-more'));
            if (!more) return;
            event.preventDefault?.();
            event.stopPropagation?.();
            closeMoreMenu(bar);
            more.run(context, item, event);
            return;
        }
        const button = event.target?.closest?.('[data-chat-action]');
        const action = button && byId.get(button.getAttribute('data-chat-action'));
        if (!action) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        action.run(context, button, event);
    });
    container.append(bar);
    return bar;
}
