// Dashboard stand-in for the feed-feature tests: real chat-entry and image-attachment templates on
// the shared fake DOM, a sidebar with a header, and an owner shaped like the dashboard.
import { installDom, messageTemplateOwner } from './chat-dom-fixture.mjs';

const BASE = '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard';
export const dashboardUrl = (path) => `${BASE}/${path}`;

export const ROOM = 'room_11111111-1111-1111-1111-111111111111';

export function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return { getItem: (key) => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), data };
}

export function installLocalStorage(t, initial = {}) {
    const storage = memoryStorage(initial);
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
        else delete globalThis.localStorage;
    });
    return storage;
}

export function installNavigator(t, clipboard) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true, writable: true });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
        else delete globalThis.navigator;
    });
}

export function feedOwner(t, overrides = {}) {
    const dom = installDom(t);
    dom.Node.prototype.removeAttribute = function removeAttribute(name) { delete this.attributes[name]; };
    const entryTemplate = messageTemplateOwner(dom);
    const root = dom.doc.createElement('div');
    const imageTemplate = () => {
        const button = dom.doc.createElement('button');
        button.className = 'webmeet-chat-attachment-button';
        button.setAttribute('data-local-action', 'openChatAttachment');
        const image = dom.doc.createElement('img');
        image.setAttribute('data-role', 'attachment-image');
        button.append(image);
        return button;
    };
    const queryNodes = root.querySelector.bind(root);
    root.querySelector = (selector) => {
        if (!selector.startsWith('template[')) return queryNodes(selector);
        if (selector.includes('chat-image-attachment')) return { content: { cloneNode: () => ({ querySelector: imageTemplate }) } };
        return entryTemplate.element.querySelector(selector);
    };
    dom.doc.body.append(root);
    const sidebar = dom.doc.createElement('div');
    const header = dom.doc.createElement('div');
    header.className = 'webmeet-panel-header';
    const viewMode = dom.doc.createElement('label');
    viewMode.className = 'webmeet-chat-view-mode';
    header.append(viewMode);
    const target = dom.doc.createElement('div');
    Object.assign(target, { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    sidebar.append(header);
    sidebar.append(target);
    dom.doc.body.append(sidebar);
    const calls = { upserted: [], errors: [], tools: [], renderedRooms: 0, retried: [], discarded: [], opened: [] };
    const owner = {
        element: root,
        chatList: target,
        chatSidebar: sidebar,
        state: {
            selectedMeetingId: ROOM, chat: [], chatSidebarVisible: true,
            session: { participantIdentity: 'p-me', participant: { displayName: 'Ana Pop' } },
            ...overrides.state
        },
        canManageRooms: () => overrides.admin === true,
        setError: (message) => calls.errors.push(message),
        upsertChatMessage: (message) => calls.upserted.push(message),
        renderMeetingList: () => { calls.renderedRooms += 1; },
        buildRoomLink: (roomId) => `https://example.test/webmeetAgent/roomLoader.html?roomId=${roomId}`,
        openChatAttachment: async (button) => { calls.opened.push(button); },
        chatComponent: {
            messages: { runTool: async (name, args) => { calls.tools.push({ name, args }); return overrides.toolResult?.(name, args) ?? {}; } },
            retryChatSend: (id) => calls.retried.push(id),
            discardFailedChat: (id) => calls.discarded.push(id)
        },
        ...overrides.owner
    };
    return { dom, owner, target, sidebar, header, calls };
}
