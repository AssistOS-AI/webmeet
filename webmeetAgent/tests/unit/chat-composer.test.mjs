import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

import { installDom } from './chat-dom-fixture.mjs';
import {
    COMPOSER_MAX_LINES,
    computeComposerLayout,
    fitComposerHeight,
    insertTextAtCaret,
    replaceShortcodesOutsideCode,
    splitCodeSegments
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-composer-text.js';
import { ChatDrafts, draftKey } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-drafts.js';
import {
    ChatUploadTray,
    MAX_UPLOAD_BYTES,
    formatFileSize
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-upload-tray.js';
import { ChatComposerController } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-composer-controller.js';
import { ChatEmojiPicker } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-emoji-picker.js';
import { ChatComponent } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-component.js';
import { handleComposerActionKey } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/chat-composer-keys.js';

function fakeInput(value = '') {
    const listeners = new Map();
    return {
        value,
        selectionStart: value.length,
        selectionEnd: value.length,
        scrollHeight: 20,
        style: {},
        listeners,
        addEventListener(type, handler) { listeners.set(type, [...(listeners.get(type) || []), handler]); },
        removeEventListener(type, handler) { listeners.set(type, (listeners.get(type) || []).filter((item) => item !== handler)); },
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
        focus() { this.focused = true; },
        type(text) { this.value = text; this.selectionStart = this.selectionEnd = text.length; (listeners.get('input') || []).forEach((handler) => handler({})); }
    };
}

function memoryStorage() {
    const store = new Map();
    return {
        store,
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => { store.set(key, String(value)); },
        removeItem: (key) => { store.delete(key); }
    };
}

function manualTimers() {
    const pending = new Map();
    let next = 1;
    return {
        pending,
        setTimer: (fn) => { pending.set(next, fn); return next++; },
        clearTimer: (id) => { pending.delete(id); },
        fire() { const fns = [...pending.values()]; pending.clear(); fns.forEach((fn) => fn()); }
    };
}

// --- emoji at the caret -------------------------------------------------------

test('insertTextAtCaret inserts at the caret, replaces a selection and moves the caret after the text', () => {
    const input = fakeInput('hello world');
    input.selectionStart = input.selectionEnd = 5;
    assert.deepEqual(insertTextAtCaret(input, '😄'), { value: 'hello😄 world', cursor: 7 });
    assert.equal(input.value, 'hello😄 world');
    assert.equal(input.selectionStart, 7);
    input.selectionStart = 5;
    input.selectionEnd = 7;
    insertTextAtCaret(input, '👍');
    assert.equal(input.value, 'hello👍 world', 'the selected emoji is replaced');
    const empty = fakeInput('');
    insertTextAtCaret(empty, '🎉');
    assert.equal(empty.value, '🎉');
});

test('the emoji button opens the picker, inserts the pick at the caret and records it as recent', (t) => {
    const dom = installDom(t);
    const store = memoryStorage();
    const input = fakeInput('ab cd');
    input.selectionStart = input.selectionEnd = 2;
    const anchor = dom.doc.createElement('button');
    dom.doc.body.append(anchor);
    const changes = [];
    let typing = 0;
    const composer = new ChatComposerController({
        getElements: () => ({ chatInput: input, chatEmojiButton: anchor, popoverHost: dom.doc.body }),
        afterValueChange: () => changes.push(input.value),
        notifyTyping: () => { typing += 1; },
        drafts: new ChatDrafts({ storage: memoryStorage() }),
        createPicker: (options) => new ChatEmojiPicker({ ...options, storage: store, document: dom.doc })
    });
    assert.equal(composer.toggleEmojiPicker(), true);
    assert.equal(composer.isPickerOpen, true);
    const grid = composer.picker.popover.querySelector('.webmeet-emoji-picker-grid');
    const offered = composer.picker.popover.querySelectorAll('[data-emoji]').map((button) => button.getAttribute('data-emoji'));
    assert.ok(offered.includes('1️⃣'), 'the composer offers every emoji, including keycaps the server refuses as reactions');
    composer.picker.search.value = 'smile';
    composer.picker.renderGrid();
    const found = composer.picker.popover.querySelectorAll('[data-emoji]');
    grid.dispatch('click', { target: found[0] });
    assert.equal(input.value, `ab${found[0].getAttribute('data-emoji')} cd`);
    assert.equal(input.selectionStart, 2 + found[0].getAttribute('data-emoji').length);
    assert.equal(composer.isPickerOpen, false);
    assert.equal(typing, 1);
    assert.equal(changes.at(-1), input.value);
    assert.deepEqual(JSON.parse(store.getItem('webmeet.chat.recentEmoji')), [found[0].getAttribute('data-emoji')]);
    // A second click on the button while it is open closes it.
    composer.toggleEmojiPicker();
    assert.equal(composer.toggleEmojiPicker(), false);
    assert.equal(composer.isPickerOpen, false);
});

// --- shortcodes on send -------------------------------------------------------

test('replaceShortcodes on send rewrites complete :name: tokens and leaves code alone', () => {
    assert.equal(replaceShortcodesOutsideCode('hi :smile: and :nope: and :thumbsup:'), 'hi 😄 and :nope: and 👍');
    assert.equal(replaceShortcodesOutsideCode('use `:smile:` here :smile:'), 'use `:smile:` here 😄');
    assert.equal(replaceShortcodesOutsideCode('```\n:smile:\n```\n:smile:'), '```\n:smile:\n```\n😄');
    assert.equal(replaceShortcodesOutsideCode(':smile: ``a ` :smile:`` :smile:'), '😄 ``a ` :smile:`` 😄');
    assert.equal(replaceShortcodesOutsideCode('unclosed ` :smile:'), 'unclosed ` 😄', 'a lone backtick is not code');
    assert.equal(replaceShortcodesOutsideCode('no colons'), 'no colons');
});

test('shortcodes inside URLs, identifiers and glued tokens are not rewritten', () => {
    assert.equal(replaceShortcodesOutsideCode('https://h.example/a:fire:b'), 'https://h.example/a:fire:b');
    assert.equal(replaceShortcodesOutsideCode('see https://h.example/:fire: now'), 'see https://h.example/:fire: now');
    assert.equal(replaceShortcodesOutsideCode('urn:key:1'), 'urn:key:1');
    assert.equal(replaceShortcodesOutsideCode('std::vector:key:'), 'std::vector:key:');
    assert.equal(replaceShortcodesOutsideCode('a:fire:b'), 'a:fire:b');
    assert.equal(replaceShortcodesOutsideCode('(:fire:) "<:smile:>" :fire::tada:!'), '(🔥) "<😄>" 🔥🎉!', 'brackets, quotes, punctuation and adjacent emoji still work');
});

test('code segmentation rebuilds the original text exactly', () => {
    for (const sample of ['a `b` c', '```js\nx :a:\n```\ntail', 'pre\n```\ncode\n```', '``a`` b `c', '```single``` :smile:', '\n```\nx\n```\n']) {
        assert.equal(splitCodeSegments(sample).map((segment) => segment.text).join(''), sample, sample);
    }
});

// --- auto-grow ----------------------------------------------------------------

test('the composer height follows the content up to eight lines and then scrolls', () => {
    const grow = (contentHeight) => computeComposerLayout({ contentHeight, lineHeight: 20, paddingY: 18 });
    assert.equal(COMPOSER_MAX_LINES, 8);
    assert.deepEqual(grow(10), { height: 40, maxHeight: 178, overflow: 'hidden' }, 'never below the single-line height');
    assert.deepEqual(grow(100), { height: 100, maxHeight: 178, overflow: 'hidden' });
    assert.deepEqual(grow(178), { height: 178, maxHeight: 178, overflow: 'hidden' }, 'exactly eight lines still fits');
    assert.deepEqual(grow(400), { height: 178, maxHeight: 178, overflow: 'auto' }, 'more than eight lines scroll');
});

test('typing grows the textarea and its highlight mirror, and sending shrinks them again', () => {
    const input = fakeInput('');
    const mirror = { style: {} };
    const composer = new ChatComposerController({
        getElements: () => ({ chatInput: input }),
        getMirrors: () => [mirror],
        drafts: new ChatDrafts({ storage: memoryStorage() })
    });
    composer.bind({ chatInput: input });
    input.scrollHeight = 90;
    input.type('a\nb\nc\nd');
    assert.equal(input.style.height, '90px');
    assert.equal(mirror.style.height, '90px', 'the overlay that draws the text is resized too');
    input.scrollHeight = 900;
    input.type('x\n'.repeat(30));
    assert.equal(input.style.overflowY, 'auto');
    assert.equal(input.style.maxHeight, mirror.style.maxHeight, 'the cap is the eight-line height, set inline');
    assert.ok(parseInt(input.style.height, 10) <= parseInt(input.style.maxHeight, 10));
    input.scrollHeight = 20;
    composer.clearAfterSend();
    assert.equal(input.value, '');
    assert.equal(input.style.height, '40px', 'the box shrinks after a send');
    assert.equal(input.style.overflowY, 'hidden');
    assert.equal(fitComposerHeight(null), null);
});

test('the box is collapsed to 0px before it is measured, so a textarea with rows=2 can shrink to one line', () => {
    const writes = [];
    let height = '';
    const input = {
        scrollHeight: 20,
        style: {
            get height() { return height; },
            set height(value) { height = value; writes.push(value); }
        }
    };
    const layout = fitComposerHeight(input);
    assert.deepEqual(writes, ['0px', '40px']);
    assert.equal(layout.height, 40);
});

// --- drafts -------------------------------------------------------------------

test('drafts are saved after 300 ms per room, restored on select and removed when empty', () => {
    const timers = manualTimers();
    const storage = memoryStorage();
    const drafts = new ChatDrafts({ storage, ...timers });
    assert.equal(draftKey('room-1'), 'webmeet.chat.draft.room-1');
    drafts.schedule('room-1', 'half a thought');
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), null, 'nothing is written before the debounce');
    drafts.schedule('room-1', 'half a thought, more');
    assert.equal(timers.pending.size, 1, 'each keystroke re-arms one timer');
    timers.fire();
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), 'half a thought, more');
    assert.equal(drafts.load('room-1'), 'half a thought, more');
    assert.equal(drafts.load('room-2'), '');
    drafts.schedule('room-1', '   ');
    timers.fire();
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), null, 'a blank draft is removed');
});

