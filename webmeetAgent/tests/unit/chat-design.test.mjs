import test from 'node:test';
import assert from 'node:assert/strict';
import { AVATAR_HUES, applyChatAvatar, chatAvatarFor } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-avatar.js';
import { CHAT_ICON_NAMES, createChatIcon, setButtonIcon } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-icons.js';
import { MESSAGE_ACTIONS, attachMessageActions } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-message-actions.js';
import { installDom } from './chat-dom-fixture.mjs';
import { COPIED_RESET_MS } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-message-actions.js';
import { EDIT_INPUT_MAX_HEIGHT, fitEditInput } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-edit-session.js';

test('avatar initials: first letter of one word, first and last of several, e-mail domain ignored', () => {
    assert.equal(chatAvatarFor({ authorName: 'daniel' }).initials, 'D');
    assert.equal(chatAvatarFor({ authorName: 'Adrian Gânga' }).initials, 'AG');
    assert.equal(chatAvatarFor({ authorName: 'Robo Team AI' }).initials, 'RA');
    assert.equal(chatAvatarFor({ authorName: 'owner@example.test' }).initials, 'O');
    assert.equal(chatAvatarFor({ authorName: 'élodie' }).initials, 'É');
    assert.equal(chatAvatarFor({}).initials, '?');
    assert.equal(chatAvatarFor({ authorName: '***' }).initials, '?');
});

test('avatar hue follows the display name, so pending and saved copies of a message match', () => {
    const pending = chatAvatarFor({ authorId: 'livekit-identity-1', authorName: 'Mircea' });
    const saved = chatAvatarFor({ authorId: 'account-9f2', authorName: 'Mircea' });
    assert.deepEqual(saved, pending);
    assert.equal(chatAvatarFor({ authorName: 'MIRCEA' }).hue, pending.hue, 'case does not change the color');
    assert.ok(AVATAR_HUES.includes(pending.hue));
    assert.ok(AVATAR_HUES.includes(chatAvatarFor({ authorId: 'only-an-id' }).hue), 'an id alone still picks a palette hue');
    const hues = new Set(['Ana', 'Bogdan', 'Carmen', 'Dan', 'Elena', 'Florin', 'George', 'Horia'].map((name) => chatAvatarFor({ authorName: name }).hue));
    assert.ok(hues.size >= 3, `eight authors spread over several hues (got ${hues.size})`);
});

test('applyChatAvatar writes the initials and the hue variable, and ignores a missing node', () => {
    const props = new Map();
    const node = { textContent: '', style: { setProperty: (name, value) => props.set(name, value) } };
    applyChatAvatar(node, { authorId: 'u1', authorName: 'Nicoleta' });
    assert.equal(node.textContent, 'N');
    assert.ok(AVATAR_HUES.map(String).includes(props.get('--webmeet-chat-avatar-hue')));
    assert.doesNotThrow(() => applyChatAvatar(null, { authorName: 'x' }));
});

function svgDocument() {
    const make = (namespace, tag) => ({
        namespace,
        tag,
        attributes: {},
        children: [],
        setAttribute(name, value) { this.attributes[name] = value; },
        append(child) { this.children.push(child); }
    });
    return { createElementNS: make, createElement: (tag) => make('', tag) };
}

test('icons are SVG line drawings in currentColor; unknown names give null', () => {
    const doc = svgDocument();
    for (const name of CHAT_ICON_NAMES) {
        const icon = createChatIcon(name, { doc });
        assert.equal(icon.namespace, 'http://www.w3.org/2000/svg', name);
        assert.equal(icon.tag, 'svg');
        assert.equal(icon.attributes.stroke, 'currentColor');
        assert.equal(icon.attributes['aria-hidden'], 'true');
        assert.match(icon.attributes.class, new RegExp(`webmeet-chat-icon-${name}$`));
        assert.ok(icon.children.length > 0, `${name} draws at least one shape`);
    }
    assert.equal(createChatIcon('nope', { doc }), null);
    assert.equal(createChatIcon('copy', { doc, size: 20 }).attributes.width, '20');
});

