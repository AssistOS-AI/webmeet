import { pinnedEntries, renderPinnedList } from '../services/chat/chat-pins.js';
import { renderSearchResults, searchMessages } from '../services/chat/chat-search.js';
import { setButtonIcon } from '../services/chat/chat-icons.js';

/**
 * Search and Pinned-messages buttons in the chat header, and the one panel they share. All of it is
 * created from JS inside the chat sidebar (the HTML template stays untouched). The panel sits between
 * the header and the feed, so the feed stays visible while a result is highlighted.
 */
export class ChatHeaderTools {
    /** `onJump(messageId)` scrolls to and highlights a rendered message. */
    constructor({ sidebar, header, onJump, document: doc = globalThis.document }) {
        this.doc = doc;
        this.sidebar = sidebar;
        this.onJump = onJump;
        this.mode = '';
        this.entries = [];
        this.pinnedSource = [];
        this.buttons = {};
        this.build(header);
    }

    build(header) {
        const doc = this.doc;
        const tools = doc.createElement('div');
        tools.className = 'webmeet-chat-header-tools';
        this.buttons.search = this.createButton('search', 'Search messages', 'search');
        this.buttons.pins = this.createButton('pins', 'Pinned messages', 'pin');
        this.pinCount = doc.createElement('span');
        this.pinCount.className = 'webmeet-chat-tool-count';
        this.pinCount.hidden = true;
        this.buttons.pins.append(this.pinCount);
        tools.append(this.buttons.search);
        tools.append(this.buttons.pins);
        const anchor = header.querySelector?.('.webmeet-chat-view-mode');
        header.insertBefore(tools, anchor || null);

        const panel = doc.createElement('div');
        panel.className = 'webmeet-chat-panel';
        panel.hidden = true;
        panel.setAttribute?.('role', 'region');
        const top = doc.createElement('div');
        top.className = 'webmeet-chat-panel-top';
        this.title = doc.createElement('strong');
        this.title.className = 'webmeet-chat-panel-title';
        this.input = doc.createElement('input');
        this.input.type = 'search';
        this.input.className = 'webmeet-chat-panel-input';
        this.input.placeholder = 'Search messages (from:Name words)';
        this.input.setAttribute?.('aria-label', 'Search messages');
        const close = doc.createElement('button');
        close.type = 'button';
        close.className = 'webmeet-chat-panel-close';
        close.textContent = '×';
        close.setAttribute?.('aria-label', 'Close panel');
        close.addEventListener?.('click', () => this.close({ restoreFocus: true }));
        top.append(this.title);
        top.append(this.input);
        top.append(close);
        this.list = doc.createElement('div');
        this.list.className = 'webmeet-chat-panel-list';
        panel.append(top);
        panel.append(this.list);
        this.panel = panel;
        header.parentNode?.insertBefore(panel, header.nextSibling || null);
        panel.addEventListener?.('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault?.();
            event.stopPropagation?.();
            this.close({ restoreFocus: true });
        });
        this.input.addEventListener?.('input', () => this.refresh());
    }

    createButton(id, label, icon) {
        const button = this.doc.createElement('button');
        button.type = 'button';
        button.className = 'webmeet-chat-tool-button';
        setButtonIcon(button, icon);
        button.title = label;
        button.setAttribute?.('aria-label', label);
        button.setAttribute?.('aria-pressed', 'false');
        button.setAttribute?.('data-chat-tool', id);
        button.addEventListener?.('click', () => (this.mode === id ? this.close({ restoreFocus: false }) : this.open(id)));
        return button;
    }

    open(mode) {
        this.mode = mode;
        this.renderedKey = '';
        this.panel.hidden = false;
        this.panel.setAttribute?.('aria-label', mode === 'search' ? 'Search messages' : 'Pinned messages');
        this.title.textContent = mode === 'pins' ? 'Pinned messages' : '';
        this.title.hidden = mode !== 'pins';
        this.input.hidden = mode !== 'search';
        for (const [id, button] of Object.entries(this.buttons)) button.setAttribute?.('aria-pressed', id === mode ? 'true' : 'false');
        this.refresh();
        (mode === 'search' ? this.input : this.panel.querySelector?.('.webmeet-chat-panel-close'))?.focus?.();
    }

    close({ restoreFocus = false } = {}) {
        const previous = this.mode;
        this.mode = '';
        this.panel.hidden = true;
        for (const button of Object.values(this.buttons)) button.setAttribute?.('aria-pressed', 'false');
        if (restoreFocus && previous) this.buttons[previous === 'search' ? 'search' : 'pins']?.focus?.();
    }

    /** Called with the entries the feed shows (`visible`) and the whole loaded chat (`all`) after each render. */
    update(visible, all) {
        this.entries = visible;
        this.pinnedSource = all;
        const count = pinnedEntries(all).length;
        this.pinCount.hidden = count === 0;
        this.pinCount.textContent = String(count);
        this.buttons.pins.title = count ? `Pinned messages (${count})` : 'Pinned messages';
        if (this.mode) this.refresh();
    }

    refresh() {
        let key;
        let results = null;
        if (this.mode === 'pins') {
            key = `pins|${pinnedEntries(this.pinnedSource).map((entry) => `${entry.id}:${entry.pinnedAt}:${entry.message}`).join('|')}`;
        } else if (this.mode === 'search') {
            results = searchMessages(this.entries, this.input.value);
            key = `search|${this.input.value}|${results.map((entry) => `${entry.id}:${entry.message}`).join('|')}`;
        } else {
            return;
        }
        if (key === this.renderedKey) return;
        this.renderedKey = key;
        if (results) renderSearchResults(this.list, results, this.input.value, this.onJump, this.doc);
        else renderPinnedList(this.list, this.pinnedSource, this.onJump, this.doc);
    }

    /** A different room: close the panel and forget the query. */
    reset() {
        this.close();
        this.input.value = '';
        this.renderedKey = '';
    }
}