test('a pending save is filed under the room it was typed in, even after a room switch', () => {
    const timers = manualTimers();
    const storage = memoryStorage();
    const drafts = new ChatDrafts({ storage, ...timers });
    drafts.schedule('room-1', 'for room one');
    drafts.schedule('room-2', 'for room two');
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), 'for room one', 'the first save was flushed, not dropped');
    timers.fire();
    assert.equal(storage.getItem('webmeet.chat.draft.room-2'), 'for room two');
});

test('switching rooms parks the draft, restores the other room draft and clears on send', () => {
    const timers = manualTimers();
    const storage = memoryStorage();
    const input = fakeInput('');
    let roomId = 'room-1';
    const composer = new ChatComposerController({
        getElements: () => ({ chatInput: input }),
        getRoomId: () => roomId,
        drafts: new ChatDrafts({ storage, ...timers })
    });
    composer.bind({ chatInput: input });
    input.type('draft one');
    composer.switchRoom('room-2');
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), 'draft one', 'parked at once, without waiting for the timer');
    assert.equal(input.value, '', 'room 2 has no draft');
    input.type('draft two');
    composer.switchRoom('room-1');
    assert.equal(input.value, 'draft one', 'the earlier draft returns when the room is selected again');
    assert.equal(storage.getItem('webmeet.chat.draft.room-2'), 'draft two');
    composer.clearAfterSend();
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), null, 'sending clears the draft');
    assert.equal(input.value, '');
    composer.switchRoom('room-2');
    assert.equal(input.value, 'draft two');
    // A re-render hands over a new textarea: the draft survives it.
    const rebuilt = fakeInput('');
    roomId = 'room-2';
    composer.bind({ chatInput: rebuilt });
    assert.equal(rebuilt.value, 'draft two');
});

