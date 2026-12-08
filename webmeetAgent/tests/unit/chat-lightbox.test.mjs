import test from 'node:test';
import assert from 'node:assert/strict';
import { renderChatFeed, getChatFeedNode } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/dashboard-render-methods.js';
import { openImageLightbox } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat/chat-lightbox.js';
import { feedOwner, installLocalStorage, ROOM } from './chat-feed-fixture.mjs';

const imageEntry = {
    id: 'img-1', meetingId: ROOM, authorId: 'u', authorName: 'U', kind: 'user', message: 'photo',
    createdAt: new Date(2026, 11, 8, 10, 0).toISOString(), reactions: [],
    metadata: {
        blackboardWidgetId: 'widget-7', boardId: 'board-2',
        attachments: [{ kind: 'image', filename: 'cat.png', workspaceUrl: 'files/cat photo.png' }]
    }
};

function setup(t) {
    installLocalStorage(t);
    const f = feedOwner(t);
    renderChatFeed(f.owner, f.target, [imageEntry], { knownTokens: [], participantId: 'p', emptyMessage: 'Empty' });
    const thumbnail = getChatFeedNode(f.target, 'img-1').querySelector('.webmeet-chat-attachment-button');
    return { f, thumbnail, body: f.dom.doc.body, root: f.owner.element };
}

test('an image thumbnail opens the viewer instead of the Blackboard and no longer carries the host action', (t) => {
    const { f, thumbnail, root } = setup(t);
    assert.equal(thumbnail.getAttribute('data-local-action'), null);
    assert.equal(thumbnail.getAttribute('aria-label'), 'View cat.png');
    thumbnail.focus();
    thumbnail.dispatch('click');
    const dialog = root.querySelector('.webmeet-chat-lightbox');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute('role'), 'dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.getAttribute('tabindex'), '-1', 'a click on the image keeps focus inside the viewer');
    const image = dialog.querySelector('.webmeet-chat-lightbox-image');
    assert.equal(image.src, '/workspace-files/files/cat%20photo.png');
    assert.equal(image.alt, 'cat.png');
    assert.deepEqual(f.calls.opened, [], 'nothing opens on the Blackboard by itself');
});

test('Escape, Close and a backdrop click close the viewer and give focus back to the thumbnail', (t) => {
    const { thumbnail, root, f } = setup(t);
    const open = () => { thumbnail.focus(); thumbnail.dispatch('click'); return root.querySelector('.webmeet-chat-lightbox-backdrop'); };
    let backdrop = open();
    assert.equal(f.dom.doc.activeElement.getAttribute('data-lightbox-action'), 'close', 'focus moves into the viewer');
    const escape = backdrop.dispatch('keydown', { key: 'Escape' });
    assert.equal(escape.defaultPrevented, true);
    assert.equal(root.querySelector('.webmeet-chat-lightbox-backdrop'), null);
    assert.equal(f.dom.doc.activeElement, thumbnail);
    backdrop = open();
    backdrop.querySelector('.webmeet-chat-lightbox-close').dispatch('click');
    assert.equal(root.querySelector('.webmeet-chat-lightbox-backdrop'), null);
    assert.equal(f.dom.doc.activeElement, thumbnail);
    backdrop = open();
    backdrop.dispatch('click', { target: backdrop.querySelector('.webmeet-chat-lightbox-image') });
    assert.ok(root.querySelector('.webmeet-chat-lightbox-backdrop'), 'a click on the image keeps it open');
    backdrop.dispatch('click', { target: backdrop });
    assert.equal(root.querySelector('.webmeet-chat-lightbox-backdrop'), null);
});

test('Tab stays inside the viewer in both directions', (t) => {
    const { thumbnail, root, f } = setup(t);
    thumbnail.dispatch('click');
    const backdrop = root.querySelector('.webmeet-chat-lightbox-backdrop');
    const action = () => f.dom.doc.activeElement.getAttribute('data-lightbox-action');
    assert.equal(action(), 'close');
    assert.equal(backdrop.dispatch('keydown', { key: 'Tab' }).defaultPrevented, true);
    assert.equal(action(), 'blackboard');
    backdrop.dispatch('keydown', { key: 'Tab' });
    assert.equal(action(), 'close');
    backdrop.dispatch('keydown', { key: 'Tab', shiftKey: true });
    assert.equal(action(), 'blackboard');
});

test('Open on Blackboard closes the viewer and does what the thumbnail click did, with the same button', (t) => {
    const { thumbnail, root, f } = setup(t);
    thumbnail.dispatch('click');
    const open = root.querySelector('.webmeet-chat-lightbox-open');
    assert.equal(open.textContent, 'Open on Blackboard');
    open.dispatch('click');
    assert.equal(root.querySelector('.webmeet-chat-lightbox-backdrop'), null);
    assert.deepEqual(f.calls.opened, [thumbnail]);
    assert.equal(thumbnail.dataset.chatBlackboardWidget, 'widget-7');
    assert.equal(thumbnail.dataset.chatBlackboardBoard, 'board-2');
});

test('a failing Blackboard open is reported through setError', async (t) => {
    const { thumbnail, root, f } = setup(t);
    f.owner.openChatAttachment = async () => { throw new Error('board unavailable'); };
    thumbnail.dispatch('click');
    root.querySelector('.webmeet-chat-lightbox-open').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.calls.errors, ['board unavailable']);
});

test('only one viewer is open at a time and the image name is shown as text', (t) => {
    installLocalStorage(t);
    const f = feedOwner(t);
    const host = f.dom.doc.body;
    openImageLightbox({ host, src: '/a.png', filename: '<b>a</b>', document: f.dom.doc });
    openImageLightbox({ host, src: '/b.png', filename: 'b.png', document: f.dom.doc });
    const titles = host.querySelectorAll('.webmeet-chat-lightbox-title').map((node) => node.textContent);
    assert.deepEqual(titles, ['b.png']);
    assert.equal(host.querySelector('.webmeet-chat-lightbox-open'), null, 'no Blackboard button without a handler');
    assert.equal(openImageLightbox({ host, src: '', document: f.dom.doc }), null);
});
