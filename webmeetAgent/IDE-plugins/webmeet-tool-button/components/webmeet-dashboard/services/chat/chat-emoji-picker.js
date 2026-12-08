import { EMOJI_CATEGORIES } from './chat-emoji-data.js';
import { getRecentEmoji, recordRecentEmoji, searchEmoji } from './chat-emoji-search.js';
import { isReactableEmoji } from './chat-reactions.js';

const SEARCH_LIMIT = 48;
const POPOVER_WIDTH = 300;
const POPOVER_HEIGHT = 320;

function safeStorage() {
    try { return globalThis.localStorage || null; } catch (_) { return null; }
}

/**
 * Minimal emoji picker: a search box, category sections and a recent row. By default only
 * emoji the server accepts as a reaction are offered; the composer passes `accepts` to offer
 * every emoji. The popover lives in `host`, never inside a message node, because a reload
 * rebuilds message nodes.
 */
export class ChatEmojiPicker {
    constructor({ host, storage, document: doc = globalThis.document, accepts = isReactableEmoji } = {}) {
        this.accepts = typeof accepts === 'function' ? accepts : isReactableEmoji;
        this.host = host || doc?.body || null;
        this.storage = storage === undefined ? safeStorage() : storage;
        this.document = doc;
        this.popover = null;
        this.anchor = null;
        this.onPick = null;
        this.grid = null;
        this.search = null;
        this.outsideHandler = null;
    }

    get isOpen() {
        return Boolean(this.popover);
    }

    open(anchor, onPick) {
        this.close();
        if (!this.host) return false;
        const doc = this.document;
        this.anchor = anchor || null;
        this.onPick = onPick;
        const popover = doc.createElement('div');
        popover.className = 'webmeet-emoji-picker';
        popover.setAttribute?.('role', 'dialog');
        popover.setAttribute?.('aria-label', 'Choose an emoji');
        const search = doc.createElement('input');
        search.type = 'search';
        search.className = 'webmeet-emoji-picker-search';
        search.placeholder = 'Search emoji';
        search.setAttribute?.('aria-label', 'Search emoji');
        search.addEventListener?.('input', () => this.renderGrid());
        search.addEventListener?.('keydown', (event) => this.handleKeydown(event));
        const tabs = doc.createElement('div');
        tabs.className = 'webmeet-emoji-picker-tabs';
        for (const category of EMOJI_CATEGORIES) {
            const tab = doc.createElement('button');
            tab.type = 'button';
            tab.className = 'webmeet-emoji-picker-tab';
            tab.textContent = category.icon;
            tab.title = category.label;
            tab.setAttribute?.('aria-label', category.label);
            tab.setAttribute?.('data-emoji-category', category.id);
            tabs.append(tab);
        }
        const grid = doc.createElement('div');
        grid.className = 'webmeet-emoji-picker-grid';
        const select = (event) => {
            const button = event.target?.closest?.('[data-emoji]');
            if (button) this.pick(button.getAttribute('data-emoji'));
        };
        grid.addEventListener?.('click', select);
        tabs.addEventListener?.('click', (event) => {
            const tab = event.target?.closest?.('[data-emoji-category]');
            if (!tab) return;
            if (this.search) this.search.value = '';
            this.renderGrid();
            this.grid.querySelector?.(`[data-section="${tab.getAttribute('data-emoji-category')}"]`)?.scrollIntoView?.({ block: 'start' });
        });
        popover.append(search);
        popover.append(tabs);
        popover.append(grid);
        popover.addEventListener?.('keydown', (event) => this.handleKeydown(event));
        this.popover = popover;
        this.grid = grid;
        this.search = search;
        this.renderGrid();
        this.host.append(popover);
        this.position();
        this.outsideHandler = (event) => {
            const target = event.target;
            if (popover.contains?.(target) || this.anchor?.contains?.(target)) return;
            this.close();
        };
        doc.addEventListener?.('pointerdown', this.outsideHandler, true);
        search.focus?.();
        return true;
    }

    handleKeydown(event) {
        if (event.key !== 'Escape') return;
        event.preventDefault?.();
        event.stopPropagation?.();
        const anchor = this.anchor;
        this.close();
        if (anchor?.isConnected !== false) anchor?.focus?.();
    }

    position() {
        const anchorRect = this.anchor?.getBoundingClientRect?.();
        const view = globalThis.window;
        if (!anchorRect || !view || !this.popover?.style) return;
        const width = Math.min(POPOVER_WIDTH, view.innerWidth - 16);
        const spaceBelow = view.innerHeight - anchorRect.bottom;
        const top = spaceBelow >= POPOVER_HEIGHT || anchorRect.top < POPOVER_HEIGHT
            ? Math.min(anchorRect.bottom + 6, Math.max(8, view.innerHeight - POPOVER_HEIGHT - 8))
            : anchorRect.top - POPOVER_HEIGHT - 6;
        const left = Math.max(8, Math.min(anchorRect.left, view.innerWidth - width - 8));
        Object.assign(this.popover.style, { position: 'fixed', top: `${Math.round(top)}px`, left: `${Math.round(left)}px`, width: `${width}px` });
    }

    renderGrid() {
        const grid = this.grid;
        if (!grid) return;
        while (grid.childNodes.length) grid.childNodes[grid.childNodes.length - 1].remove();
        const query = String(this.search?.value || '').trim();
        if (query) {
            const found = searchEmoji(query, { limit: SEARCH_LIMIT }).filter((entry) => this.accepts(entry.char));
            if (!found.length) {
                const empty = this.document.createElement('div');
                empty.className = 'webmeet-emoji-picker-empty';
                empty.textContent = 'No emoji found';
                grid.append(empty);
                return;
            }
            grid.append(this.buildSection('results', '', found.map((entry) => ({ char: entry.char, name: entry.name }))));
            return;
        }
        const recent = getRecentEmoji(this.storage).filter((char) => this.accepts(char));
        if (recent.length) grid.append(this.buildSection('recent', 'Recent', recent.map((char) => ({ char, name: '' }))));
        for (const category of EMOJI_CATEGORIES) {
            const items = category.emojis.filter((entry) => this.accepts(entry.char));
            if (items.length) grid.append(this.buildSection(category.id, category.label, items));
        }
    }

    buildSection(id, label, items) {
        const doc = this.document;
        const section = doc.createElement('section');
        section.className = 'webmeet-emoji-picker-section';
        section.setAttribute?.('data-section', id);
        if (label) {
            const heading = doc.createElement('div');
            heading.className = 'webmeet-emoji-picker-heading';
            heading.textContent = label;
            section.append(heading);
        }
        const row = doc.createElement('div');
        row.className = 'webmeet-emoji-picker-row';
        for (const item of items) {
            const button = doc.createElement('button');
            button.type = 'button';
            button.className = 'webmeet-emoji-picker-item';
            button.textContent = item.char;
            if (item.name) button.title = `:${item.name}:`;
            button.setAttribute?.('aria-label', item.name || item.char);
            button.setAttribute?.('data-emoji', item.char);
            row.append(button);
        }
        section.append(row);
        return section;
    }

    pick(char) {
        if (!this.accepts(char)) return;
        recordRecentEmoji(this.storage, char);
        const onPick = this.onPick;
        this.close();
        onPick?.(char);
    }

    close() {
        if (this.outsideHandler) this.document?.removeEventListener?.('pointerdown', this.outsideHandler, true);
        this.outsideHandler = null;
        this.popover?.remove();
        this.popover = null;
        this.grid = null;
        this.search = null;
        this.anchor = null;
        this.onPick = null;
    }
}