test('observeRoomSelection switches the draft on every assignment of the selected room', () => {
    const storage = memoryStorage();
    const input = fakeInput('');
    const state = { selectedMeetingId: 'room-1' };
    const component = new ChatComponent({
        getState: () => state,
        getSelectedMeeting: () => ({ id: state.selectedMeetingId }),
        composerOptions: { drafts: new ChatDrafts({ storage }) }
    });
    component.elements = { chatInput: input };
    component.composer.bind(component.elements);
    component.observeRoomSelection(state);
    input.type('in room one');
    state.selectedMeetingId = 'room-2';
    assert.equal(input.value, '');
    assert.equal(storage.getItem('webmeet.chat.draft.room-1'), 'in room one');
    state.selectedMeetingId = 'room-1';
    assert.equal(input.value, 'in room one');
    assert.equal(state.selectedMeetingId, 'room-1', 'the property still behaves like a plain value');
});

// --- upload tray ----------------------------------------------------------------

function fileOf(name, size = 10, type = 'application/octet-stream') {
    return { name, size, type };
}

test('the tray stages files, previews images with object URLs and revokes them on removal', () => {
    const created = [];
    const revoked = [];
    const tray = new ChatUploadTray({
        createObjectURL: (file) => { created.push(file.name); return `blob:${file.name}`; },
        revokeObjectURL: (url) => revoked.push(url)
    });
    const { added } = tray.add([fileOf('photo.png', 2048, 'image/png'), fileOf('notes.txt', 5, 'text/plain')]);
    assert.deepEqual(added.map((item) => item.file.name), ['photo.png', 'notes.txt']);
    assert.deepEqual(created, ['photo.png'], 'only images get a preview URL');
    assert.equal(tray.size, 2);
    assert.equal(tray.remove(added[0].id), true);
    assert.deepEqual(revoked, ['blob:photo.png']);
    assert.equal(tray.remove(added[0].id), false);
    tray.add([fileOf('b.jpg', 1, 'image/jpeg')]);
    tray.clear();
    assert.deepEqual(revoked, ['blob:photo.png', 'blob:b.jpg']);
    assert.equal(tray.isEmpty, true);
    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(2048), '2.0 KB');
    assert.equal(formatFileSize(3 * 1024 * 1024), '3.0 MB');
});

