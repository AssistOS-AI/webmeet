import test from 'node:test';
import assert from 'node:assert/strict';

import { ChatComponent } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-component.js';

// Minimal DOM-like tree with capture and bubble phases and stopPropagation.
function node(name, parent = null) {
    const listeners = [];
    const self = {
        name,
        parent,
        listeners,
        addEventListener(type, fn, options) {
            const capture = options === true || options?.capture === true;
            listeners.push({ type, fn, capture });
        },
        removeEventListener(type, fn, options) {
            const capture = options === true || options?.capture === true;
            const index = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
            if (index >= 0) listeners.splice(index, 1);
        },
        dispatch(type, init = {}) {
            const path = [];
            for (let cursor = self; cursor; cursor = cursor.parent) path.unshift(cursor);
            let stopped = false;
            const event = {
                type,
                target: self,
                defaultPrevented: false,
                preventDefault() { event.defaultPrevented = true; },
                stopPropagation() { stopped = true; },
                ...init
            };
            for (const current of path) {
                if (stopped) break;
                current.listeners.filter((l) => l.type === type && l.capture).forEach((l) => l.fn(event));
            }
            for (const current of [...path].reverse()) {
                if (stopped) break;
                current.listeners.filter((l) => l.type === type && !l.capture).forEach((l) => l.fn(event));
            }
            return event;
        }
    };
    return self;
}

function makeOverlay() {
    const label = { textContent: '' };
    return {
        hidden: true,
        attrs: {},
        label,
        setAttribute(name, value) { this.attrs[name] = value; },
        querySelector: (selector) => (selector === '[data-role="drop-label"]' ? label : null)
    };
}

function setup({ guest = false, joined = true } = {}) {
    const root = node('root');
    const stage = node('stage', root);
    const list = node('chat-list', root);
    const header = node('chat-header', root);
    const board = node('board', root);
    const overlay = makeOverlay();
    const windowTarget = node('window');
    const errors = [];
    const calls = [];
    const component = new ChatComponent({
        isGuestSession: () => guest,
        getState: () => ({ chat: [] }),
        getSelectedMeeting: () => ({ id: 'room-1', title: 'Design sync' }),
        getSession: () => (joined ? { participantIdentity: 'p-1' } : null),
        getActiveBoardId: () => 'board-1',
        setError: (message) => errors.push(message),
        runTool: async (name, args) => { calls.push({ name, args }); return {}; }
    });
    const batches = [];
    const timers = { pending: new Map(), next: 1 };
    const setTimer = (fn) => { const id = timers.next++; timers.pending.set(id, fn); return id; };
    const clearTimer = (id) => { timers.pending.delete(id); };
    const fireTimers = () => { const fns = [...timers.pending.values()]; timers.pending.clear(); fns.forEach((fn) => fn()); };
    // Dropped files are staged in the upload tray; sending publishes them (see chat-composer.test.mjs).
    component.addToUploadTray = (files) => { batches.push(files.map((file) => file.name)); };
    component.attachRootFileDrop({ root, getOverlay: () => overlay, windowTarget, setTimer, clearTimer });
    return { timers, fireTimers, root, stage, list, header, board, overlay, windowTarget, errors, calls, batches, component };
}

const files = (...names) => ({ types: ['Files'], files: names.map((name) => ({ name })) });

test('drop on the participant stage publishes every file in order', () => {
    const { stage, batches } = setup();
    const event = stage.dispatch('drop', { dataTransfer: files('a.png', 'b.pdf') });
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(batches, [['a.png', 'b.pdf']]);
});

test('drop on chat list and chat header each publish once', () => {
    const { list, header, batches } = setup();
    list.dispatch('drop', { dataTransfer: files('one.png') });
    header.dispatch('drop', { dataTransfer: files('two.png') });
    assert.deepEqual(batches, [['one.png'], ['two.png']]);
});

test('drop on the Blackboard board is consumed by the board, not published by the chat root', () => {
    const { board, root, overlay, batches } = setup();
    const boardBatches = [];
    board.addEventListener('drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        boardBatches.push(event.dataTransfer.files.map((file) => file.name));
    });
    const dataTransfer = files('diagram.png');
    root.dispatch('dragenter', { dataTransfer });
    assert.equal(overlay.hidden, false);
    board.dispatch('drop', { dataTransfer });
    assert.deepEqual(boardBatches, [['diagram.png']]);
    assert.deepEqual(batches, []);
    assert.equal(overlay.hidden, true, 'capture-phase reset hides the overlay although the board consumed the drop');
});

test('guest drop is cancelled, shows a message and uploads nothing', async () => {
    const previousFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = async () => { fetched += 1; return { ok: false, status: 403, text: async () => '' }; };
    try {
        const { stage, errors, batches, calls, component } = setup({ guest: true });
        component.addToUploadTray = ComponentProtoStage(component);
        const event = stage.dispatch('drop', { dataTransfer: files('secret.png') });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(event.defaultPrevented, true);
        assert.equal(fetched, 0);
        assert.deepEqual(calls, []);
        assert.deepEqual(batches, []);
        assert.deepEqual(errors, ["Guests can't share files"]);
    } finally {
        globalThis.fetch = previousFetch;
    }
});

test('guest overlay text differs from the not-joined text', () => {
    const guest = setup({ guest: true });
    guest.root.dispatch('dragenter', { dataTransfer: files('x.png') });
    assert.equal(guest.overlay.label.textContent, "Guests can't share files");
    const anon = setup({ joined: false });
    anon.root.dispatch('dragenter', { dataTransfer: files('x.png') });
    assert.equal(anon.overlay.label.textContent, 'Join the room to share files');
});