test('without createElementNS the icon is a classed span, so a test DOM still works', () => {
    const doc = { createElement: (tag) => ({ tag, className: '', setAttribute() {} }) };
    const icon = createChatIcon('pin', { doc });
    assert.equal(icon.tag, 'span');
    assert.equal(icon.className, 'webmeet-chat-icon webmeet-chat-icon-pin');
});

test('every message action has a drawn icon and the bar shows icons, never text glyphs', (t) => {
    for (const action of MESSAGE_ACTIONS) assert.ok(CHAT_ICON_NAMES.includes(action.icon), action.id);
    const dom = installDom(t);
    const own = { id: 'm1', kind: 'user', authorId: 'me', message: 'hello', viewerIsOwner: true, viewerCanDelete: true };
    const handlers = new Proxy({}, { get: () => () => {} });
    const bar = attachMessageActions(dom.doc.createElement('div'), { entry: own, text: 'hello', joined: true, handlers });
    for (const id of ['react', 'reply', 'copy', 'edit', 'delete', 'more']) {
        const button = bar.querySelector(`[data-chat-action="${id}"]`);
        assert.ok(button, id);
        assert.ok(button.querySelector(`.webmeet-chat-icon-${id}`), `${id} button draws its icon`);
        assert.equal(button.textContent, '', `${id} button has no text glyph`);
        assert.ok(button.getAttribute('aria-label'), `${id} button keeps an accessible name`);
    }
});

test('setButtonIcon replaces the content with one icon', (t) => {
    const dom = installDom(t);
    const button = dom.doc.createElement('button');
    button.textContent = 'old';
    setButtonIcon(button, 'check');
    assert.equal(button.textContent, '');
    assert.ok(button.querySelector('.webmeet-chat-icon-check'));
    setButtonIcon(button, 'close');
    assert.equal(button.querySelector('.webmeet-chat-icon-check'), null);
    assert.ok(button.querySelector('.webmeet-chat-icon-close'));
});

test('the edit box grows with its text and stops at the maximum height', () => {
    const textarea = { style: { height: '' }, scrollHeight: 90 };
    fitEditInput(textarea);
    assert.equal(textarea.style.height, '92px');
    textarea.scrollHeight = 900;
    fitEditInput(textarea);
    assert.equal(textarea.style.height, `${EDIT_INPUT_MAX_HEIGHT}px`);
    const detached = { style: { height: '40px' }, scrollHeight: 0 };
    fitEditInput(detached);
    assert.equal(detached.style.height, '', 'no layout yet: leave the height to CSS');
    assert.doesNotThrow(() => fitEditInput({}));
});

test('Copy flashes a check, and a second click during the flash still restores the real label', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const dom = installDom(t);
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true, writable: true });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
        else delete globalThis.navigator;
    });
    const entry = { id: 'm1', kind: 'user', authorId: 'me', message: 'hello', viewerIsOwner: true };
    const bar = attachMessageActions(dom.doc.createElement('div'), { entry, text: 'hello', joined: true, handlers: null });
    const button = bar.querySelector('[data-chat-action="copy"]');
    const copy = MESSAGE_ACTIONS.find((action) => action.id === 'copy');
    await copy.run({ text: 'hello' }, button);
    assert.ok(button.querySelector('.webmeet-chat-icon-check'));
    assert.equal(button.getAttribute('aria-label'), 'Copied');
    await copy.run({ text: 'hello' }, button);
    t.mock.timers.tick(COPIED_RESET_MS);
    assert.ok(button.querySelector('.webmeet-chat-icon-copy'), 'the copy icon is back');
    assert.equal(button.title, 'Copy text');
    assert.equal(button.getAttribute('aria-label'), 'Copy message text');
    assert.equal(button.dataset?.state, undefined);
});