test('the tray refuses a file over 15 MB and keeps the others', () => {
    const tray = new ChatUploadTray({ createObjectURL: () => '', revokeObjectURL: () => {} });
    const { added, rejected } = tray.add([fileOf('ok.png', MAX_UPLOAD_BYTES), fileOf('huge.mov', MAX_UPLOAD_BYTES + 1), fileOf('after.txt', 3)]);
    assert.deepEqual(added.map((item) => item.file.name), ['ok.png', 'after.txt']);
    assert.deepEqual(rejected, ['huge.mov']);
});

test('the tray renders name, size, thumbnail, a remove button per file and a Send button', (t) => {
    const dom = installDom(t);
    const host = dom.doc.createElement('div');
    dom.doc.body.append(host);
    host.ownerDocument = dom.doc;
    const tray = new ChatUploadTray({ createObjectURL: (file) => `blob:${file.name}`, revokeObjectURL: () => {} });
    tray.setHost(host);
    assert.equal(host.hidden, true, 'an empty tray is hidden');
    const { added } = tray.add([fileOf('shot.png', 2048, 'image/png'), fileOf('report.pdf', 4096, 'application/pdf')]);
    assert.equal(host.hidden, false);
    assert.equal(host.querySelectorAll('.webmeet-chat-upload-item').length, 2);
    assert.equal(host.querySelector('.webmeet-chat-upload-thumb').getAttribute('src'), 'blob:shot.png');
    assert.equal(host.querySelectorAll('.webmeet-chat-upload-icon')[0].textContent, 'PDF');
    assert.deepEqual(host.querySelectorAll('.webmeet-chat-upload-name').map((node) => node.textContent), ['shot.png', 'report.pdf']);
    assert.deepEqual(host.querySelectorAll('.webmeet-chat-upload-size').map((node) => node.textContent), ['2.0 KB', '4.0 KB']);
    const remove = host.querySelectorAll('.webmeet-chat-upload-remove')[0];
    assert.equal(remove.getAttribute('data-local-action'), 'removeChatUpload');
    assert.equal(remove.getAttribute('data-upload-id'), added[0].id);
    assert.equal(host.querySelector('.webmeet-chat-upload-send').getAttribute('data-local-action'), 'sendChat');
    assert.equal(host.querySelector('.webmeet-chat-upload-send').textContent, 'Send 2 files');
    tray.remove(added[0].id);
    assert.equal(host.querySelectorAll('.webmeet-chat-upload-item').length, 1);
    assert.equal(host.querySelector('.webmeet-chat-upload-send').textContent, 'Send file');
    tray.destroy();
    assert.equal(host.hidden, true);
});

