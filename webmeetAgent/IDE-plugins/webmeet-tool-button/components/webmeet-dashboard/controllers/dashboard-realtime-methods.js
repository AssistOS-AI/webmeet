import { normalizeAvatarConfig } from '../services/webmeet-profile-avatar-runtime.js';
import { buildWebMeetAvatarSource } from '../services/webmeet-avatar-override.js';
import {
    WEBMEET_EVENT_TYPES,
    parseWebMeetEvent
} from '../services/webmeet-events.js';
import { ROOM_EVENT_TYPES } from '../services/room/webmeet-room-events.js';
import { runWebMeetTool } from '../services/webmeet-api-client.js';
import { fromPeerChatMessage } from '../services/chat/chat-message-wire.js';
import { ChatSyncController, keepLocalChatEntries } from './chat-sync-controller.js';
import { ChatTypingController } from '../services/chat/chat-typing.js';

export const dashboardRealtimeMethods = {
    usesLiveRosterForWorkspaceEvent(payload = {}) {
        const eventMeetingId = String(payload?.meetingId || '').trim();
        const activeMeetingId = String(this.state.session?.meeting?.id || this.state.selectedMeetingId || '').trim();
        if (!eventMeetingId || !activeMeetingId || eventMeetingId !== activeMeetingId) {
            return false;
        }
        return Boolean(this.room || this.state.roomState === 'Connected');
    },

    syncConnectedRoomRosterFromWorkspaceEvent() {
        if (this.room) {
            this.syncParticipantsFromRoom(this.room);
            return;
        }
        this.renderMeetingList();
    },

    bindRoomEventHandlers() {
        if (this.roomEventHandlersBound) {
            return;
        }
        this.roomEventHandlersBound = true;
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.WORKSPACE_INVALIDATED, (event) => {
            if (event?.detail?.source === 'authenticated-workspace') this.scheduleWorkspaceMeetingsRefresh();
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.CREATED, (event) => {
            const source = String(event?.detail?.source || '').trim();
            if (source === 'authenticated-workspace') {
                this.scheduleWorkspaceMeetingsRefresh();
            }
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.PARTICIPANT_JOINED, (event) => {
            const detail = event?.detail || {};
            const source = String(detail.source || '').trim();
            const parsed = detail.parsed || null;
            if (!parsed) return;
            if (source === 'authenticated-workspace') {
                if (this.usesLiveRosterForWorkspaceEvent(parsed.payload)) {
                    this.syncConnectedRoomRosterFromWorkspaceEvent();
                    return;
                }
                this.scheduleWorkspaceRosterRefresh(parsed.payload?.meetingId);
                return;
            }
            void this.handleParticipantRosterEvent({ data: parsed.encoded });
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.PARTICIPANT_LEFT, (event) => {
            const detail = event?.detail || {};
            const source = String(detail.source || '').trim();
            const parsed = detail.parsed || null;
            if (!parsed) return;
            if (source === 'authenticated-workspace') {
                if (this.usesLiveRosterForWorkspaceEvent(parsed.payload)) {
                    this.syncConnectedRoomRosterFromWorkspaceEvent();
                    return;
                }
                this.scheduleWorkspaceRosterRefresh(parsed.payload?.meetingId);
                return;
            }
            void this.handleParticipantRosterEvent({ data: parsed.encoded });
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.ARCHIVED, (event) => {
            if (event?.detail?.source === 'authenticated-workspace') {
                this.webMeetRoom.requestWorkspaceRevalidation();
                return;
            }
            const payload = event?.detail?.payload || event?.detail?.parsed?.payload || {};
            const meetingId = String(payload?.meetingId || payload?.roomId || event?.detail?.parsed?.room || '').trim();
            const activeMeetingId = String(this.state.session?.meeting?.id || this.state.selectedMeetingId || '').trim();
            const appliesToCurrentRoom = !meetingId || !activeMeetingId || meetingId === activeMeetingId;
            if (!appliesToCurrentRoom) {
                this.scheduleWorkspaceMeetingsRefresh();
                return;
            }
            const archivedById = String(payload?.archivedById || '').trim();
            const archivedByName = String(payload?.archivedByName || '').trim();
            const currentActorId = String(this.webMeetRoom?.getCurrentActorId?.() || '').trim();
            const archivedByCurrentActor = Boolean(archivedById && currentActorId && archivedById === currentActorId);
            const message = archivedByCurrentActor
                ? ''
                : (archivedByName ? `Room was archived by ${archivedByName}.` : 'Room was archived by an admin.');
            (async () => {
                await this.leaveMeeting?.({ skipConfirmation: true }).catch(() => {});
                this.scheduleWorkspaceMeetingsRefresh();
                if (message) {
                    this.setError(message);
                }
            })();
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.AVATAR_PROJECTED, (event) => {
            const detail = event?.detail || {};
            const source = String(detail.source || '').trim();
            const parsed = detail.parsed || null;
            const payload = detail.payload && typeof detail.payload === 'object'
                ? detail.payload
                : null;
            if (source === 'livekit' && parsed) {
                this.applyRealtimeParticipantAvatar?.(payload || parsed.payload);
                this.renderParticipantLayout();
                this.renderMeetingList();
                return;
            }
            if (source === 'local-avatar' && payload) {
                this.applyRealtimeParticipantAvatar?.(payload);
                this.renderParticipantLayout();
                this.renderMeetingList();
            }
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.CHAT, (event) => {
            const detail = event?.detail || {};
            const payload = detail.payload && typeof detail.payload === 'object'
                ? detail.payload
                : null;
            this.applyPeerChatMessage(payload?.message);
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.CHAT_TYPING, (event) => {
            const payload = event?.detail?.payload || event?.detail?.parsed?.payload || {};
            this.applyPeerChatTyping(payload);
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.JOINED, () => {
            this.syncChatPolling();
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.LEFT, () => {
            this.clearChatTyping();
            this.syncChatPolling();
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.CHAT_CHANGED, (event) => {
            // A server hint only: the payload content is never applied, the chat is re-read.
            const payload = event?.detail?.payload || {};
            const hintMeetingId = String(payload.meetingId || '').trim();
            const activeMeetingId = String(this.state.session?.meeting?.id || this.state.selectedMeetingId || '').trim();
            if (hintMeetingId && activeMeetingId && hintMeetingId !== activeMeetingId) return;
            this.scheduleChatReload('hint');
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.BLACKBOARD_UPDATED, (event) => {
            void this.handleBlackboardUpdatedEvent?.(event);
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.BLACKBOARD_COMMAND_STATUS, (event) => {
            void this.updateRoboCommandStatus?.(event?.detail?.payload || {}, { publish: false });
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.TRANSCRIPT, () => {
            this.runBestEffortRealtimeRefresh(() => this.refreshMeetingDetailsFromRealtimeEvent());
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.AGENT_ATTACHED, (event) => {
            const source = String(event?.detail?.source || '').trim();
            if (source === 'authenticated-workspace') {
                this.scheduleWorkspaceRosterRefresh(event?.detail?.parsed?.payload?.meetingId);
                return;
            }
            this.runBestEffortRealtimeRefresh(() => this.refreshMeetingDetailsFromRealtimeEvent());
        });
        this.webMeetRoom.addEventListener(ROOM_EVENT_TYPES.RECORDING_STARTED, () => {
            this.runBestEffortRealtimeRefresh(() => this.refreshMeetingDetailsFromRealtimeEvent());
        });
    },

    // A LiveKit `chat` payload is peer-controlled. It may insert an unknown id and may
    // replace only an existing audit (`kind: "event"`) entry from the same sender; it never
    // replaces a user message or a tombstone, and it never carries viewer flags.
    applyPeerChatMessage(rawMessage) {
        if (!rawMessage || typeof rawMessage !== 'object') return false;
        const message = fromPeerChatMessage(rawMessage, { canDelete: this.canManageRooms?.() === true });
        if (!message) return false;
        const messageId = String(message.id || '').trim();
        if (rawMessage.deletedAt || rawMessage.deletedBy) return false;
        this.state.chat = Array.isArray(this.state.chat) ? this.state.chat : [];
        const existingIndex = messageId
            ? this.state.chat.findIndex((entry) => String(entry?.id || '').trim() === messageId)
            : -1;
        if (existingIndex >= 0) {
            const existing = this.state.chat[existingIndex];
            const sameSender = String(existing?.authorId || '').trim() === String(message.authorId || '').trim();
            if (existing?.kind !== 'event' || message.kind !== 'event' || !sameSender) return false;
            this.state.chat[existingIndex] = message;
        } else {
            this.state.chat.push(message);
        }
        this.chatTyping?.remove(message.authorId);
        // Marks the insert as a newer local fact so an older in-flight reload cannot erase it.
        this.chatSyncController?.noteLocalMutation();
        this.renderFeedLists();
        return true;
    },

    // Trusted tool-result path: replace or insert by id, then re-render.
    upsertChatMessage(message) {
        if (!message || typeof message !== 'object') return;
        const messageId = String(message.id || '').trim();
        this.state.chat = Array.isArray(this.state.chat) ? this.state.chat : [];
        const index = messageId
            ? this.state.chat.findIndex((entry) => String(entry?.id || '').trim() === messageId)
            : -1;
        if (index >= 0) this.state.chat[index] = message;
        else this.state.chat.push(message);
        this.chatSyncController?.noteLocalMutation();
        // The local user just sent: the next input may publish typing again at once.
        this.chatTyping?.stopLocal();
        this.renderFeedLists();
    },

    ensureChatTyping() {
        if (this.chatTyping) return this.chatTyping;
        this.chatTyping = new ChatTypingController({
            publish: ({ meetingId, participantId }) => this.publishRealtimePayload({
                type: WEBMEET_EVENT_TYPES.CHAT_TYPING,
                meetingId,
                participantId
            }),
            canSend: () => {
                const joinedId = String(this.state.session?.meeting?.id || '').trim();
                const selectedId = String(this.state.selectedMeetingId || '').trim();
                return Boolean(joinedId && joinedId === selectedId)
                    && Boolean(this.room)
                    && this.state.roomState === 'Connected';
            },
            getSelfId: () => String(this.state.session?.participantIdentity || '').trim(),
            getMeetingId: () => String(this.state.session?.meeting?.id || '').trim(),
            resolveName: (id) => {
                const entry = (Array.isArray(this.state.participants) ? this.state.participants : [])
                    .find((item) => String(item?.identity || item?.participantId || item?.id || '').trim() === id);
                const remote = this.room?.remoteParticipants?.get?.(id);
                return String(entry?.name || entry?.displayName || remote?.name || '').trim();
            }
        });
        return this.chatTyping;
    },

    // Composer hook: call on every non-empty input. Publishes at most once per 3 s,
    // only while connected to LiveKit for the selected room.
    notifyChatTyping() {
        return this.ensureChatTyping().notifyLocalInput();
    },

    // Peer payloads were already checked against the LiveKit sender by the room.
    applyPeerChatTyping(payload = {}) {
        const meetingId = String(payload?.meetingId || '').trim();
        const activeMeetingId = String(this.state.session?.meeting?.id || '').trim();
        if (!meetingId || meetingId !== activeMeetingId) return false;
        return this.ensureChatTyping().receive(payload?.participantId);
    },

    clearChatTyping() {
        this.chatTyping?.clear();
    },

    ensureChatSyncController() {
        if (this.chatSyncController) return this.chatSyncController;
        this.chatSyncController = new ChatSyncController({
            runTool: (name, args) => runWebMeetTool(name, args),
            getContext: () => ({
                roomId: String(this.state.selectedMeetingId || '').trim(),
                participantId: String(this.state.session?.participantIdentity || '').trim(),
                guest: this.isGuestSession(),
                connected: Boolean(this.room) || this.state.roomState === 'Connected',
                chatVisible: this.state.chatSidebarVisible !== false,
            }),
            applyMessages: (roomId, messages) => {
                if (String(this.state.selectedMeetingId || '').trim() !== roomId) return;
                const previousIds = new Set((Array.isArray(this.state.chat) ? this.state.chat : [])
                    .map((entry) => String(entry?.id || '').trim()));
                for (const entry of messages) {
                    const id = String(entry?.id || '').trim();
                    if (id && !previousIds.has(id)) this.chatTyping?.remove(entry?.authorId);
                }
                this.state.chat = keepLocalChatEntries(messages, this.state.chat, roomId);
                this.renderFeedLists();
            },
        });
        return this.chatSyncController;
    },

    scheduleChatReload(reason = '') {
        if (this.webMeetRoom?.disposed) return;
        this.ensureChatSyncController().scheduleReload(reason);
    },

    startChatSync() {
        if (this.webMeetRoom?.disposed) return;
        this.ensureChatSyncController().start();
    },

    syncChatPolling() {
        this.chatSyncController?.sync();
    },

    stopChatSync() {
        this.chatSyncController?.dispose();
        this.chatSyncController = null;
        this.chatTyping?.dispose();
        this.chatTyping = null;
    },

    async publishRealtimePayload(payload) {
        return this.webMeetRoom.publishRealtimePayload(payload);
    },

    startWorkspaceEvents() {
        this.webMeetRoom.startWorkspaceEvents();
    },

    stopWorkspaceEvents() {
        this.webMeetRoom.stopWorkspaceEvents();
        this.clearWorkspaceMeetingsRefreshTimer();
        this.clearWorkspaceRosterRefreshTimer();
        this.meetingListLoadSeq = (this.meetingListLoadSeq || 0) + 1;
    },

    emitWebMeetInternalEvent(source, eventData = '', meta = {}) {
        const parsed = this.webMeetRoom.handleIncomingEvent(source, eventData, meta);
        this.handleWebMeetInternalEvent({
            source,
            parsed,
            event: parsed?.encoded || ''
        });
        return parsed;
    },

    handleWebMeetInternalEvent(detail = {}) {
        const parsed = detail?.parsed || null;
        if (!parsed) return;
        const source = String(detail?.source || '').trim();
        const type = parsed.type;
        const payload = parsed.payload || {};
        const meetingId = String(payload?.meetingId || parsed.room || '').trim();
        const selectedMeetingId = String(this.selectedMeeting?.id || this.state.selectedMeetingId || '').trim();
        if (meetingId && selectedMeetingId && meetingId !== selectedMeetingId && source !== 'authenticated-workspace') {
            return;
        }
        if (type === WEBMEET_EVENT_TYPES.MEETING_RENAMED) {
            this.applyMeetingRename(
                payload?.meetingId,
                payload?.title,
                payload?.createdAt || ''
            );
            if (source === 'authenticated-workspace') {
                this.scheduleWorkspaceMeetingsRefresh();
            }
            return;
        }
        if (type === WEBMEET_EVENT_TYPES.MEETING_ARCHIVED) {
            // MEETING_ARCHIVED is already normalized and handled as ROOM_EVENT_TYPES.ARCHIVED.
            // Keeping this branch would process the same incoming event twice for LiveKit events.
            this.scheduleWorkspaceMeetingsRefresh();
            return;
        }
        if (type === WEBMEET_EVENT_TYPES.MEETING_NOTES_SETTINGS_CHANGED) {
            if (!meetingId || meetingId !== String(this.state.session?.meeting?.id || '').trim()) return;
            void runWebMeetTool('webmeet_room_get', {
                roomId: meetingId,
                includeParticipants: false,
            })
                .then((result) => {
                    const meetingNotes = result?.meetingNotes;
                    if (!meetingNotes || !this.state.session) return;
                    this.state.session.meetingNotes = {
                        ...(this.state.session.meetingNotes || {}),
                        ...meetingNotes,
                    };
                    this.meetingNotesTranscription?.sync?.();
                    this.renderMeetingSummary();
                })
                .catch(() => {});
            return;
        }
        if (type === WEBMEET_EVENT_TYPES.MEETING_NOTES_ACTIVITY) {
            if (!meetingId || meetingId !== String(this.state.session?.meeting?.id || '').trim()) return;
            this.state.meetingNotesActivity = {
                phase: String(payload?.phase || ''),
                pendingSegmentCount: Math.max(0, Number(payload?.pendingSegmentCount || 0)),
                analysisRevision: Math.max(0, Number(payload?.analysisRevision || 0)),
                updatedAt: String(parsed.createdAt || ''),
            };
            this.renderMeetingNotesTranscriptionStatus?.();
            return;
        }
        if (source === 'livekit' && type === WEBMEET_EVENT_TYPES.PARTICIPANT_AVATAR_REQUEST) {
            const requesterParticipantId = String(
                detail?.meta?.participantId
                || payload?.participantId
                || ''
            ).trim();
            const localParticipantId = String(this.state.session?.participantIdentity || this.room?.localParticipant?.identity || '').trim();
            if (!requesterParticipantId || !localParticipantId || requesterParticipantId === localParticipantId) {
                return;
            }
            void this.webMeetRoom.republishAvatarProjection().catch(() => {});
            return;
        }
        if ([WEBMEET_EVENT_TYPES.AGENT_DETACHED, WEBMEET_EVENT_TYPES.RESOURCE_CREATED, WEBMEET_EVENT_TYPES.RESOURCE_REMOVED, WEBMEET_EVENT_TYPES.CHAT_MESSAGE_CREATED].includes(type)) {
            this.runBestEffortRealtimeRefresh(() => this.refreshMeetingDetailsFromRealtimeEvent());
            return;
        }
        if (type === WEBMEET_EVENT_TYPES.PROFILE_AVATAR_UPDATED) {
            this.handleProfileAvatarWorkspaceEvent({ data: parsed.encoded });
            return;
        }
        if (type === WEBMEET_EVENT_TYPES.MEETING_CREATED) {
            this.scheduleWorkspaceMeetingsRefresh();
        }
    },

    async handleAvatarSettingsUpdated(event) {
        if (this.isGuestSession()) return;
        if (String(event?.detail?.type || '').trim() !== 'profile') return;
        const eventUserId = String(event?.detail?.userId || '').trim();
        const currentUserId = String(this.currentActor?.id || '').trim();
        const hasInlineAvatar = Object.prototype.hasOwnProperty.call(event?.detail || {}, 'enabled')
            || Object.prototype.hasOwnProperty.call(event?.detail || {}, 'config');
        if (eventUserId && currentUserId && eventUserId !== currentUserId) {
            if (!hasInlineAvatar) return;
            const profileAvatar = {
                enabled: event.detail.enabled !== false,
                config: normalizeAvatarConfig(event.detail.config, `profile:${eventUserId}`),
                fallbackLetter: '',
                updatedAt: new Date().toISOString()
            };
            this.applyRealtimeParticipantAvatar?.({
                meetingId: String(this.state.session?.meeting?.id || this.state.selectedMeetingId || '').trim(),
                userId: eventUserId,
                profileAvatar
            });
            this.renderParticipantLayout();
            this.renderMeetingList();
            return;
        }
        if (!this.state.session?.participantIdentity) return;
        try {
            const currentOverride = this.loadCurrentWebMeetAvatarOverride?.() || null;
            this.state.webMeetAvatarOverride = currentOverride;
            let effectiveSourceAvatar = null;
            if (hasInlineAvatar) {
                const participantId = String(this.state.session?.participantIdentity || '').trim();
                const userId = String(currentUserId || event?.detail?.config?.agentId?.replace(/^profile:/, '') || '').trim();
                const fallbackAvatarId = `profile:${userId || participantId}`;
                const profileSourceAvatar = {
                    enabled: event.detail.enabled !== false,
                    config: normalizeAvatarConfig(event.detail.config, fallbackAvatarId),
                    fallbackLetter: '',
                    user: userId ? { id: userId } : null,
                    updatedAt: new Date().toISOString()
                };
                effectiveSourceAvatar = buildWebMeetAvatarSource({
                    profileAvatar: profileSourceAvatar,
                    override: currentOverride,
                    userId,
                    participantId
                });
                const profileAvatar = this.webMeetRoom.buildAvatarProjection(effectiveSourceAvatar, participantId);
                this.applyRealtimeParticipantAvatar?.({
                    meetingId: String(this.state.session?.meeting?.id || this.state.selectedMeetingId || '').trim(),
                    participantId,
                    userId,
                    profileAvatar
                });
                this.renderParticipantLayout();
                this.renderMeetingList();
                await this.webMeetRoom.publishAvatarProjection(profileAvatar, effectiveSourceAvatar);
                this.syncVoiceResponsiveAvatar?.();
            }
            await this.publishCurrentParticipantAvatar(hasInlineAvatar
                ? {
                    force: true,
                    avatar: effectiveSourceAvatar,
                    skipRealtime: true
                }
                : { force: true });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error || 'Avatar update failed.');
            this.setError(`Profile avatar was saved, but WebMeet could not publish the room avatar: ${message}`);
        }
    },

    handleProfileAvatarWorkspaceEvent(event) {
        const payload = parseWebMeetEvent(event?.data).payload;
        const userId = String(payload?.userId || '').trim();
        if (!userId) return;
        const currentUserId = String(this.currentActor?.id || '').trim();
        if (
            currentUserId
            && userId === currentUserId
            && this.state.session?.participantIdentity
            && !this.isGuestSession()
        ) {
            const currentOverride = this.loadCurrentWebMeetAvatarOverride?.() || null;
            this.state.webMeetAvatarOverride = currentOverride;
            if (!currentOverride) {
                this.participantLayoutController?.refreshAvatarForUser?.(userId);
            }
            void this.publishCurrentParticipantAvatar({ force: true }).catch((error) => {
                const message = error instanceof Error ? error.message : String(error || 'Avatar update failed.');
                this.setError(`Profile avatar changed, but WebMeet could not publish the room avatar: ${message}`);
            });
        }
    }
};
