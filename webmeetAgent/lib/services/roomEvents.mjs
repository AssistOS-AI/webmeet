import { canViewMeetingRecord } from '../store/accessPolicy.mjs';
import { readRoomEventSlice } from '../store/eventLogs.mjs';
import { loadRoomRecord } from '../store/roomRecords.mjs';
import { getWebMeetEventId } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/webmeet-events.js';

// The room event feed a viewer may poll. Access is decided from the room
// record alone (no payload decrypt and no room write), then the log is read
// once. `nextCursor` is the id of the last returned event, the request cursor
// when nothing is new, and '' with `cursorFound: false` for an unknown cursor:
// the caller re-baselines with an empty cursor instead of looping on it.
export async function listRoomEventsForViewer(context, roomId, { afterId = '' } = {}, authInfo = null) {
    const record = await loadRoomRecord(context, roomId);
    if (!canViewMeetingRecord(record, authInfo)) {
        throw new Error('Meeting not found.');
    }
    const cursor = String(afterId || '').trim();
    const slice = await readRoomEventSlice(context, roomId, { afterId: cursor });
    if (cursor && !slice.cursorFound) {
        return { events: [], nextCursor: '', cursorFound: false };
    }
    let nextCursor = cursor;
    for (const encoded of slice.events) {
        try {
            nextCursor = getWebMeetEventId(encoded) || nextCursor;
        } catch {
            // An event that cannot be parsed never moves the cursor.
        }
    }
    return { events: slice.events, nextCursor, cursorFound: true };
}