// --- component: staging and sending files -----------------------------------------

function uploadFixture({ guest = false, joined = true, runTool } = {}) {
    const state = { chat: [], session: joined ? { participantIdentity: 'p-1', participant: { displayName: 'Ana' } } : null };
    const calls = [];
    const errors = [];
    const removed = [];
    const component = new ChatComponent({
        isGuestSession: () => guest,
        getState: () => state,
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => state.session,
        renderFeedLists: () => {},
        getRoom: () => null,
        getActiveBoardId: () => 'board-1',
        refreshBlackboard: async () => {},
        setError: (message) => errors.push(message),
        runTool: async (name, args) => {
            calls.push({ name, args });
            if (runTool) return runTool(name, args);
            return { message: { id: `chat-${calls.length}`, message: args.caption || 'file' }, blackboard: { revision: 1, widgets: [] } };
        },
        composerOptions: {
            tray: new ChatUploadTray({ createObjectURL: () => 'blob:x', revokeObjectURL: (url) => removed.push(url) }),
            drafts: new ChatDrafts({ storage: memoryStorage() })
        }
    });
    component.elements = { chatInput: fakeInput('') };
    return { component, state, calls, errors, removed };
}

async function withFetch(handler, run) {
    const previous = globalThis.fetch;
    const fetched = [];
    globalThis.fetch = async (url, options) => {
        fetched.push(options.body.name);
        return handler ? handler(options.body.name) : { ok: true, json: async () => ({ id: options.body.name, agent: 'explorer', localPath: `blobs/${options.body.name}` }) };
    };
    try { await run(fetched); } finally { globalThis.fetch = previous; }
}

test('paste, picker and drop stage files in the tray and upload nothing', async () => {
    const f = uploadFixture();
    await withFetch(null, async (fetched) => {
        f.component.addToUploadTray([fileOf('a.png', 5, 'image/png'), fileOf('b.txt', 5)]);
        assert.deepEqual(f.component.composer.tray.files.map((file) => file.name), ['a.png', 'b.txt']);
        assert.deepEqual(fetched, [], 'staging does not upload');
        assert.deepEqual(f.calls, []);
    });
});

