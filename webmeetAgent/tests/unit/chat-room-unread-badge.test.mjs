import test from 'node:test';
import assert from 'node:assert/strict';
import { MeetingListController } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/controllers/meeting-list-controller.js';

const meetings = [{ id: 'room_a', title: 'Alpha' }, { id: 'room_b', title: 'Beta' }, { id: 'room_c', title: 'Gamma' }];

function render(unread) {
    const controller = new MeetingListController();
    const element = { innerHTML: '' };
    controller.setElement(element);
    controller.render(meetings, 'room_a', {}, false, '', false, unread);
    return element.innerHTML;
}

const badgeFor = (html, title) => {
    const row = html.split('<div class="webmeet-list-item').find((chunk) => chunk.includes(`>${title}<`)) || '';
    return /webmeet-room-unread-badge"[^>]*>([^<]*)</.exec(row)?.[1] ?? null;
};

test('rooms with known unread messages show a count badge; others show none', () => {
    const html = render({ room_a: 3, room_b: 0, room_c: 120 });
    assert.equal(badgeFor(html, 'Alpha'), '3');
    assert.equal(badgeFor(html, 'Beta'), null);
    assert.equal(badgeFor(html, 'Gamma'), '99+');
    assert.match(html, /aria-label="3 unread messages since you last viewed this room"/);
    assert.match(html, /title="3 unread messages since you last viewed this room"/);
});

test('the badge is optional: the old call shape renders no badge', () => {
    const controller = new MeetingListController();
    const element = { innerHTML: '' };
    controller.setElement(element);
    controller.render(meetings, 'room_a', {}, false, '', false);
    assert.equal(element.innerHTML.includes('webmeet-room-unread-badge'), false);
    assert.equal(render({ room_a: 'x', room_b: -2, room_c: 1 }).includes('1 unread message since you last viewed this room"'), true);
});
