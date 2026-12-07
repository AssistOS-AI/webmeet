import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// Rooms do not expire (DS002): a record past a legacy `expiresAt` must survive
// every store context, which each MCP tool call creates.

const ADMIN_AUTH = { id: 'local:admin', username: 'admin', roles: ['admin'] };

async function freshWorkspace(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webmeet-no-expiry-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    await fs.mkdir(path.join(dir, '.ploinky'), { recursive: true });
    process.env.PLOINKY_WEBMEET_MASTER_KEY = crypto.randomBytes(32).toString('base64');
    process.env.PLOINKY_WORKSPACE_ROOT = dir;
    process.env.WEBMEET_DATA_DIR = path.join(dir, '.data', 'webmeetAgent', 'data');
    return dir;
}

async function storeContext(dir) {
    const { createStoreContext } = await import('../../lib/webmeetStore.mjs');
    const context = await createStoreContext(dir);
    context.scriptaExplorerClient = async (_tool, args) => ({ ok: true, folderPath: args.folderPath });
    return context;
}

test('new room records carry no expiry', async (t) => {
    const dir = await freshWorkspace(t);
    const context = await storeContext(dir);
    const { createMeeting } = await import('../../lib/webmeetStore.mjs');
    const meeting = await createMeeting(context, { title: 'Scrum', roomType: 'team', authInfo: ADMIN_AUTH });
    const record = JSON.parse(await fs.readFile(path.join(context.meetingsDir, `${meeting.id}.json`), 'utf8'));
    assert.equal(Object.hasOwn(record, 'expiresAt'), false);
});

test('a room past a legacy expiresAt survives new store contexts and stays readable', async (t) => {
    const dir = await freshWorkspace(t);
    const context = await storeContext(dir);
    const { createMeeting } = await import('../../lib/webmeetStore.mjs');
    const meeting = await createMeeting(context, { title: 'Scrum Room', roomType: 'team', authInfo: ADMIN_AUTH });
    const recordPath = path.join(context.meetingsDir, `${meeting.id}.json`);
    const eventsPath = path.join(context.eventsDir, meeting.id);
    const record = JSON.parse(await fs.readFile(recordPath, 'utf8'));
    record.expiresAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await fs.writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);

    // Each MCP tool call builds a new store context; the old store purged here.
    const nextContext = await storeContext(dir);
    await fs.access(recordPath);
    await fs.access(eventsPath);
    const { getMeeting } = await import('../../lib/webmeetStore.mjs');
    const details = await getMeeting(nextContext, meeting.id, ADMIN_AUTH, { includeParticipants: false });
    assert.equal(details?.meeting?.id || details?.id, meeting.id);
});
