// Small DOM stand-in for the chat UI tests: enough of Node, events and simple selectors.

function parseSelector(selector) {
    const parts = [];
    const pattern = /(#[\w-]+)|(\.[\w-]+)|(\[([\w-]+)(?:="([^"]*)")?\])|([a-z][\w-]*)/gi;
    let match;
    while ((match = pattern.exec(selector))) {
        if (match[1]) parts.push({ id: match[1].slice(1) });
        else if (match[2]) parts.push({ cls: match[2].slice(1) });
        else if (match[3]) parts.push({ attr: match[4], value: match[5] });
        else parts.push({ tag: match[6].toLowerCase() });
    }
    return parts;
}

export function createDom() {
    const doc = { activeElement: null, listeners: new Map() };
    class Node {
        constructor(tag) {
            this.tag = String(tag).toLowerCase();
            this.childNodes = [];
            this.parentNode = null;
            this.ownerDocument = doc;
            this.className = '';
            this.attributes = {};
            this.dataset = {};
            this.listeners = new Map();
            this.hidden = false;
            this.disabled = false;
            this.value = '';
            this.style = {};
            this._text = '';
            const owner = this;
            this.classList = {
                contains: (name) => owner.className.split(/\s+/).includes(name),
                add: (name) => { if (!owner.classList.contains(name)) owner.className = `${owner.className} ${name}`.trim(); },
                remove: (name) => { owner.className = owner.className.split(/\s+/).filter((item) => item && item !== name).join(' '); },
                toggle: (name, on) => { if (on === undefined ? !owner.classList.contains(name) : on) owner.classList.add(name); else owner.classList.remove(name); }
            };
        }
        get textContent() { return this._text + this.childNodes.map((child) => child.textContent).join(''); }
        set textContent(value) { this.childNodes.slice().forEach((child) => child.remove()); this._text = String(value); }
        get nextSibling() {
            if (!this.parentNode) return null;
            return this.parentNode.childNodes[this.parentNode.childNodes.indexOf(this) + 1] || null;
        }
        get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === doc.body; }
        setAttribute(name, value) { this.attributes[name] = String(value); }
        getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
        append(node) { this.insertBefore(node, null); }
        insertBefore(node, before) {
            node.remove();
            const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
            this.childNodes.splice(index < 0 ? this.childNodes.length : index, 0, node);
            node.parentNode = this;
        }
        remove() {
            if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
            this.parentNode = null;
        }
        contains(node) { return node === this || this.childNodes.some((child) => child.contains(node)); }
        matches(selector) {
            return parseSelector(selector).every((part) => {
                if (part.id) return this.attributes.id === part.id || this.id === part.id;
                if (part.cls) return this.classList.contains(part.cls);
                if (part.attr) return part.value === undefined ? part.attr in this.attributes : this.attributes[part.attr] === part.value;
                return this.tag === part.tag;
            });
        }
        closest(selector) {
            for (let node = this; node; node = node.parentNode) if (node.matches?.(selector)) return node;
            return null;
        }
        querySelectorAll(selector) {
            const found = [];
            const walk = (node) => node.childNodes.forEach((child) => { if (child.matches(selector)) found.push(child); walk(child); });
            walk(this);
            return found;
        }
        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
        addEventListener(type, handler) { this.listeners.set(type, [...(this.listeners.get(type) || []), handler]); }
        removeEventListener(type, handler) { this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== handler)); }
        focus() { doc.activeElement = this; }
        scrollIntoView() { this.scrolled = (this.scrolled || 0) + 1; }
        /** Bubbles a synthetic event from this node to the root. */
        dispatch(type, init = {}) {
            const event = { type, target: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
            for (let node = this; node && !event.stopped; node = node.parentNode) {
                (node.listeners.get(type) || []).forEach((handler) => handler(event));
            }
            return event;
        }
    }
    doc.createElement = (tag) => new Node(tag);
    doc.createTextNode = (value) => Object.assign(new Node('#text'), { _text: String(value) });
    doc.getSelection = () => null;
    doc.addEventListener = (type, handler) => doc.listeners.set(type, [...(doc.listeners.get(type) || []), handler]);
    doc.removeEventListener = (type, handler) => doc.listeners.set(type, (doc.listeners.get(type) || []).filter((item) => item !== handler));
    doc.body = new Node('body');
    return { doc, Node };
}

/** Installs a fresh DOM as globalThis.document for one test. */
export function installDom(t) {
    const dom = createDom();
    const original = globalThis.document;
    globalThis.document = dom.doc;
    t.after(() => { globalThis.document = original; });
    return dom;
}

/** Message template shaped like the dashboard's chat-entry template. */
export function messageTemplateOwner(dom) {
    const build = () => {
        const { doc } = dom;
        const item = doc.createElement('div');
        item.className = 'webmeet-feed-item';
        const entry = doc.createElement('div');
        entry.className = 'webmeet-chat-entry';
        const avatar = doc.createElement('span');
        avatar.className = 'webmeet-chat-avatar';
        avatar.setAttribute('data-role', 'chat-avatar');
        entry.append(avatar);
        const content = doc.createElement('div');
        content.className = 'webmeet-chat-message-content';
        const meta = doc.createElement('div');
        meta.className = 'webmeet-chat-meta';
        for (const [role, cls] of [['chat-author', 'webmeet-chat-author'], ['chat-event-status', 'webmeet-chat-event-status'], ['chat-time', 'webmeet-chat-time']]) {
            const node = doc.createElement('span');
            node.className = cls;
            node.setAttribute('data-role', role);
            meta.append(node);
        }
        const text = doc.createElement('div');
        text.className = 'webmeet-chat-text';
        text.setAttribute('data-role', 'chat-text');
        content.append(meta);
        content.append(text);
        entry.append(content);
        item.append(entry);
        return item;
    };
    return { element: { querySelector: () => ({ content: { cloneNode: () => ({ querySelector: () => build() }) } }) } };
}