test('a file over 15 MB is refused with an error naming it, and guests and non-members cannot stage files', () => {
    const f = uploadFixture();
    f.component.addToUploadTray([fileOf('big-video.mov', MAX_UPLOAD_BYTES + 1), fileOf('small.txt', 1)]);
    assert.deepEqual(f.component.composer.tray.files.map((file) => file.name), ['small.txt']);
    assert.match(f.errors[0], /big-video\.mov/);
    assert.match(f.errors[0], /15 MB/);
    const guest = uploadFixture({ guest: true });
    guest.component.addToUploadTray([fileOf('x.png')]);
    assert.equal(guest.component.composer.tray.isEmpty, true);
    assert.deepEqual(guest.errors, ["Guests can't share files"]);
    const anon = uploadFixture({ joined: false });
    anon.component.addToUploadTray([fileOf('x.png')]);
    assert.equal(anon.component.composer.tray.isEmpty, true);
    assert.deepEqual(anon.errors, ['Join the room to share files']);
});

test('Enter publishes the staged files in order and the caption goes on the first file only', async () => {
    const f = uploadFixture();
    await withFetch(null, async (fetched) => {
        f.component.addToUploadTray([fileOf('first.png', 5, 'image/png'), fileOf('second.pdf', 5), fileOf('third.txt', 5)]);
        f.component.elements.chatInput.value = '  look at :smile: these ';
        await f.component.sendChat();
        assert.deepEqual(fetched, ['first.png', 'second.pdf', 'third.txt'], 'upload order is the tray order');
    });
    assert.deepEqual(f.calls.map((call) => call.name), ['webmeet_attachment_publish', 'webmeet_attachment_publish', 'webmeet_attachment_publish'],
        'the caption is not also sent as a separate chat message');
    assert.equal(f.calls[0].args.caption, 'look at 😄 these');
    assert.equal('caption' in f.calls[1].args, false);
    assert.equal('caption' in f.calls[2].args, false);
    assert.equal(f.component.composer.tray.isEmpty, true, 'the tray is emptied and its preview URLs revoked');
    assert.equal(f.component.elements.chatInput.value, '');
});

test('staged files send with an empty composer; an over-long caption sends nothing', async () => {
    const f = uploadFixture();
    await withFetch(null, async () => {
        f.component.addToUploadTray([fileOf('only.png', 5)]);
        await f.component.sendChat();
    });
    assert.equal(f.calls.length, 1);
    assert.equal('caption' in f.calls[0].args, false);
    const long = uploadFixture();
    await withFetch(null, async (fetched) => {
        long.component.addToUploadTray([fileOf('only.png', 5)]);
        long.component.elements.chatInput.value = 'x'.repeat(4001);
        await long.component.sendChat();
        assert.deepEqual(fetched, []);
    });
    assert.match(long.errors[0], /4000/);
    assert.equal(long.component.composer.tray.size, 1, 'nothing is lost when the caption is refused');
    assert.equal(long.component.elements.chatInput.value.length, 4001);
});

test('command text runs the command and leaves the staged files alone', async () => {
    const f = uploadFixture({ runTool: async () => ({ ok: true }) });
    await withFetch(null, async (fetched) => {
        f.component.addToUploadTray([fileOf('a.png', 5)]);
        f.component.elements.chatInput.value = '/robo do something';
        await f.component.sendChat();
        assert.deepEqual(fetched, [], 'nothing is uploaded');
    });
    assert.deepEqual(f.calls.map((call) => call.name), ['webmeet_event_command']);
    assert.deepEqual(f.component.composer.tray.files.map((file) => file.name), ['a.png'], 'the tray survives the command');
    assert.equal(f.component.elements.chatInput.value, '', 'the successful command is cleared');
});