test('overlay hides after dragover silence when an entered child is removed mid-drag', () => {
    const { root, stage, overlay, fireTimers, timers } = setup();
    const dataTransfer = files('x.png');
    root.dispatch('dragenter', { dataTransfer });
    stage.dispatch('dragenter', { dataTransfer });
    stage.dispatch('dragover', { dataTransfer });
    // stage is re-rendered away: its dragleave never reaches the root
    assert.equal(overlay.hidden, false);
    assert.equal(timers.pending.size, 1, 'each dragover re-arms a single timer');
    fireTimers();
    assert.equal(overlay.hidden, true);
    // a later drag starts clean (depth was reset)
    root.dispatch('dragenter', { dataTransfer });
    root.dispatch('dragleave', { dataTransfer });
    assert.equal(overlay.hidden, true);
});

test('dragover after a mid-drag blur re-shows the overlay and a later dragleave hides it', () => {
    const { root, overlay, windowTarget } = setup();
    const dataTransfer = files('x.png');
    root.dispatch('dragenter', { dataTransfer });
    windowTarget.dispatch('blur');
    root.dispatch('dragover', { dataTransfer });
    assert.equal(overlay.hidden, false);
    root.dispatch('dragleave', { dataTransfer });
    assert.equal(overlay.hidden, true);
});

test('internal drags are ignored by the root until dragend or drop', () => {
    const { root, stage, overlay, batches } = setup();
    const dataTransfer = files('chat-image.png');
    stage.dispatch('dragstart', { dataTransfer });
    const enter = root.dispatch('dragenter', { dataTransfer });
    assert.equal(overlay.hidden, true);
    assert.equal(enter.defaultPrevented, false);
    const drop = stage.dispatch('drop', { dataTransfer });
    assert.equal(drop.defaultPrevented, false);
    assert.deepEqual(batches, []);
    // internal flag is cleared by the drop: an OS file drop now publishes
    stage.dispatch('drop', { dataTransfer: files('real.png') });
    assert.deepEqual(batches, [['real.png']]);
    // dragend clears it too
    stage.dispatch('dragstart', { dataTransfer });
    stage.dispatch('dragend', { dataTransfer });
    stage.dispatch('drop', { dataTransfer: files('again.png') });
    assert.deepEqual(batches, [['real.png'], ['again.png']]);
});

test('internal drag consumed by the board does not block its handler', () => {
    const { board, stage, batches } = setup();
    let boardSaw = 0;
    board.addEventListener('drop', (event) => { boardSaw += 1; event.stopPropagation(); });
    stage.dispatch('dragstart', { dataTransfer: files('w.png') });
    board.dispatch('drop', { dataTransfer: files('w.png') });
    assert.equal(boardSaw, 1);
    assert.deepEqual(batches, []);
});

test('drop before joining the room is cancelled with the same message', () => {
    const { stage, errors, batches } = setup({ joined: false });
    const event = stage.dispatch('drop', { dataTransfer: files('early.png') });
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(batches, []);
    assert.deepEqual(errors, ['Join the room to share files']);
});

test('overlay survives child dragenter/dragleave and hides when leaving the root', () => {
    const { root, stage, overlay } = setup();
    const dataTransfer = files('x.png');
    root.dispatch('dragenter', { dataTransfer });
    assert.equal(overlay.hidden, false);
    assert.equal(overlay.label.textContent, 'Drop files to share in Design sync');
    stage.dispatch('dragenter', { dataTransfer });
    root.dispatch('dragleave', { dataTransfer });
    assert.equal(overlay.hidden, false, 'leaving the previous element while entering a child keeps the overlay');
    stage.dispatch('dragleave', { dataTransfer });
    assert.equal(overlay.hidden, true);
    assert.equal(overlay.attrs['aria-hidden'], 'true');
});

test('overlay resets on window blur and Escape', () => {
    const { root, overlay, windowTarget } = setup();
    const dataTransfer = files('x.png');
    root.dispatch('dragenter', { dataTransfer });
    windowTarget.dispatch('blur');
    assert.equal(overlay.hidden, true);
    root.dispatch('dragenter', { dataTransfer });
    windowTarget.dispatch('keydown', { key: 'a' });
    assert.equal(overlay.hidden, false);
    windowTarget.dispatch('keydown', { key: 'Escape' });
    assert.equal(overlay.hidden, true);
});

test('drags without files show no overlay and publish nothing', () => {
    const { root, stage, overlay, batches } = setup();
    const text = { types: ['text/plain'], items: [{ kind: 'string' }], files: [] };
    const enter = root.dispatch('dragenter', { dataTransfer: text });
    stage.dispatch('dragover', { dataTransfer: text });
    const drop = stage.dispatch('drop', { dataTransfer: text });
    assert.equal(overlay.hidden, true);
    assert.equal(enter.defaultPrevented, false);
    assert.equal(drop.defaultPrevented, false);
    assert.deepEqual(batches, []);
});

test('destroy removes every root and window listener', () => {
    const { root, windowTarget, component } = setup();
    component.destroy();
    assert.equal(root.listeners.length, 0);
    assert.equal(windowTarget.listeners.length, 0);
});

function ComponentProtoStage(component) {
    return ChatComponent.prototype.addToUploadTray.bind(component);
}
