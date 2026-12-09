/**
 * Line icons of the chat: message actions, header tools and the pin mark. Each icon is drawn on a
 * 24x24 grid with a round 1.8 stroke in `currentColor`, the same style as the composer's icons, so a
 * button colors its icon through `color`. Shapes are plain SVG elements, never markup strings.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const DOT = { fill: 'currentColor', stroke: 'none' };

const ICONS = {
    react: [
        ['circle', { cx: 10.5, cy: 13, r: 8 }],
        ['path', { d: 'M7.4 15c.8 1.1 1.8 1.7 3.1 1.7s2.3-.6 3.1-1.7' }],
        ['circle', { cx: 8, cy: 11, r: 1, ...DOT }],
        ['circle', { cx: 13, cy: 11, r: 1, ...DOT }],
        ['path', { d: 'M19.5 2v5M17 4.5h5' }]
    ],
    reply: [
        ['path', { d: 'M9 6 4 11l5 5' }],
        ['path', { d: 'M4 11h9.5a6.5 6.5 0 0 1 6.5 6.5V19' }]
    ],
    copy: [
        ['rect', { x: 8.5, y: 8.5, width: 12, height: 12, rx: 2.2 }],
        ['path', { d: 'M15.5 5V4.7A1.7 1.7 0 0 0 13.8 3H4.7A1.7 1.7 0 0 0 3 4.7v9.1a1.7 1.7 0 0 0 1.7 1.7H5' }]
    ],
    edit: [
        ['path', { d: 'M4 20h4.2L19.3 8.9a2.1 2.1 0 0 0 0-3l-1.2-1.2a2.1 2.1 0 0 0-3 0L4 15.8z' }],
        ['path', { d: 'm13.5 6.3 4.2 4.2' }]
    ],
    delete: [
        ['path', { d: 'M4 6.5h16' }],
        ['path', { d: 'M9.5 6.5V4.8c0-.7.5-1.3 1.2-1.3h2.6c.7 0 1.2.6 1.2 1.3v1.7' }],
        ['path', { d: 'M6.2 6.5 7 19.2c.1 1 .9 1.8 1.9 1.8h6.2c1 0 1.8-.8 1.9-1.8l.8-12.7' }],
        ['path', { d: 'M10.2 10.5v6.5M13.8 10.5v6.5' }]
    ],
    more: [
        ['circle', { cx: 5.5, cy: 12, r: 1.6, ...DOT }],
        ['circle', { cx: 12, cy: 12, r: 1.6, ...DOT }],
        ['circle', { cx: 18.5, cy: 12, r: 1.6, ...DOT }]
    ],
    check: [
        ['path', { d: 'm5 12.5 4.5 4.5L19 7.5' }]
    ],
    close: [
        ['path', { d: 'M6.5 6.5l11 11M17.5 6.5l-11 11' }]
    ],
    search: [
        ['circle', { cx: 10.8, cy: 10.8, r: 6.8 }],
        ['path', { d: 'm20 20-4.4-4.4' }]
    ],
    pin: [
        ['path', { d: 'M8.5 3.5h7' }],
        ['path', { d: 'M9.8 3.5v5.3L6.5 13.5h11l-3.3-4.7V3.5' }],
        ['path', { d: 'M12 13.5V21' }]
    ]
};

export const CHAT_ICON_NAMES = Object.freeze(Object.keys(ICONS));

/**
 * A new icon element, or null for an unknown name. Without `createElementNS` (non-browser test
 * documents) it returns a plain span carrying the same class, so callers never branch on it.
 */
export function createChatIcon(name, { size = 16, doc = globalThis.document } = {}) {
    const shapes = ICONS[name];
    if (!shapes || !doc) return null;
    const className = `webmeet-chat-icon webmeet-chat-icon-${name}`;
    if (typeof doc.createElementNS !== 'function') {
        const fallback = doc.createElement('span');
        fallback.className = className;
        fallback.setAttribute?.('aria-hidden', 'true');
        return fallback;
    }
    const svg = doc.createElementNS(SVG_NS, 'svg');
    const attributes = {
        class: className,
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
        focusable: 'false'
    };
    for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, String(value));
    for (const [tag, shapeAttributes] of shapes) {
        const shape = doc.createElementNS(SVG_NS, tag);
        for (const [key, value] of Object.entries(shapeAttributes)) shape.setAttribute(key, String(value));
        svg.append(shape);
    }
    return svg;
}

/** Replaces a button's content with one icon. */
export function setButtonIcon(button, name, options = {}) {
    if (!button) return;
    button.textContent = '';
    const icon = createChatIcon(name, { doc: button.ownerDocument || globalThis.document, ...options });
    if (icon) button.append(icon);
}
