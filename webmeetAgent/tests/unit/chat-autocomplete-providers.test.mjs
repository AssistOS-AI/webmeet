import test from 'node:test';
import assert from 'node:assert/strict';

import { installDom } from './chat-dom-fixture.mjs';
import {
    applyEmojiSelection,
    applyParticipantSelection,
    createChatAutocomplete,
    createEmojiShortcodeProvider,
    createParticipantMentionProvider,
    findTriggerAt
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat-autocomplete/index.js';
import { searchEmoji } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-emoji-search.js';

const shortcodes = () => createEmojiShortcodeProvider({ searchEmoji });
const triggerFor = (value, caret = value.length) => findTriggerAt(value, caret, ['@', ':']);

// --- :shortcode: --------------------------------------------------------------------

test('typing :smi suggests emoji and a shorter or non-shortcode token suggests nothing', () => {
    const provider = shortcodes();
    const info = triggerFor('great :smi');
    assert.equal(info.trigger, ':');
    const suggestions = provider.getSuggestions('great :smi', 10, info);
    assert.ok(suggestions.length > 0);
    assert.ok(suggestions.every((entry) => entry.group === 'Emoji'));
    assert.match(suggestions[0].label, /^\p{Extended_Pictographic}/u);
    assert.deepEqual(provider.getSuggestions(':s', 2, triggerFor(':s')), [], 'one character after the colon is too few');
    assert.deepEqual(provider.getSuggestions(':) hi', 5, triggerFor(':) hi')), []);
    assert.deepEqual(provider.getSuggestions('note: this', 10, triggerFor('note: this')), [], 'a colon inside a word is no trigger');
    assert.equal(triggerFor('at 10:30'), null);
    assert.equal(triggerFor('https://x.example'), null);
    assert.equal(triggerFor('@file:src/a.js').trigger, '@', '@file: still resolves to the @ trigger');
});

test('selecting a shortcode suggestion inserts the emoji where the token was and keeps the rest', () => {
    const provider = shortcodes();
    const value = 'hi :smile and more';
    const info = triggerFor(value, 9);
    const [first] = provider.getSuggestions(value, 9, info);
    const next = first.applySelection(value, info);
    const char = first.label.split(' ')[0];
    assert.equal(next.value, `hi ${char} and more`);
    assert.equal(next.cursor, 3 + char.length, 'the caret lands right after the emoji; the existing space is reused');
    assert.deepEqual(applyEmojiSelection('x :sm', '😄', triggerFor('x :sm')), { value: 'x 😄 ', cursor: 5 });
    assert.equal(applyEmojiSelection('no trigger', '😄', null), null);
});

// --- People group -------------------------------------------------------------------

const roster = [
    { id: 'p-1', name: 'Daniel Sava', isAgent: false },
    { id: 'p-2', name: 'Dana', isAgent: false },
    { id: 'p-3', name: 'Open Interpreter (AI)', isAgent: true },
    { id: 'p-4', name: 'p-4', isAgent: false },
    { id: 'p-5', name: 'file:secret', isAgent: false },
    { id: 'p-6', name: 'daniel sava', isAgent: false },
    { id: 'p-7', name: 'Ana Dan', isAgent: false }
];
const people = () => createParticipantMentionProvider({ getParticipants: () => roster });

test('the People group lists roster names by prefix or word start, never agents, id-only rows or file-like names', () => {
    const provider = people();
    const labels = (value) => provider.getSuggestions(value, value.length, triggerFor(value)).map((entry) => entry.label);
    assert.equal(provider.trigger, '@');
    assert.equal(provider.groupLabel, 'People');
    assert.deepEqual(labels('@'), ['Daniel Sava', 'Dana', 'Ana Dan'], 'agents, the id fallback, file: names and duplicates are left out');
    assert.deepEqual(labels('hi @dan'), ['Daniel Sava', 'Dana', 'Ana Dan'], 'a later word of a name matches too');
    assert.deepEqual(labels('@daniel s'), ['Daniel Sava'], 'names with spaces match across the space');
    assert.deepEqual(labels('@file:src'), [], 'file references stay with the file provider');
    assert.deepEqual(labels('@docs/readme'), []);
    assert.deepEqual(labels('@open'), [], 'agents are not suggested (DS008)');
});

test('selecting a person inserts plain @Name text with no token and no file or agent shape', () => {
    const provider = people();
    const value = 'ping @dan please';
    const info = triggerFor(value, 9);
    const dana = provider.getSuggestions(value, 9, info).find((entry) => entry.label === 'Dana');
    const next = dana.applySelection(value, info);
    assert.equal(next.value, 'ping @Dana please');
    assert.equal(next.cursor, 10);
    assert.equal('token' in next, false, 'the composer records no mention token, so nothing is highlighted or routed');
    assert.doesNotMatch(next.value, /@file:/);
    assert.equal(applyParticipantSelection('x', 'Dana', null), null);
    const atEnd = applyParticipantSelection('hello @da', 'Daniel Sava', triggerFor('hello @da'));
    assert.deepEqual(atEnd, { value: 'hello @Daniel Sava ', cursor: 19 });
});

test('a guest roster works the same: only display names are used', () => {
    const provider = createParticipantMentionProvider({ getParticipants: () => [{ id: 'guest-9', name: 'Visitor' }, { id: 'guest-8', name: 'guest-8' }] });
    assert.deepEqual(provider.getSuggestions('@', 1, triggerFor('@')).map((entry) => entry.label), ['Visitor']);
    assert.equal(createParticipantMentionProvider({}), null);
    assert.equal(createEmojiShortcodeProvider({}), null);
});

// --- through the autocomplete menu ----------------------------------------------------

function menuFixture(t, providers, initial) {
    const dom = installDom(t);
    const proto = Object.getPrototypeOf(dom.doc.createElement('div'));
    if (!('appendChild' in proto)) {
        Object.defineProperty(proto, 'appendChild', { value(node) { this.append(node); return node; } });
        Object.defineProperty(proto, 'removeChild', { value(node) { node.remove(); return node; } });
        Object.defineProperty(proto, 'firstChild', { get() { return this.childNodes[0] || null; } });
    }
    const container = dom.doc.createElement('div');
    dom.doc.body.append(container);
    const input = dom.doc.createElement('textarea');
    container.append(input);
    input.value = initial;
    input.selectionStart = input.selectionEnd = initial.length;
    input.offsetHeight = 40;
    input.setSelectionRange = (start, end) => { input.selectionStart = start; input.selectionEnd = end; };
    input.dispatchEvent = () => true;
    const applied = [];
    const autocomplete = createChatAutocomplete({ input, menuContainer: container, providers, onSelectionApplied: (details) => applied.push(details) });
    t.after(() => autocomplete.destroy());
    const press = (key) => {
        const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
        return { handled: autocomplete.handleKeydown(event), event };
    };
    return { input, container, autocomplete, press, applied };
}

test('Enter on a :shortcode: suggestion inserts the emoji instead of sending', (t) => {
    const f = menuFixture(t, [shortcodes()], 'say :thumbsu');
    f.autocomplete.onInputChange();
    assert.equal(f.autocomplete.isActive, true);
    const menu = f.container.querySelector('.webmeet-chat-suggest-menu');
    assert.ok(menu.querySelectorAll('.webmeet-chat-suggest-item').length > 0);
    assert.equal(menu.querySelectorAll('.webmeet-chat-suggest-group').length, 0, 'a single emoji group needs no header');
    const { handled, event } = f.press('Enter');
    assert.equal(handled, true);
    assert.equal(event.defaultPrevented, true, 'the Enter never reaches the send handler');
    assert.equal(f.input.value, 'say 👍 ');
});

test('Tab also inserts, and Escape closes the menu without changing the text', (t) => {
    const f = menuFixture(t, [shortcodes()], ':rocke');
    f.autocomplete.onInputChange();
    assert.equal(f.press('Tab').handled, true);
    assert.equal(f.input.value, '🚀 ');
    const g = menuFixture(t, [shortcodes()], ':rocke');
    g.autocomplete.onInputChange();
    assert.equal(g.press('Escape').handled, true);
    assert.equal(g.input.value, ':rocke');
});

test('the @ menu shows a People group and inserts plain text without recording a mention token', (t) => {
    const f = menuFixture(t, [people()], 'hello @dani');
    f.autocomplete.onInputChange();
    const menu = f.container.querySelector('.webmeet-chat-suggest-menu');
    assert.deepEqual(menu.querySelectorAll('.webmeet-chat-suggest-group').map((node) => node.textContent), ['People']);
    f.press('Enter');
    assert.equal(f.input.value, 'hello @Daniel Sava ');
    assert.equal(f.applied[0].next.token, undefined);
});

test('a colon in ordinary text opens no menu', (t) => {
    const f = menuFixture(t, [shortcodes(), people()], 'Note: hello :) there');
    f.autocomplete.onInputChange();
    assert.equal(f.autocomplete.isActive, false);
    assert.equal(f.press('Enter').handled, false, 'Enter is left to the send handler');
});
