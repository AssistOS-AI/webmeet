import test from 'node:test';
import assert from 'node:assert/strict';
import { renderChatFeed, filterChatEntries } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';

function fixture(t) {
    const listeners = new Map();
    const document = { createElement: (tag) => new Node(tag), createTextNode: (value) => Object.assign(new Node('#text'), { textContent: value }), getSelection: () => null };
    class Node {
        constructor(tag) {
            this.tag = tag; this.childNodes = []; this.parentNode = null; this.ownerDocument = document; this.classes = new Set();
            this.classList = { toggle: (name, on) => { if (on) this.classes.add(name); else this.classes.delete(name); } };
        }
        append(node) { this.insertBefore(node, null); }
        insertBefore(node, before) {
            node.remove();
            const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
            this.childNodes.splice(index, 0, node);
            node.parentNode = this;
        }
        remove() {
            if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
            this.parentNode = null;
        }
        contains(node) { return node === this || this.childNodes.some((child) => child.contains(node)); }
        querySelector(selector) { return this.fields?.[selector] || null; }
        addEventListener(type) { if (this.className === 'webmeet-chat-actions') listeners.set(this, (listeners.get(this) || 0) + 1); }
    }
    const original = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = original; });
    const owner = { element: { querySelector: () => ({ content: { cloneNode: () => ({ querySelector: () => {
        const item = new Node('article');
        item.fields = {};
        for (const key of ['.webmeet-chat-entry', '[data-role="chat-author"]', '[data-role="chat-time"]', '[data-role="chat-event-status"]', '[data-role="chat-text"]']) {
            const child = new Node('div');
            item.fields[key] = child;
            item.append(child);
        }
        return item;
    } }) } }) } };
    const target = Object.assign(new Node('div'), { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    return { owner, target, listeners };
}

const at = (h, m) => new Date(2026, 11, 8, h, m, 0).toISOString();
const msg = (id, authorId, createdAt, extra = {}) => ({ id, authorId, createdAt, message: id, ...extra });
const separatorOf = (node) => node.childNodes.find((child) => child.className === 'webmeet-chat-day-separator');
const options = { knownTokens: [], participantId: 'me', emptyMessage: 'Empty' };

test('removing the first message of a day moves the separator onto the same reused next node', (t) => {
    const f = fixture(t);
    const entries = [msg('1', 'a', at(10, 0)), msg('2', 'b', at(10, 1))];
    renderChatFeed(f.owner, f.target, entries, options);
    const second = f.target.childNodes[1];
    assert.equal(separatorOf(second), undefined);
    renderChatFeed(f.owner, f.target, [entries[1]], options);
    assert.equal(f.target.childNodes[0], second);
    assert.equal(separatorOf(second).textContent, 'Tuesday, 08/12/2026');
});

test('switching Normal and Full recomputes grouping on reused nodes', (t) => {
    const f = fixture(t);
    const all = [msg('1', 'a', at(10, 0)), msg('2', 'a', at(10, 1), { kind: 'event' }), msg('3', 'a', at(10, 2))];
    renderChatFeed(f.owner, f.target, all, options);
    const third = f.target.childNodes[2];
    assert.equal(third.classes.has('webmeet-feed-item-grouped'), false);
    renderChatFeed(f.owner, f.target, filterChatEntries(all, 'normal'), options);
    assert.equal(f.target.childNodes[1], third);
    assert.equal(third.classes.has('webmeet-feed-item-grouped'), true);
    renderChatFeed(f.owner, f.target, all, options);
    assert.equal(f.target.childNodes[2], third);
    assert.equal(third.classes.has('webmeet-feed-item-grouped'), false);
});

test('the action bar gets one listener per newly built node and none on reuse', (t) => {
    const f = fixture(t);
    const entries = [msg('1', 'a', at(10, 0)), msg('2', 'b', at(10, 1))];
    renderChatFeed(f.owner, f.target, entries, options);
    assert.equal(f.listeners.size, 2);
    assert.deepEqual([...f.listeners.values()], [1, 1]);
    renderChatFeed(f.owner, f.target, [...entries, msg('3', 'c', at(10, 2))], options);
    assert.equal(f.listeners.size, 3);
    assert.deepEqual([...f.listeners.values()], [1, 1, 1]);
});

test('the jump button is not shown for the viewer\'s own new message', (t) => {
    const f = fixture(t);
    const entries = [msg('1', 'a', at(10, 0))];
    renderChatFeed(f.owner, f.target, entries, options);
    f.target.scrollTop = 100;
    renderChatFeed(f.owner, f.target, [...entries, msg('2', 'me', at(10, 1))], options);
    assert.equal(f.target.childNodes.some((n) => n.className === 'webmeet-chat-jump-anchor'), false);
    renderChatFeed(f.owner, f.target, [...entries, msg('2', 'me', at(10, 1)), msg('3', 'a', at(10, 2))], options);
    assert.equal(f.target.childNodes.some((n) => n.className === 'webmeet-chat-jump-anchor' && !n.hidden), true);
});

// --- slice B: server-owned self styling, (edited), reactions, tombstones ---

import { installDom, messageTemplateOwner } from './chat-dom-fixture.mjs';
import { getChatFeedNode } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';

function realFeed(t) {
    const dom = installDom(t);
    const owner = messageTemplateOwner(dom);
    const target = dom.doc.createElement('div');
    Object.assign(target, { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    return { dom, owner, target };
}

const real = (id, authorId, minute, extra = {}) => ({ id, authorId, authorName: authorId, kind: 'user', message: `text ${id}`, createdAt: at(10, minute), viewerIsOwner: false, viewerCanDelete: false, reactions: [], ...extra });
const selfClass = (node) => node.querySelector('.webmeet-chat-entry').classList.contains('webmeet-chat-entry-self');

test('self styling follows viewerIsOwner, not authorId against the participant id', (t) => {
    const f = realFeed(t);
    renderChatFeed(f.owner, f.target, [
        real('1', 'USER.3', 1, { viewerIsOwner: true }),
        real('2', 'me', 2)
    ], { knownTokens: [], participantId: 'me', emptyMessage: 'Empty' });
    assert.equal(selfClass(getChatFeedNode(f.target, '1')), true);
    assert.equal(selfClass(getChatFeedNode(f.target, '2')), false, 'a matching authorId alone no longer marks a message as own');
});

test('an edited message shows (edited) after the text with the edit time as tooltip', (t) => {
    const f = realFeed(t);
    renderChatFeed(f.owner, f.target, [real('1', 'a', 1, { editedAt: new Date(2026, 11, 8, 11, 5, 9).toISOString() }), real('2', 'b', 2, { updatedAt: at(10, 3) })], options);
    const edited = getChatFeedNode(f.target, '1').querySelector('.webmeet-chat-edited');
    assert.equal(edited.textContent, '(edited)');
    assert.equal(edited.title, 'Edited 08/12/2026 11:05:09');
    assert.equal(getChatFeedNode(f.target, '2').querySelector('.webmeet-chat-edited'), null, 'audit updatedAt is not an edit');
});

test('reaction chips render under the text and a changed reaction rebuilds only that node', (t) => {
    const f = realFeed(t);
    const chat = [real('1', 'a', 1), real('2', 'b', 2)];
    renderChatFeed(f.owner, f.target, chat, options);
    const untouched = getChatFeedNode(f.target, '1');
    assert.equal(untouched.querySelector('.webmeet-chat-reactions'), null);
    chat[1] = { ...chat[1], reactions: [{ emoji: '🎉', count: 2, viewerReacted: true, names: ['Ana', 'Bob'] }] };
    renderChatFeed(f.owner, f.target, chat, options);
    assert.equal(getChatFeedNode(f.target, '1'), untouched);
    const chip = getChatFeedNode(f.target, '2').querySelector('.webmeet-chat-reaction');
    assert.equal(chip.classList.contains('webmeet-chat-reaction-active'), true);
    assert.equal(chip.textContent, '🎉2');
});

test('tombstones are removed from the view in both modes and do not break grouping', (t) => {
    const f = realFeed(t);
    const dead = { id: 'x', kind: 'user', createdAt: at(10, 2), deletedAt: at(10, 3), reactions: [], viewerIsOwner: false, viewerCanDelete: false };
    const chat = [real('1', 'a', 1), dead, real('3', 'a', 4)];
    assert.deepEqual(filterChatEntries(chat, 'full').map((entry) => entry.id), ['1', '3']);
    renderChatFeed(f.owner, f.target, chat, options);
    assert.equal(getChatFeedNode(f.target, 'x'), null);
    assert.equal(getChatFeedNode(f.target, '3').classList.contains('webmeet-feed-item-grouped'), true, 'same author, 3 minutes apart: the hidden tombstone does not split the group');
});

test('Reply, React and Edit appear only for the right viewer, from the server flags', (t) => {
    const f = realFeed(t);
    const handlers = { setReplyTarget() {}, openReactionPicker() {}, startEdit() {}, requestDelete() {}, toggleReaction() {} };
    renderChatFeed(f.owner, f.target, [
        real('own', 'u', 1, { viewerIsOwner: true, viewerCanDelete: true }),
        real('other', 'v', 2),
        real('audit', 'sys', 3, { kind: 'event' })
    ], { ...options, participantId: 'p-1', handlers });
    const ids = (id) => getChatFeedNode(f.target, id).querySelectorAll('[data-chat-action]').map((button) => button.getAttribute('data-chat-action'));
    assert.deepEqual(ids('own'), ['react', 'reply', 'copy', 'edit', 'delete', 'more']);
    assert.deepEqual(ids('other'), ['react', 'reply', 'copy']);
    assert.deepEqual(ids('audit'), ['copy']);
    renderChatFeed(f.owner, f.target, [real('other', 'v', 2)], { ...options, participantId: '', handlers });
    assert.deepEqual(ids('other'), ['copy'], 'a viewer who has not joined can only copy');
});
