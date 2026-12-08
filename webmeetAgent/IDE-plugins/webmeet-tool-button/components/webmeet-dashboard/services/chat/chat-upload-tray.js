// Files waiting above the composer. Nothing is uploaded from here: the chat component sends
// the staged files, in order, when the viewer sends. Image previews are object URLs, revoked
// as soon as an item leaves the tray.

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export function formatFileSize(bytes) {
    const size = Number(bytes);
    if (!Number.isFinite(size) || size < 0) return '';
    if (size < 1024) return `${Math.round(size)} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImage(file) {
    return /^image\/(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(String(file?.type || ''));
}

function extensionOf(name) {
    const match = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || ''));
    return match ? match[1].toUpperCase() : 'FILE';
}

export class ChatUploadTray {
    constructor({
        maxBytes = MAX_UPLOAD_BYTES,
        createObjectURL = (file) => globalThis.URL?.createObjectURL?.(file) || '',
        revokeObjectURL = (url) => globalThis.URL?.revokeObjectURL?.(url),
        onChange = () => {}
    } = {}) {
        this.maxBytes = maxBytes;
        this.createObjectURL = createObjectURL;
        this.revokeObjectURL = revokeObjectURL;
        this.onChange = onChange;
        this.items = [];
        this.host = null;
        this.sequence = 0;
    }

    get size() {
        return this.items.length;
    }

    get isEmpty() {
        return this.items.length === 0;
    }

    get files() {
        return this.items.map((item) => item.file);
    }

    /** The tray survives a re-render of the dashboard: only the host element changes. */
    setHost(host) {
        this.host = host || null;
        this.render();
    }

    /**
     * Stages the files that fit the size limit; `caption` is kept on each staged item. Returns the staged items and the names of
     * the files that were refused.
     */
    add(files = [], { caption = '' } = {}) {
        const added = [];
        const rejected = [];
        for (const file of Array.from(files || []).filter(Boolean)) {
            if (Number(file.size || 0) > this.maxBytes) {
                rejected.push(String(file.name || 'file'));
                continue;
            }
            this.sequence += 1;
            let url = '';
            if (isImage(file)) {
                try { url = this.createObjectURL(file) || ''; } catch (_) { url = ''; }
            }
            // A caption that came back with a failed upload rides on its item to the next send.
            const item = { id: `upload-${this.sequence}`, file, url, caption: String(caption || '') };
            this.items.push(item);
            added.push(item);
        }
        if (added.length) this.changed();
        return { added, rejected };
    }

    remove(id) {
        const index = this.items.findIndex((item) => item.id === id);
        if (index < 0) return false;
        const [item] = this.items.splice(index, 1);
        this.release(item);
        this.changed();
        return true;
    }

    /** Empties the tray; the files themselves are the caller's after `files` was read. */
    clear() {
        if (!this.items.length) return false;
        this.items.splice(0).forEach((item) => this.release(item));
        this.changed();
        return true;
    }

    release(item) {
        if (!item?.url) return;
        try { this.revokeObjectURL(item.url); } catch (_) { /* Nothing left to release. */ }
        item.url = '';
    }

    changed() {
        this.render();
        this.onChange(this);
    }

    render() {
        const host = this.host;
        if (!host) return;
        const doc = host.ownerDocument || globalThis.document;
        while (host.childNodes?.length) host.childNodes[host.childNodes.length - 1].remove();
        host.hidden = this.items.length === 0;
        if (!this.items.length || !doc) return;
        for (const item of this.items) host.append(this.buildItem(doc, item));
        const send = doc.createElement('button');
        send.type = 'button';
        send.className = 'webmeet-chat-upload-send';
        send.setAttribute('data-local-action', 'sendChat');
        send.textContent = this.items.length === 1 ? 'Send file' : `Send ${this.items.length} files`;
        host.append(send);
    }

    buildItem(doc, item) {
        const root = doc.createElement('div');
        root.className = 'webmeet-chat-upload-item';
        root.setAttribute('data-upload-id', item.id);
        if (item.url) {
            const image = doc.createElement('img');
            image.className = 'webmeet-chat-upload-thumb';
            image.setAttribute('alt', '');
            image.setAttribute('src', item.url);
            root.append(image);
        } else {
            const icon = doc.createElement('span');
            icon.className = 'webmeet-chat-upload-icon';
            icon.textContent = extensionOf(item.file.name);
            root.append(icon);
        }
        const details = doc.createElement('span');
        details.className = 'webmeet-chat-upload-details';
        const name = doc.createElement('span');
        name.className = 'webmeet-chat-upload-name';
        name.textContent = String(item.file.name || 'file');
        const size = doc.createElement('span');
        size.className = 'webmeet-chat-upload-size';
        size.textContent = formatFileSize(item.file.size);
        details.append(name);
        details.append(size);
        if (item.caption) {
            const caption = doc.createElement('span');
            caption.className = 'webmeet-chat-upload-caption';
            caption.textContent = item.caption;
            details.append(caption);
        }
        root.append(details);
        const remove = doc.createElement('button');
        remove.type = 'button';
        remove.className = 'webmeet-chat-upload-remove';
        remove.setAttribute('data-local-action', 'removeChatUpload');
        remove.setAttribute('data-upload-id', item.id);
        remove.setAttribute('aria-label', `Remove ${item.file.name || 'file'}`);
        remove.title = 'Remove';
        remove.textContent = '×';
        root.append(remove);
        return root;
    }

    destroy() {
        this.items.splice(0).forEach((item) => this.release(item));
        if (this.host) {
            while (this.host.childNodes?.length) this.host.childNodes[this.host.childNodes.length - 1].remove();
            this.host.hidden = true;
        }
        this.host = null;
    }
}
