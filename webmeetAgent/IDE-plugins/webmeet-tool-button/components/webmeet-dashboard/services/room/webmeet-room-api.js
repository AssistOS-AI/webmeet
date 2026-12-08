function assertFunction(value, name) {
    if (typeof value !== 'function') {
        throw new Error(`Missing WebMeet room dependency: ${name}`);
    }
    return value;
}

function requireString(value, name) {
    const normalized = String(value || '').trim();
    if (!normalized) {
        throw new Error(`Missing WebMeet room field: ${name}`);
    }
    return normalized;
}

function optionalReplyToId(value) {
    const replyToId = String(value || '').trim();
    return replyToId ? { replyToId } : {};
}

function requireObject(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Missing WebMeet room field: ${name}`);
    }
    return value;
}

export class AuthenticatedWebMeetRoomApi {
    constructor(options = {}) {
        this.runTool = assertFunction(options.runTool, 'runTool');
    }

    async joinMeeting(payload = {}) {
        return this.runTool('webmeet_room_join', {
            ...payload,
            roomId: requireString(payload.roomId || payload.meetingId, 'roomId')
        });
    }

    async refreshJoinMaterial(payload = {}) {
        return this.joinMeeting(payload);
    }

    async leaveMeeting({ meetingId = '', roomId = '', participantId = '' } = {}) {
        return this.runTool('webmeet_room_leave', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId')
        });
    }

    async heartbeat({ meetingId = '', roomId = '', participantId = '' } = {}) {
        return this.runTool('webmeet_presence_heartbeat', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId')
        });
    }

    async publishAvatar({ meetingId = '', roomId = '', participantId = '', avatar = null } = {}) {
        return this.runTool('webmeet_participant_avatar_update', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId'),
            avatar: requireObject(avatar, 'avatar')
        });
    }

    async sendChat({ meetingId = '', roomId = '', message = '', replyToId = '' } = {}) {
        return this.runTool('webmeet_chat_send', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            message: requireString(message, 'message'),
            ...optionalReplyToId(replyToId)
        });
    }

}

export class GuestWebMeetRoomApi {
    constructor(options = {}) {
        this.runTool = assertFunction(options.runTool, 'runTool');
    }

    async joinMeeting(payload = {}) {
        return this.runTool('webmeet_room_join_guest', {
            ...payload,
            roomId: requireString(payload.roomId || payload.meetingId, 'roomId'),
            displayName: requireString(payload.displayName, 'displayName')
        });
    }

    async refreshJoinMaterial(payload = {}) {
        return this.joinMeeting(payload);
    }

    async leaveMeeting({ meetingId = '', roomId = '', participantId = '' } = {}) {
        return this.runTool('webmeet_room_leave', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId')
        });
    }

    async heartbeat({ meetingId = '', roomId = '', participantId = '' } = {}) {
        return this.runTool('webmeet_presence_heartbeat', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId')
        });
    }

    async publishAvatar({ meetingId = '', roomId = '', participantId = '', avatar = null } = {}) {
        return this.runTool('webmeet_participant_avatar_update', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId'),
            avatar: requireObject(avatar, 'avatar')
        });
    }

    async sendChat({ meetingId = '', roomId = '', participantId = '', message = '', replyToId = '' } = {}) {
        return this.runTool('webmeet_chat_send_guest', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId'),
            message: requireString(message, 'message'),
            ...optionalReplyToId(replyToId)
        });
    }

    async loadRoomState({ meetingId = '', roomId = '', participantId = '' } = {}) {
        return this.runTool('webmeet_room_guest_get', {
            roomId: requireString(roomId || meetingId, 'roomId'),
            participantId: requireString(participantId, 'participantId')
        });
    }
}

export function createWebMeetRoomApi(options = {}) {
    return options.guest
        ? new GuestWebMeetRoomApi(options)
        : new AuthenticatedWebMeetRoomApi(options);
}
