import test from 'node:test';
import assert from 'node:assert/strict';
import { EMOJI_CATEGORIES, EMOJI_DROPPED_ROWS, EMOJI_LIST } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-emoji-data.js';
import {
    RECENT_EMOJI_KEY, RECENT_EMOJI_MAX, emojiForShortcode, getRecentEmoji, recordRecentEmoji, replaceShortcodes, searchEmoji
} from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-emoji-search.js';

function fakeStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, map };
}

test('emoji data has the eight categories with unique well-formed shortcodes', () => {
    assert.deepEqual(EMOJI_CATEGORIES.map((c) => c.id), ['smileys', 'people', 'nature', 'food', 'activities', 'travel', 'objects', 'symbols']);
    assert.ok(EMOJI_CATEGORIES.every((c) => c.emojis.length >= 40));
    assert.ok(EMOJI_LIST.length >= 300);
    assert.deepEqual(EMOJI_DROPPED_ROWS, []);
    const names = EMOJI_LIST.flatMap((e) => [e.name, ...e.aliases]);
    assert.equal(new Set(names).size, names.length);
    assert.ok(names.every((n) => /^[a-z0-9_+-]+$/.test(n)), 'shortcodes use [a-z0-9_+-]');
    assert.equal(new Set(EMOJI_LIST.map((e) => e.char)).size, EMOJI_LIST.length);
});

test('well-known shortcodes and aliases resolve', () => {
    for (const [name, char] of [['thumbsup', '👍'], ['+1', '👍'], ['smile', '😄'], ['heart', '❤️'], ['joy', '😂'], ['tada', '🎉'], ['fire', '🔥'], ['eyes', '👀']]) {
        assert.equal(emojiForShortcode(name), char, name);
        assert.equal(emojiForShortcode(`:${name}:`), char);
    }
    assert.equal(emojiForShortcode('THUMBSUP'), '👍');
    assert.equal(emojiForShortcode('nope_not_real'), null);
});

test('searchEmoji ranks prefix, then alias, then substring, and honors limit', () => {
    const results = searchEmoji('smi');
    assert.equal(results[0].name, 'smile'.length < 'smiley'.length ? 'smile' : 'smiley');
    assert.ok(results.some((r) => r.name === 'smiley'));
    assert.equal(searchEmoji('+1')[0].char, '👍');
    assert.equal(searchEmoji(':fire:')[0].char, '🔥');
    const alias = searchEmoji('thumbsu').map((r) => r.name);
    assert.equal(alias[0], 'thumbsup');
    const names = searchEmoji('heart').map((r) => r.name);
    assert.equal(names[0], 'heart');
    assert.ok(names.indexOf('broken_heart') > names.indexOf('heart_eyes'), 'prefix matches precede substring matches');
    assert.equal(searchEmoji('heart', { limit: 3 }).length, 3);
    assert.deepEqual(searchEmoji(''), []);
    assert.deepEqual(searchEmoji('zzzzqqq'), []);
    assert.equal(new Set(searchEmoji('a', { limit: 1000 }).map((r) => r.char)).size, searchEmoji('a', { limit: 1000 }).length);
});

test('replaceShortcodes converts complete known tokens only', () => {
    assert.equal(replaceShortcodes('ok :thumbsup: and :fire::tada:!'), 'ok 👍 and 🔥🎉!');
    assert.equal(replaceShortcodes(':unknown: stays :smile'), ':unknown: stays :smile');
    assert.equal(replaceShortcodes('meet at 10:30:45'), 'meet at 10:30:45');
    assert.equal(replaceShortcodes(':a:smile:'), ':a:smile:', 'a token glued to a word is not a shortcode');
    assert.equal(replaceShortcodes(':a: :smile:'), ':a: 😄');
    assert.equal(replaceShortcodes(':+1:'), '👍');
    assert.equal(replaceShortcodes('no colons'), 'no colons');
    assert.equal(replaceShortcodes(null), '');
});

test('recent emoji helpers use the injected storage, dedupe, cap and survive bad data', () => {
    const storage = fakeStorage();
    assert.deepEqual(getRecentEmoji(storage), []);
    recordRecentEmoji(storage, '👍');
    recordRecentEmoji(storage, '🔥');
    assert.deepEqual(recordRecentEmoji(storage, '👍'), ['👍', '🔥']);
    assert.deepEqual(JSON.parse(storage.map.get(RECENT_EMOJI_KEY)), ['👍', '🔥']);
    assert.equal(RECENT_EMOJI_KEY, 'webmeet.chat.recentEmoji');
    for (const entry of EMOJI_LIST.slice(0, 40)) recordRecentEmoji(storage, entry.char);
    assert.equal(getRecentEmoji(storage).length, RECENT_EMOJI_MAX);
    assert.deepEqual(recordRecentEmoji(storage, 'not-an-emoji'), getRecentEmoji(storage));
    assert.deepEqual(getRecentEmoji(fakeStorage({ [RECENT_EMOJI_KEY]: '{bad' })), []);
    assert.deepEqual(getRecentEmoji(fakeStorage({ [RECENT_EMOJI_KEY]: '{"a":1}' })), []);
    assert.deepEqual(getRecentEmoji(null), []);
    const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
    assert.deepEqual(getRecentEmoji(throwing), []);
    assert.deepEqual(recordRecentEmoji(throwing, '👍'), ['👍']);
});
