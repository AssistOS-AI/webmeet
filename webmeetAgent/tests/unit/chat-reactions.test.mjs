import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './chat-dom-fixture.mjs';
import {
    applyReactionChange,
    isReactableEmoji,
    renderReactionChips
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-reactions.js';
import { ChatMessageController } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/service-components/chat-message-controller.js';
import { ChatEmojiPicker } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-emoji-picker.js';
import { normalizeReactionEmoji } from '../../lib/services/roomMessageActions.mjs';
import { EMOJI_LIST } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-emoji-data.js';

const base = (extra = {}) => ({ id: 'm1', kind: 'user', message: 'hi', reactions: [], viewerIsOwner: false, ...extra });

function controllerFixture({ guest = false, runTool, entries = [base()] } = {}) {
    const state = { chat: entries };
    const calls = [];
    const errors = [];
    const renders = [];
    const controller = new ChatMessageController({
        runTool: async (name, args) => { calls.push({ name, args }); return runTool ? runTool(name, args) : { message: base() }; },
        isGuestSession: () => guest,
        getState: () => state,
        getSelectedMeeting: () => ({ id: 'room-1' }),
        getSession: () => ({ participantIdentity: 'p-1', participant: { displayName: 'Ana' } }),
        upsertChatMessage: (message) => {
            const index = state.chat.findIndex((entry) => entry.id === message.id);
            if (index >= 0) state.chat[index] = message; else state.chat.push(message);
            renders.push(message);
        },
        renderFeedLists: () => {},
        setError: (message) => errors.push(message)
    });
    return { controller, state, calls, errors, renders };
}

test('only server-acceptable emoji are reactable', () => {
    for (const ok of ['👍', '❤️', '👍🏽', '👨‍👩‍👧', '😀']) assert.equal(isReactableEmoji(ok), true, ok);
    for (const bad of ['', '<script>', 'ab', '1️⃣', '🇷🇴', '👍👍', 'x'.repeat(20)]) assert.equal(isReactableEmoji(bad), false, bad);
});

test('applyReactionChange adds and removes the viewer without mutating the input', () => {
    const entry = base({ reactions: [{ emoji: '👍', count: 1, viewerReacted: false, names: ['Bob'] }] });
    const added = applyReactionChange(entry, '👍', 'add', 'Ana');
    assert.deepEqual(added.reactions, [{ emoji: '👍', count: 2, viewerReacted: true, names: ['Bob', 'Ana'] }]);
    assert.equal(entry.reactions[0].count, 1);
    assert.equal(applyReactionChange(added, '👍', 'add', 'Ana'), added, 'adding twice is a no-op');
    const removed = applyReactionChange(added, '👍', 'remove', 'Ana');
    assert.deepEqual(removed.reactions, [{ emoji: '👍', count: 1, viewerReacted: false, names: ['Bob'] }]);
    const fresh = applyReactionChange(base(), '🎉', 'add', 'Ana');
    assert.equal(fresh.reactions[0].count, 1);
    assert.deepEqual(applyReactionChange(fresh, '🎉', 'remove', 'Ana').reactions, [], 'the last reaction removes the chip');
});

test('chips highlight the viewer, list names on hover and expose + only when reacting is allowed', (t) => {
    installDom(t);
    const entry = base({ reactions: [
        { emoji: '👍', count: 2, viewerReacted: true, names: ['Ana', 'Bob'] },
        { emoji: '🎉', count: 1, viewerReacted: false, names: ['Bob'] }
    ] });
    const toggled = [];
    let added = 0;
    const row = renderReactionChips(entry, { canReact: true, onToggle: (emoji) => toggled.push(emoji), onAdd: () => { added += 1; } });
    const [mine, other, plus] = row.childNodes;
    assert.equal(mine.classList.contains('webmeet-chat-reaction-active'), true);
    assert.equal(other.classList.contains('webmeet-chat-reaction-active'), false);
    assert.equal(mine.title, 'Ana, Bob');
    mine.dispatch('click');
    other.dispatch('click');
    plus.dispatch('click');
    assert.deepEqual(toggled, ['👍', '🎉']);
    assert.equal(added, 1);
    const readOnly = renderReactionChips(entry, { canReact: false, onToggle() {}, onAdd() {} });
    assert.equal(readOnly.childNodes.length, 2, 'no + button');
    assert.equal(readOnly.childNodes.every((chip) => chip.disabled), true);
    assert.equal(renderReactionChips(base(), { canReact: true }), null);
});

test('a reaction is applied optimistically and replaced by the server result', async () => {
    const f = controllerFixture({
        runTool: async () => ({ message: base({ reactions: [{ emoji: '👍', count: 1, viewerReacted: true, names: ['Ana'] }] }) })
    });
    const done = f.controller.changeReaction('m1', '👍');
    assert.equal(f.state.chat[0].reactions[0].viewerReacted, true, 'optimistic copy is visible before the tool returns');
    assert.equal(await done, true);
    assert.deepEqual(f.calls, [{ name: 'webmeet_chat_react', args: { roomId: 'room-1', messageId: 'm1', emoji: '👍', action: 'add' } }]);
    assert.equal(f.renders.length, 2);
});

test('a failed reaction is rolled back and reported', async () => {
    const original = base({ reactions: [{ emoji: '👍', count: 1, viewerReacted: false, names: ['Bob'] }] });
    const f = controllerFixture({ entries: [original], runTool: async () => { throw new Error('denied'); } });
    assert.equal(await f.controller.changeReaction('m1', '👍'), false);
    assert.equal(f.state.chat[0], original, 'the original object is restored');
    assert.match(f.errors[0], /Failed to update reaction: denied/);
});

test('rollback leaves a newer server copy alone', async () => {
    const newer = base({ editedAt: '2026-12-08T10:00:00.000Z', message: 'edited' });
    let f;
    f = controllerFixture({
        runTool: async () => { f.state.chat[0] = newer; throw new Error('late failure'); }
    });
    await f.controller.changeReaction('m1', '👍');
    assert.equal(f.state.chat[0], newer);
});

test('one reaction request per message and emoji is in flight; a second click is ignored', async () => {
    let release;
    let first = true;
    const f = controllerFixture({
        runTool: () => {
            if (!first) return { message: base() };
            first = false;
            return new Promise((resolve) => { release = () => resolve({ message: base() }); });
        }
    });
    const pending = f.controller.changeReaction('m1', '👍');
    assert.equal(await f.controller.changeReaction('m1', '👍'), false);
    assert.equal(f.calls.length, 1);
    release();
    await pending;
    assert.equal(await f.controller.changeReaction('m1', '👍'), true);
});

test('toggling a reaction the viewer already made sends remove, and the picker only ever adds', async () => {
    const reacted = base({ reactions: [{ emoji: '👍', count: 1, viewerReacted: true, names: ['Ana'] }] });
    const f = controllerFixture({ entries: [reacted] });
    await f.controller.changeReaction('m1', '👍', 'add');
    assert.equal(f.calls.length, 0, 'picking an emoji already used by the viewer is a no-op');
    await f.controller.toggleReaction(reacted, '👍');
    assert.equal(f.calls[0].args.action, 'remove');
});

test('guests react through the _guest tool with their participant id', async () => {
    const f = controllerFixture({ guest: true });
    await f.controller.changeReaction('m1', '🎉');
    assert.deepEqual(f.calls, [{
        name: 'webmeet_chat_react_guest',
        args: { roomId: 'room-1', participantId: 'p-1', messageId: 'm1', emoji: '🎉', action: 'add' }
    }]);
});

test('events, tombstones and non-reactable emoji are never sent', async () => {
    const f = controllerFixture({ entries: [base({ id: 'e1', kind: 'event' }), base({ id: 't1', deletedAt: 'x' })] });
    assert.equal(await f.controller.changeReaction('e1', '👍'), false);
    assert.equal(await f.controller.changeReaction('t1', '👍'), false);
    assert.equal(await f.controller.changeReaction('e1', '<b>'), false);
    assert.equal(f.calls.length, 0);
});

test('the emoji picker offers only reactable emoji, searches, and records the pick as recent', (t) => {
    const dom = installDom(t);
    const store = new Map();
    const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
    const picked = [];
    const picker = new ChatEmojiPicker({ host: dom.doc.body, storage, document: dom.doc });
    const anchor = dom.doc.createElement('button');
    dom.doc.body.append(anchor);
    picker.open(anchor, (char) => picked.push(char));
    assert.equal(picker.isOpen, true);
    const offered = picker.popover.querySelectorAll('[data-emoji]').map((button) => button.getAttribute('data-emoji'));
    assert.ok(offered.length > 100);
    assert.equal(offered.every(isReactableEmoji), true);
    assert.equal(EMOJI_LIST.some((entry) => !isReactableEmoji(entry.char)), true, 'the data holds emoji the server would refuse; they are filtered');
    picker.search.value = 'thumbsup';
    picker.renderGrid();
    const found = picker.popover.querySelectorAll('[data-emoji]');
    assert.equal(found[0].getAttribute('data-emoji'), '👍');
    picker.popover.querySelector('.webmeet-emoji-picker-grid').dispatch('click', { target: found[0] });
    assert.deepEqual(picked, ['👍']);
    assert.equal(picker.isOpen, false);
    assert.deepEqual(JSON.parse(store.get('webmeet.chat.recentEmoji')), ['👍']);
    picker.open(anchor, () => {});
    assert.equal(picker.popover.querySelector('[data-section="recent"]') !== null, true);
    picker.search.dispatch('keydown', { key: 'Escape' });
    assert.equal(picker.isOpen, false);
});

test('the browser emoji rule agrees with the server rule for every emoji the picker data holds', () => {
    const accepted = (check) => { try { check(); return true; } catch { return false; } };
    const refused = [];
    for (const entry of EMOJI_LIST) {
        assert.equal(isReactableEmoji(entry.char), accepted(() => normalizeReactionEmoji(entry.char)), entry.char);
        if (!isReactableEmoji(entry.char)) refused.push(entry.name);
    }
    assert.deepEqual(refused, ['hash', 'asterisk_key', 'zero', 'one', 'two', 'three'].filter((name) => refused.includes(name)), 'only keycaps are refused');
    for (const value of ['🇷🇴', '👍👍', '<script>']) assert.equal(isReactableEmoji(value), accepted(() => normalizeReactionEmoji(value)), value);
});

test('a chip click sends whatever emoji the server stored, without the picker rule', async () => {
    const odd = base({ reactions: [{ emoji: '🇷🇴', count: 1, viewerReacted: false, names: ['Bob'] }] });
    const f = controllerFixture({ entries: [odd] });
    await f.controller.toggleReaction(odd, '🇷🇴');
    assert.equal(f.calls[0].args.emoji, '🇷🇴');
    assert.equal(await f.controller.changeReaction('m1', '🇷🇴', 'add'), false, 'the picker path stays validated');
});
