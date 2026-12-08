import { layoutSignature } from '../services/chat/chat-feed-layout.js';

function setAttribute(element, name, value) {
    if (element.setAttribute) element.setAttribute(name, value);
    else element[name] = value;
}

/**
 * Applies grouping and day-separator state to an already rendered, cached message node
 * in place. The node itself (and any text selection inside it) is kept; only classes and
 * the separator child change, so adding or removing a neighbour never rebuilds it.
 */
export function applyEntryLayout(record, layout) {
    const key = layoutSignature(layout);
    if (record.layoutKey === key) return;
    record.layoutKey = key;
    const item = record.node;
    item.classList?.toggle('webmeet-feed-item-grouped', layout.grouped);
    item.querySelector('.webmeet-chat-entry')?.classList?.toggle('webmeet-chat-entry-grouped', layout.grouped);
    if (!layout.dayStart) {
        record.separator?.remove();
        record.separator = null;
        return;
    }
    if (!record.separator) {
        const separator = document.createElement('div');
        separator.className = 'webmeet-chat-day-separator';
        setAttribute(separator, 'role', 'separator');
        record.separator = separator;
        item.insertBefore(separator, item.childNodes[0] || null);
    }
    record.separator.textContent = layout.dayLabel;
    setAttribute(record.separator, 'data-day-key', `day:${layout.dayKey}`);
}

/**
 * Shows or hides the red "NEW" divider inside a rendered message node. Like the day separator it
 * lives in the item, so the node and its text selection are reused; it sits after the separator.
 */
export function applyUnreadDivider(record, show) {
    if (!show) {
        record.newDivider?.remove();
        record.newDivider = null;
        return;
    }
    if (record.newDivider && record.newDivider.parentNode === record.node) return;
    const divider = document.createElement('div');
    divider.className = 'webmeet-chat-new-divider';
    setAttribute(divider, 'role', 'separator');
    setAttribute(divider, 'aria-label', 'New messages');
    divider.textContent = 'NEW';
    // `childNodes` is a live NodeList in the browser: it has no `indexOf`.
    const at = record.separator ? Array.from(record.node.childNodes).indexOf(record.separator) + 1 : 0;
    record.node.insertBefore(divider, record.node.childNodes[at] || null);
    record.newDivider = divider;
}

const NEAR_BOTTOM_PX = 48;
const jumpAnchors = new WeakMap();

export function isNearBottom(target) {
    return target.scrollHeight - target.scrollTop - target.clientHeight < NEAR_BOTTOM_PX;
}

export function getJumpAnchor(target) {
    return jumpAnchors.get(target)?.anchor || null;
}

function createJumpAnchor(target) {
    const anchor = document.createElement('div');
    anchor.className = 'webmeet-chat-jump-anchor';
    anchor.hidden = true;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'webmeet-chat-jump-latest';
    button.textContent = 'New messages ↓';
    anchor.append(button);
    const state = { anchor };
    jumpAnchors.set(target, state);
    button.addEventListener?.('click', () => {
        target.scrollTop = target.scrollHeight;
        anchor.hidden = true;
    });
    target.addEventListener?.('scroll', () => {
        if (!anchor.hidden && isNearBottom(target)) anchor.hidden = true;
    });
    target.append(anchor);
    return anchor;
}

export function setJumpToLatestVisible(target, visible) {
    const anchor = getJumpAnchor(target) || (visible ? createJumpAnchor(target) : null);
    if (anchor) anchor.hidden = !visible;
}