test('a room change in the middle of the upload queue stops the remaining staged files', async () => {
    const f = uploadFixture();
    let room = 'room-1';
    f.component.getSelectedMeeting = () => ({ id: room });
    await withFetch((name) => {
        room = 'room-2';
        return { ok: true, json: async () => ({ id: name, agent: 'explorer', localPath: `blobs/${name}` }) };
    }, async (fetched) => {
        f.component.addToUploadTray([fileOf('one.png', 5), fileOf('two.png', 5)]);
        await f.component.sendChat();
        assert.deepEqual(fetched, ['one.png'], 'the second file is never fetched or published into the new room');
    });
    assert.equal(f.calls.length, 1);
    assert.match(f.errors.at(-1), /two\.png was not sent because the room changed/);
});

test('a file that fails to publish returns to the tray with its caption, and the next send reuses it', async () => {
    const f = uploadFixture();
    await withFetch((name) => (name === 'first.png'
        ? { ok: false, status: 500, text: async () => 'boom' }
        : { ok: true, json: async () => ({ id: name, agent: 'explorer', localPath: `blobs/${name}` }) }), async () => {
        f.component.addToUploadTray([fileOf('first.png', 5), fileOf('second.png', 5)]);
        f.component.elements.chatInput.value = 'my caption';
        await f.component.sendChat();
    });
    assert.deepEqual(f.component.composer.tray.files.map((file) => file.name), ['first.png']);
    assert.equal(f.component.composer.tray.items[0].caption, 'my caption', 'the caption rides on the returned item');
    assert.equal(f.component.elements.chatInput.value, '', 'the composer is not touched');
    assert.match(f.errors[0], /boom/);
    // The viewer typed something else meanwhile; the next send keeps both.
    f.component.elements.chatInput.value = 'and more';
    await withFetch(null, async () => { await f.component.sendChat(); });
    assert.equal(f.calls.at(-1).args.caption, 'my caption\nand more');
});

test('a caption is not lost when the composer already holds new text at the moment the upload fails', async () => {
    const f = uploadFixture();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    f.component.publishAttachmentFile = async () => { await gate; return false; };
    f.component.addToUploadTray([fileOf('a.txt', 3)]);
    f.component.elements.chatInput.value = 'my caption';
    const sending = f.component.sendChat();
    await Promise.resolve();
    f.component.elements.chatInput.value = 'next message typed meanwhile';
    release();
    await sending;
    assert.equal(f.component.elements.chatInput.value, 'next message typed meanwhile', 'what the viewer typed stays');
    assert.equal(f.component.composer.tray.items[0].caption, 'my caption', 'the caption is on the returned file');
});

test('a positioned Blackboard drop uploads at once and bypasses the tray', async () => {
    const f = uploadFixture();
    const source = await fs.readFile(new URL('../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/webmeet-dashboard.js', import.meta.url), 'utf8');
    assert.match(source, /handleBlackboardAttachmentUploadEvent[\s\S]*?this\.chatComponent\?\.publishAttachments\?\.\(detail\.files,\s*\{\s*boardId: detail\.boardId,\s*position: detail\.position/,
        'the board event still calls the immediate pipeline');
    f.component.addToUploadTray([fileOf('staged.png', 5)]);
    await withFetch(null, async (fetched) => {
        await f.component.publishAttachments([fileOf('on-board.png', 5)], { boardId: 'board-9', position: { x: 10, y: 20 } });
        assert.deepEqual(fetched, ['on-board.png']);
    });
    assert.equal(f.calls[0].args.boardId, 'board-9');
    assert.deepEqual(f.calls[0].args.position, { x: 10, y: 20 });
    assert.equal('caption' in f.calls[0].args, false);
    assert.deepEqual(f.component.composer.tray.files.map((file) => file.name), ['staged.png'], 'the tray is untouched by a board drop');
});

test('switching rooms empties the tray so files are never published into another room', () => {
    const f = uploadFixture();
    f.component.composer.bind(f.component.elements);
    f.component.addToUploadTray([fileOf('a.png', 5, 'image/png')]);
    f.component.composer.switchRoom('room-2');
    assert.equal(f.component.composer.tray.isEmpty, true);
    assert.deepEqual(f.removed, ['blob:x']);
});

// --- keyboard -----------------------------------------------------------------

test('Escape in an empty composer clears the tray; with text it does not', () => {
    const input = fakeInput('');
    const tray = new ChatUploadTray({ createObjectURL: () => '', revokeObjectURL: () => {} });
    const composer = new ChatComposerController({ getElements: () => ({ chatInput: input }), tray, drafts: new ChatDrafts({ storage: memoryStorage() }) });
    const messages = { picker: null, cancelTransient: () => false, editLastOwn: () => false };
    const keyEvent = () => ({
        key: 'Escape',
        defaultPrevented: false,
        target: { matches: (selector) => selector === '#webmeetChatInput', closest: () => null, value: input.value },
        preventDefault() { this.defaultPrevented = true; }
    });
    tray.add([fileOf('a.png', 5)]);
    input.value = 'typing';
    assert.equal(handleComposerActionKey(keyEvent(), messages, composer), false);
    assert.equal(tray.size, 1);
    input.value = '';
    const handled = keyEvent();
    assert.equal(handleComposerActionKey(handled, messages, composer), true);
    assert.equal(handled.defaultPrevented, true);
    assert.equal(tray.isEmpty, true);
    assert.equal(handleComposerActionKey(keyEvent(), messages, composer), false, 'nothing left to clear');
    assert.equal(handleComposerActionKey(keyEvent(), messages), false, 'the two-argument form still works');
});

test('Escape closes the composer emoji picker before anything else', () => {
    const closed = [];
    const composer = { isPickerOpen: true, closePicker: () => closed.push(1), clearUploadsIfComposerEmpty: () => true };
    const messages = { picker: null, cancelTransient: () => true };
    const event = { key: 'Escape', defaultPrevented: false, target: { matches: () => false, closest: () => null }, preventDefault() { this.defaultPrevented = true; } };
    assert.equal(handleComposerActionKey(event, messages, composer), true);
    assert.deepEqual(closed, [1]);
});

// --- typing notification ------------------------------------------------------------

test('composer input notifies typing only for non-empty text that is not a command', () => {
    const input = fakeInput('');
    let notified = 0;
    const component = new ChatComponent({
        getState: () => ({}),
        getSelectedMeeting: () => ({ id: 'room-1' }),
        notifyTyping: () => { notified += 1; },
        composerOptions: { drafts: new ChatDrafts({ storage: memoryStorage() }) }
    });
    component.elements = { chatInput: input };
    component.composer.bind(component.elements);
    input.type('hello');
    assert.equal(notified, 1);
    input.type('   ');
    assert.equal(notified, 1, 'blank input is not typing');
    input.type('/robo move it');
    input.type('/event noop');
    assert.equal(notified, 1, 'commands and voice transcripts are not typing');
    input.type('/robotics are fun');
    assert.equal(notified, 2, 'only the exact command prefixes are excluded');
    component.composer.insertEmoji('😄');
    assert.equal(notified, 3, 'an emoji from the picker counts as typing');
});

test('the composer room comes from the state id even before the room is in the meeting list', () => {
    const storage = memoryStorage();
    storage.setItem('webmeet.chat.draft.room-9', 'saved earlier');
    const input = fakeInput('');
    const component = new ChatComponent({
        getState: () => ({ selectedMeetingId: 'room-9', meetings: [] }),
        getSelectedMeeting: () => null,
        composerOptions: { drafts: new ChatDrafts({ storage }) }
    });
    component.elements = { chatInput: input };
    component.composer.bind(component.elements);
    assert.equal(input.value, 'saved earlier');
    input.type('newer');
    component.composer.drafts.flush();
    assert.equal(storage.getItem('webmeet.chat.draft.room-9'), 'newer');
});
