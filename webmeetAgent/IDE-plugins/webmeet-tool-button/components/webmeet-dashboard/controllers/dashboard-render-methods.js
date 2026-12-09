import {
    escapeHtml,
    formatDate,
    WEBMEET_ROOMS_CATEGORY_ID,
    WEBMEET_ROOMS_CATEGORY_NAME
} from '../services/dashboard-utils.js';
import { appendChatText } from '../services/chat-message-text.js';
import { computeChatLayout } from '../services/chat/chat-feed-layout.js';
import { attachMessageActions } from './chat-message-actions.js';
import { applyChatAvatar } from '../services/chat/chat-avatar.js';
import { cloneDashboardTemplate, appendChatAttachments } from './chat-attachment-view.js';
import { applyRecordExtras, decorateEntryExtras, entryActionContext, finishChatFeed, prepareChatFeed } from './chat-feed-extras.js';
import { isLocalEntry } from '../services/chat/chat-pins.js';
import { decorateMessage, highlightMessage } from './chat-message-view.js';
import { indexMessagesById, isTombstone, resolveReplyPreview } from '../services/chat/chat-reply.js';
import { applyEntryLayout, getJumpAnchor, isNearBottom, setJumpToLatestVisible } from './chat-feed-dom.js';
import {
    renderWebMeetAvatarPreview,
    WEBMEET_AVATAR_PRESETS
} from '../services/webmeet-avatar-override.js';
import {
    ensureAxiFaceLoaded,
    getLoadedAxiFaceGeneratedFaceStyles,
    loadAxiFaceGeneratedFacePalettes,
    loadAxiFaceGeneratedFaceStyles,
    loadAxiFacePacks
} from '../services/webmeet-profile-avatar-runtime.js';
import {
    AVATAR_SOURCE_MODES,
    deriveAvatarSourceMode,
    formatAvatarOptionLabel as formatSharedAvatarOptionLabel
} from '../services/avatar-settings-model.js';

function formatAvatarOptionLabel(value = '') {
    return formatSharedAvatarOptionLabel(value);
}

const chatFeedState = new WeakMap();

function isOwnEntry(entry, participantId) {
    if (entry?.viewerIsOwner === true) return true;
    const own = String(participantId || '').trim();
    return Boolean(own) && String(entry?.authorId || '').trim() === own;
}

/** The rendered node of a message (first occurrence of its id), or null. */
export function getChatFeedNode(target, id) {
    return chatFeedState.get(target)?.get(`${id}:0`)?.node || null;
}

/**
 * `lookup` is the whole loaded chat (tombstones included) used to resolve reply previews;
 * `handlers` is the message controller (reply, edit, delete, reactions); `editSession` keeps
 * the node being edited out of every refresh.
 */
export function renderChatFeed(owner, target, allEntries, {emptyMessage, knownTokens, participantId, lookup, handlers, editSession, extras = null} = {}) {
    const entries = (Array.isArray(allEntries) ? allEntries : []).filter((entry) => !isTombstone(entry));
    const byId = indexMessagesById(lookup || allEntries);
    const joined = Boolean(String(participantId || '').trim());
    editSession?.reconcile(new Set(entries.map((entry) => String(entry?.id || ''))));
    const previous = chatFeedState.get(target);
    const next = new Map();
    const ordered = [];
    const nearBottom = isNearBottom(target);
    const selection = target.ownerDocument?.getSelection?.();
    const selectingText = selection && !selection.isCollapsed
        && (target.contains(selection.anchorNode) || target.contains(selection.focusNode));
    const occurrences = new Map();
    const layout = computeChatLayout(entries);
    let lastKey = '';
    for (const [index, entry] of entries.entries()) {
        const id = String(entry?.id || `entry-${index}`);
        const occurrence = occurrences.get(id) || 0;
        occurrences.set(id, occurrence + 1);
        const key = `${id}:${occurrence}`;
        lastKey = key;
        const preview = resolveReplyPreview(entry, byId);
        const signature = JSON.stringify([entry, knownTokens, participantId, preview]);
        const cached = previous?.get(key);
        const editing = editSession?.isEditing(id) === true;
        const isDivider = Boolean(extras?.dividerId) && id === extras.dividerId && occurrence === 0;
        const entryLayout = isDivider ? { ...layout[index], grouped: false } : layout[index];
        if ((editing || cached?.signature === signature) && cached?.node.parentNode === target) {
            applyEntryLayout(cached, entryLayout);
            applyRecordExtras(cached, entry, isDivider, extras);
            next.set(key, cached);
            ordered.push(cached.node);
            continue;
        }
        const item = cloneDashboardTemplate(owner, 'chat-entry', '.webmeet-feed-item');
        if (!item) continue;
        const chatEntry = item.querySelector('.webmeet-chat-entry');
        const isEvent = String(entry?.kind || '') === 'event';
        chatEntry.classList.toggle('webmeet-chat-entry-event', isEvent);
        chatEntry.classList.toggle('webmeet-chat-entry-self', entry?.viewerIsOwner === true);
        item.querySelector('[data-role="chat-author"]').textContent = String(entry?.authorName || entry?.authorId || 'unknown');
        applyChatAvatar(item.querySelector('[data-role="chat-avatar"]'), entry);
        const timeLabel = item.querySelector('[data-role="chat-time"]');
        timeLabel.textContent = layout[index].timestamp;
        if (layout[index].tooltip) timeLabel.title = layout[index].tooltip;
        const groupedTime = document.createElement('span');
        groupedTime.className = 'webmeet-chat-grouped-time';
        groupedTime.textContent = layout[index].time;
        chatEntry.append(groupedTime);
        const status = item.querySelector('[data-role="chat-event-status"]');
        status.hidden = !isEvent;
        status.textContent = isEvent ? String(entry?.metadata?.status || 'pending') : '';
        const textContainer = item.querySelector('[data-role="chat-text"]');
        const messageText = formatChatEntryMessage(entry);
        appendChatText(textContainer, messageText, knownTokens);
        decorateMessage({
            item, chatEntry, textContainer, entry, preview, handlers, joined,
            onJump: (originalId) => highlightMessage(getChatFeedNode(target, originalId))
        });
        appendChatAttachments(owner, textContainer, entry);
        decorateEntryExtras({ item, chatEntry, entry, extras });
        if (!isLocalEntry(entry)) {
            attachMessageActions(chatEntry, { entry, text: messageText, node: item, joined, handlers, ...entryActionContext(extras, entry) });
        }
        const record = { signature, node: item, layoutKey: '', separator: null, newDivider: null };
        applyEntryLayout(record, entryLayout);
        applyRecordExtras(record, entry, isDivider, extras);
        next.set(key, record);
        ordered.push(item);
    }
    if (!ordered.length) {
        const cached = previous?.get('empty');
        if (cached?.signature === emptyMessage && cached.node.parentNode === target) return;
        const empty = document.createElement('div');
        empty.className = 'webmeet-chat-empty';
        empty.textContent = emptyMessage;
        next.set('empty', { signature: emptyMessage, node: empty });
        ordered.push(empty);
    }
    const jumpAnchor = getJumpAnchor(target);
    if (jumpAnchor) ordered.push(jumpAnchor);
    const retained = new Set(ordered);
    for (const node of Array.from(target.childNodes)) {
        if (!retained.has(node)) node.remove();
    }
    ordered.forEach((node, index) => {
        if (target.childNodes[index] !== node) target.insertBefore(node, target.childNodes[index] || null);
    });
    chatFeedState.set(target, next);
    if (!selectingText && (!previous || nearBottom)) {
        target.scrollTop = target.scrollHeight;
        setJumpToLatestVisible(target, false);
    } else if (lastKey && !previous?.has(lastKey) && !isOwnEntry(entries[entries.length - 1], participantId)) {
        setJumpToLatestVisible(target, true);
    }
}

export function filterChatEntries(entries, mode = 'normal') {
    const normalizedMode = mode === 'full' ? 'full' : 'normal';
    return (Array.isArray(entries) ? entries : []).filter((entry) => {
        if (isTombstone(entry)) return false;
        const isEvent = String(entry?.kind || 'user') === 'event';
        if (normalizedMode === 'full') return true;
        return !isEvent;
    });
}

function safeEventValue(value) {
    if (Array.isArray(value)) return value.map(safeEventValue);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value)
        .filter(([key]) => !/(?:^id$|(?:event|command|resource|chapter|paragraph|variant|widget|board|participant|meeting|room)Id$)/i.test(key)
            && !['targetRef', 'revision', 'path', 'folderPath', 'editorUrl'].includes(key))
        .map(([key, entry]) => [key, safeEventValue(entry)]));
}

function formatWorkspaceEvent(event, boardTitle = '') {
    if (!event?.action) return '';
    const payload = safeEventValue(event.payload || {});
    const payloadText = Object.keys(payload).length ? ` ${JSON.stringify(payload)}` : '';
    const workspaceText = String(boardTitle || '').trim() ? ` · ${String(boardTitle).trim()}` : '';
    return `/event ${event.action}${payloadText}${workspaceText}`;
}

function appendWorkspaceTitle(message, boardTitle = '') {
    const title = String(boardTitle || '').trim();
    if (!title) return String(message || '');
    return String(message || '').split('\n')
        .map((line) => line ? `${line} · ${title}` : line)
        .join('\n');
}

export function formatChatEntryMessage(entry = {}) {
    if (String(entry.kind || '') !== 'event') return String(entry.message || '');
    const boardTitle = String(entry.metadata?.boardTitle || '').trim();
    const events = Array.isArray(entry.metadata?.events) ? entry.metadata.events : [];
    if (events.length) {
        return events.map((event) => formatWorkspaceEvent(event, boardTitle)).filter(Boolean).join('\n');
    }
    let event = entry.metadata?.event;
    if (!event || typeof event !== 'object') {
        const raw = String(entry.message || '').replace(/^\/(?:event|robo)\s*/i, '').trim();
        if (raw.startsWith('{')) {
            try { event = JSON.parse(raw); } catch { event = null; }
        }
    }
    if (!event?.action) return appendWorkspaceTitle(entry.message, boardTitle);
    return formatWorkspaceEvent(event, boardTitle);
}

export const dashboardRenderMethods = {
    setRoomTransitionMessage(message, { render = true } = {}) {
        const text = String(message || '').trim();
        this.state.roomTransition = {
            active: Boolean(text),
            message: text
        };
        if (render) {
            this.renderMeetingSummary();
        }
    },

    clearRoomTransitionMessage({ render = true } = {}) {
        this.state.roomTransition = {
            active: false,
            message: ''
        };
        if (render) {
            this.renderMeetingSummary();
        }
    },

    buildRoomTransitionMessage(mode, roomName = '') {
        const title = String(roomName || '').trim() || 'room';
        if (mode === 'disconnecting') {
            return `Disconnecting from ${title}...`;
        }
        return `Connecting to ${title}...`;
    },

    setConnectingRoomTransition(roomName = '', options = {}) {
        this.setRoomTransitionMessage(this.buildRoomTransitionMessage('connecting', roomName), options);
    },

    setDisconnectingRoomTransition(roomName = '', options = {}) {
        this.setRoomTransitionMessage(this.buildRoomTransitionMessage('disconnecting', roomName), options);
    },

    getMeetingTitleById(meetingId, fallback = '') {
        const targetMeetingId = String(meetingId || '').trim();
        if (!targetMeetingId) {
            return String(fallback || '').trim();
        }
        const meeting = (this.state.meetings || []).find((entry) => String(entry?.id || '').trim() === targetMeetingId);
        return String(meeting?.title || fallback || '').trim();
    },

    renderAll() {
        const canManageRooms = this.canManageRooms();
        if (this.createRoomButton) {
            this.createRoomButton.classList.toggle('webmeet-hidden', !canManageRooms);
        }
        if (!canManageRooms) {
            this.state.showArchivedRooms = false;
        }
        if (this.archivedRoomsToggle) {
            this.archivedRoomsToggle.classList.toggle('webmeet-hidden', !canManageRooms);
        }
        if (this.showArchivedRoomsInput) {
            this.showArchivedRoomsInput.checked = Boolean(canManageRooms && this.state.showArchivedRooms);
        }
        this.renderRoomsCategory();
        this.renderMeetingList();
        this.renderMeetingSummary();
        this.renderFeedLists();
        this.renderAvatarControls?.();
    },

    setError(message) {
        const msg = String(message || '').trim();
        if (!msg) return;

        // Use local toast container inside modal
        if (this.toastContainer) {
            const toast = document.createElement('div');
            toast.className = 'webmeet-toast';
            toast.textContent = msg;
            this.toastContainer.appendChild(toast);
            setTimeout(() => {
                toast.remove();
            }, 3000);
            return;
        }

        // Fallback to global toast services
        if (typeof window.assistOS?.showToast === 'function') {
            window.assistOS.showToast(msg, 'error', 3000);
        } else if (typeof window.uiService?.showToast === 'function') {
            window.uiService.showToast(msg, { type: 'error', duration: 3000 });
        } else {
            alert(msg);
        }
    },

    renderRoomsCategory() {
        if (this.roomCategoryList) {
            this.roomCategoryList.innerHTML = `
            <div class="webmeet-list-item is-selected" data-room-category="${escapeHtml(WEBMEET_ROOMS_CATEGORY_ID)}">
                <div class="webmeet-list-item-header">
                    <strong>${escapeHtml(WEBMEET_ROOMS_CATEGORY_NAME)}</strong>
                </div>
            </div>
        `;
        }
    },

    renderMeetingList() {
        this.meetingListController.render(
            this.state.meetings,
            this.state.selectedMeetingId,
            this.state.meetingParticipantsById,
            this.canManageRooms(),
            this.state.joiningMeetingId,
            this.state.showArchivedRooms,
            this.state.chatUnreadByRoom
        );
    },

    renderAvatarControls() {
        const currentOverride = this.loadCurrentWebMeetAvatarOverride?.() || null;
        this.state.webMeetAvatarOverride = currentOverride;
        if (this.state.webMeetAvatarOverrideDraft === null && currentOverride) {
            this.state.webMeetAvatarOverrideDraft = currentOverride;
        }
        const draft = this.state.webMeetAvatarOverrideDraft === undefined
            ? currentOverride
            : this.state.webMeetAvatarOverrideDraft;
        const config = draft?.config || currentOverride?.config || this.state.session?.participant?.profileAvatar?.config || {};
        const loadedAxiFaceStyles = getLoadedAxiFaceGeneratedFaceStyles();
        const avatarStyles = loadedAxiFaceStyles.length > 0
            ? loadedAxiFaceStyles
            : (Array.isArray(this.state.axiFaceGeneratedFaceStyles) ? this.state.axiFaceGeneratedFaceStyles : []);
        const shouldLoadAvatarMetadata = !this.avatarMetadataLoaded
            && !this.avatarMetadataLoadFailed
            && !this.avatarMetadataLoadPromise
            && (avatarStyles.length === 0 || this.state.axiFacePacks.length === 0);
        if (shouldLoadAvatarMetadata) {
            this.avatarMetadataLoadPromise = Promise.all([
                loadAxiFaceGeneratedFaceStyles().catch(() => []),
                loadAxiFaceGeneratedFacePalettes().catch(() => []),
                loadAxiFacePacks().catch(() => [])
            ])
                .then(([styles, palettes, packs]) => {
                    this.avatarMetadataLoaded = true;
                    this.state.axiFaceGeneratedFaceStyles = styles;
                    this.state.axiFaceGeneratedFacePalettes = palettes;
                    this.state.axiFacePacks = packs;
                    this.avatarMetadataLoadPromise = null;
                    this.renderAvatarControls?.();
                })
                .catch(() => {
                    this.avatarMetadataLoadFailed = true;
                    this.avatarMetadataLoadPromise = null;
                });
        }
        if (
            typeof customElements !== 'undefined'
            && !customElements.get('axi-face')
            && !this.avatarRuntimeLoadFailed
            && !this.avatarRuntimeLoadPromise
        ) {
            this.avatarRuntimeLoadPromise = ensureAxiFaceLoaded()
                .then(() => {
                    this.avatarRuntimeLoadPromise = null;
                    if (customElements.get('axi-face')) {
                        this.renderAvatarControls?.();
                        return;
                    }
                    this.avatarRuntimeLoadFailed = true;
                })
                .catch(() => {
                    this.avatarRuntimeLoadPromise = null;
                    this.avatarRuntimeLoadFailed = true;
                });
        }
        if (this.avatarSettingsForm?.webSkelPresenter) {
            this.avatarSettingsForm.webSkelPresenter.setData({
                value: config,
                packs: this.state.axiFacePacks,
                generatedStyles: avatarStyles,
                palettes: this.state.axiFaceGeneratedFacePalettes,
                hiddenFields: [
                    'seed',
                    'assetMode',
                    'mode',
                    'thoughtMode',
                    'thought',
                    'animated',
                    'listen',
                    'complexity',
                    'src',
                    'theme'
                ],
                sourceModes: [
                    AVATAR_SOURCE_MODES.GENERATED,
                    AVATAR_SOURCE_MODES.PACK
                ],
                showPreview: true
            });
        }
        if (this.avatarSourceLabel) {
            this.avatarSourceLabel.textContent = currentOverride
                ? 'WebMeet browser override'
                : 'Profile avatar';
        }
        if (this.avatarQuickButton) {
            this.avatarQuickButton.classList.toggle('active', Boolean(currentOverride));
            this.avatarQuickButton.setAttribute('aria-expanded', this.state.avatarQuickMenuVisible ? 'true' : 'false');
            this.avatarQuickButton.title = currentOverride
                ? 'Avatar: WebMeet override'
                : 'Avatar state';
        }
        if (this.avatarQuickMenu) {
            const currentStyle = String(config.style || 'robot-soft').trim() || 'robot-soft';
            const currentSourceMode = deriveAvatarSourceMode(config);
            const currentPackSrc = String(config.packSrc || '').trim();
            const currentPresetId = this.findCurrentPresetId(config, currentOverride);
            const menuVisible = this.state.avatarQuickMenuVisible;
            const submenuVisible = menuVisible && this.state.avatarSubmenuVisible;
            this.avatarQuickMenu.classList.toggle('webmeet-hidden', !menuVisible);
            const mainMenuItems = this.buildAvatarMainMenuItems({
                currentPresetId,
                submenuVisible,
                avatarStyles,
                packs: this.state.axiFacePacks
            });
            const submenuItems = this.buildAvatarSubmenuItems({
                currentStyle,
                currentSourceMode,
                currentPackSrc,
                avatarStyles,
                packs: this.state.axiFacePacks
            });
            this.avatarQuickMenu.innerHTML = `<div class="webmeet-avatar-menu-main">${mainMenuItems.join('')}</div>${submenuItems}`;
        }
    },

    findCurrentPresetId(config, currentOverride) {
        if (!currentOverride) return '';
        const overrideConfig = currentOverride.config || {};
        for (const preset of WEBMEET_AVATAR_PRESETS) {
            const matches = Object.entries(preset.patch).every(([key, value]) => {
                return String(overrideConfig[key] || '') === String(value || '');
            });
            if (matches) return preset.id;
        }
        return '';
    },

    buildAvatarMainMenuItems({ currentPresetId, submenuVisible, avatarStyles, packs }) {
        const items = [];
        items.push('<div class="webmeet-avatar-menu-section">');
        for (const preset of WEBMEET_AVATAR_PRESETS) {
            const activeClass = preset.id === currentPresetId ? ' is-active' : '';
            const preview = this.renderAvatarPreviewThumbnail(preset.patch);
            items.push(
                `<button type="button" class="webmeet-avatar-menu-item${activeClass}" data-local-action="applyWebMeetAvatarPreset" data-avatar-preset="${escapeHtml(preset.id)}">` +
                `<span class="webmeet-avatar-menu-label">${escapeHtml(preset.label)}</span>` +
                `<span class="webmeet-avatar-menu-preview">${preview}</span>` +
                `</button>`
            );
        }
        items.push('</div>');

        const hasSubmenuItems = avatarStyles.length > 0 || packs.length > 0;
        if (hasSubmenuItems) {
            const submenuOpenClass = submenuVisible ? ' is-open' : '';
            items.push(
                `<button type="button" class="webmeet-avatar-menu-item webmeet-avatar-submenu-trigger${submenuOpenClass}" data-local-action="toggleAvatarSubmenu">` +
                `<span class="webmeet-avatar-menu-label">Choose avatar</span>` +
                `<span class="webmeet-avatar-menu-arrow">›</span>` +
                `</button>`
            );
        }

        return items;
    },

    buildAvatarSubmenuItems({ currentStyle, currentSourceMode, currentPackSrc, avatarStyles, packs }) {
        if (!this.state.avatarSubmenuVisible) return '';
        const items = [];
        items.push('<div class="webmeet-avatar-submenu-menu">');

        if (avatarStyles.length > 0) {
            items.push('<div class="webmeet-avatar-submenu-group-label">Styles</div>');
            items.push('<div class="webmeet-avatar-menu-section">');
            for (const style of avatarStyles) {
                const activeClass = currentSourceMode === AVATAR_SOURCE_MODES.GENERATED && style === currentStyle ? ' is-active' : '';
                const label = formatAvatarOptionLabel(style);
                const preview = this.renderAvatarPreviewThumbnail({ style, sourceMode: AVATAR_SOURCE_MODES.GENERATED, generated: true, src: '', packSrc: '' });
                items.push(
                    `<button type="button" class="webmeet-avatar-menu-item${activeClass}" data-local-action="applyWebMeetAvatarStyle" data-avatar-style="${escapeHtml(style)}">` +
                    `<span class="webmeet-avatar-menu-label">${escapeHtml(label)}</span>` +
                    `<span class="webmeet-avatar-menu-preview">${preview}</span>` +
                    `</button>`
                );
            }
            items.push('</div>');
        }

        if (packs.length > 0) {
            if (avatarStyles.length > 0) {
                items.push('<div class="webmeet-avatar-menu-divider"></div>');
            }
            items.push('<div class="webmeet-avatar-submenu-group-label">Packs</div>');
            items.push('<div class="webmeet-avatar-menu-section">');
            for (const pack of packs) {
                const manifestSrc = String(pack?.manifestSrc || '').trim();
                const activeClass = currentSourceMode === AVATAR_SOURCE_MODES.PACK && manifestSrc === currentPackSrc ? ' is-active' : '';
                const label = String(pack?.label || pack?.id || '').trim() || 'Pack';
                const preview = this.renderAvatarPreviewThumbnail({ sourceMode: AVATAR_SOURCE_MODES.PACK, generated: false, src: '', packSrc: manifestSrc });
                items.push(
                    `<button type="button" class="webmeet-avatar-menu-item${activeClass}" data-local-action="applyWebMeetAvatarPack" data-avatar-pack-src="${escapeHtml(manifestSrc)}">` +
                    `<span class="webmeet-avatar-menu-label">${escapeHtml(label)}</span>` +
                    `<span class="webmeet-avatar-menu-preview">${preview}</span>` +
                    `</button>`
                );
            }
            items.push('</div>');
        }

        items.push('</div>');
        return items.join('');
    },

    renderAvatarPreviewThumbnail(partialConfig) {
        const config = {
            agentId: 'preview',
            emotion: 'neutral',
            size: '24',
            thought: '',
            thoughtMode: 'none',
            mode: 'static',
            shape: 'circle',
            theme: 'auto',
            assetMode: 'img',
            seed: 'preview',
            style: 'robot-soft',
            palette: 'default',
            complexity: '',
            src: '',
            packSrc: '',
            generated: true,
            sourceMode: AVATAR_SOURCE_MODES.GENERATED,
            animated: false,
            listen: false,
            ...partialConfig
        };
        return renderWebMeetAvatarPreview(config);
    },

    renderMeetingSummary() {
        const canManageRooms = this.canManageRooms();
        const meeting = this.selectedMeeting;
        const isJoined = !!this.state.session?.participantIdentity;
        const isGuestEntryActive = Boolean(this.state.guestEntry?.active);
        const isArchivedMeeting = String(meeting?.status || '').trim().toLowerCase() === 'archived'
            || Boolean(String(meeting?.archivedAt || '').trim());
        const isArchiveReadOnlyView = Boolean(canManageRooms && meeting && isArchivedMeeting && !isJoined);
        const isLeaving = Boolean(this.state.leavingMeeting);
        const roomTransition = this.state.roomTransition || {};
        const isTransitioningRoom = Boolean(roomTransition.active);
        const roomTransitionMessage = String(roomTransition.message || '').trim();

        if (this.dashboardRoot) {
            this.dashboardRoot.classList.toggle('is-joined', isJoined);
            this.dashboardRoot.classList.toggle('is-guest-entry', isGuestEntryActive);
            this.dashboardRoot.classList.toggle('is-leaving-room', isLeaving);
            this.dashboardRoot.classList.toggle('is-room-transitioning', isTransitioningRoom);
            this.dashboardRoot.classList.toggle('is-archive-readonly', isArchiveReadOnlyView);
            this.dashboardRoot.setAttribute('aria-busy', isTransitioningRoom ? 'true' : 'false');
        }
        this.renderAvatarControls?.();
        if (this.exitOverlay) {
            this.exitOverlay.classList.toggle('webmeet-hidden', !isTransitioningRoom);
        }
        if (this.roomTransitionMessage) {
            this.roomTransitionMessage.textContent = roomTransitionMessage || 'Connecting to room...';
        }
        
        // Toggle welcome screen vs meeting UI
        if (this.welcomeScreen) {
            this.welcomeScreen.classList.toggle('webmeet-hidden', isJoined || isArchiveReadOnlyView || isGuestEntryActive);
        }
        if (this.meetingBar) {
            this.meetingBar.classList.toggle('webmeet-hidden', isGuestEntryActive || (!isJoined && !isArchiveReadOnlyView));
        }
        if (this.mainContent) {
            this.mainContent.classList.toggle('webmeet-hidden', isGuestEntryActive || (!isJoined && !isArchiveReadOnlyView));
        }
        if (!isJoined && this.state.videoGridFullscreen) {
            this.state.videoGridFullscreen = false;
        }
        this.applyChatSidebarVisibility();
        this.applyVideoGridFullscreenMode();
        this.applyMobilePanelState();
        
        this.meetingTitle.textContent = meeting?.title || 'None';
        this.meetingMeta.textContent = meeting ? formatDate(meeting.createdAt) : '';
        
        // Update active room title in header
        /*if (this.activeRoomTitle) {
            this.activeRoomTitle.textContent = meeting?.title || 'Select a room';
        }*/
        this.lifecycle.textContent = meeting?.status || 'Idle';
        this.joinStatus.textContent = isArchiveReadOnlyView ? 'Archived' : (isJoined ? 'Joined' : 'Not joined');
        this.joinPayload.value = this.state.session ? JSON.stringify(this.state.session, null, 2) : '';
        this.roomConnectionState.textContent = this.state.roomState;
        if (this.chatInput) {
            this.chatInput.disabled = isArchiveReadOnlyView;
            this.chatInput.placeholder = isArchiveReadOnlyView ? 'Archived room chat is read-only.' : 'Type a message...';
        }
        this.chatComponent?.roboSpeechInput?.sync?.();
        this.meetingNotesTranscription?.sync?.();
        this.renderMeetingNotesTranscriptionStatus?.();

        // Update icon button states
        if (this.micButton) {
            this.micButton.classList.toggle('active', this.state.media.microphone);
        }
        if (this.deafenButton) {
            const isDeafened = Boolean(this.state.mediaDeafened);
            this.deafenButton.classList.toggle('active', isDeafened);
            this.deafenButton.title = isDeafened ? 'Undeafen' : 'Deafen';
            this.deafenButton.setAttribute('aria-label', isDeafened ? 'Undeafen' : 'Deafen');
        }
        if (this.cameraButton) {
            this.cameraButton.classList.toggle('active', this.state.media.camera);
        }
        if (this.screenShareButton) {
            this.screenShareButton.classList.toggle('active', this.state.media.screen);
        }
        const mediaBusy = Object.values(this.state.mediaLoading || {}).some(Boolean) || isLeaving || isTransitioningRoom;
        const setMediaButtonLoading = (button, type) => {
            if (!button) return;
            const isLoading = Boolean(this.state.mediaLoading?.[type]);
            button.classList.toggle('is-loading', isLoading);
            button.disabled = mediaBusy;
            button.setAttribute('aria-busy', isLoading ? 'true' : 'false');
        };
        setMediaButtonLoading(this.micButton, 'microphone');
        if (this.deafenButton) {
            this.deafenButton.disabled = mediaBusy;
            this.deafenButton.setAttribute('aria-busy', 'false');
        }
        setMediaButtonLoading(this.cameraButton, 'camera');
        setMediaButtonLoading(this.screenShareButton, 'screen');
        if (this.leaveButton) {
            this.leaveButton.classList.toggle('is-loading', isLeaving);
            this.leaveButton.disabled = isLeaving || isTransitioningRoom;
            this.leaveButton.setAttribute('aria-busy', (isLeaving || isTransitioningRoom) ? 'true' : 'false');
        }
        if (this.mediaSettingsButton) {
            this.mediaSettingsButton.disabled = isLeaving || isTransitioningRoom;
        }
    },

    renderMeetingNotesTranscriptionStatus() {
        this.renderMeetingNotesBlackboardStatus?.();
        if (!this.meetingNotesStatus) return;
        const enabled = Boolean(this.state.session?.meetingNotes?.enabled);
        const activity = String(this.state.meetingNotesActivity?.phase || '');
        const activePhases = new Set(['queued', 'analyzing', 'updating', 'retrying', 'waiting_for_new_speech']);
        const status = activePhases.has(activity)
            ? activity
            : String(this.state.meetingNotesTranscriptionStatus || 'paused');
        const labels = {
            listening: 'Meeting Notes active — your speech is transcribed in the browser',
            queued: 'Meeting Notes editing — new discussion queued…',
            analyzing: 'Meeting Notes editing — analyzing the complete discussion…',
            updating: 'Meeting Notes editing — saving the document…',
            retrying: 'Meeting Notes editing — validating and retrying…',
            waiting_for_new_speech: 'Meeting Notes paused — analysis failed; waiting for new speech…',
            starting: 'Meeting Notes starting browser transcription…',
            reconnecting: 'Meeting Notes reconnecting browser transcription…',
            unsupported: 'Meeting Notes enabled — browser transcription is unavailable',
            error: 'Meeting Notes enabled — browser transcription needs attention',
            paused: 'Meeting Notes enabled — transcription starts while your microphone is on',
        };
        this.meetingNotesStatus.classList.toggle('webmeet-hidden', !enabled);
        this.meetingNotesStatus.dataset.status = status;
        this.meetingNotesStatus.textContent = labels[status] || labels.paused;
    },

    renderFeedLists() {
        const renderFeed = (target, entries, formatter, shouldScroll = false, emptyHtml = '<div class="webmeet-feed-item">No data yet.</div>') => {
            if (!target) return;
            const safeEntries = Array.isArray(entries) ? entries : [];
            target.innerHTML = safeEntries.map(formatter).join('') || emptyHtml;
            if (shouldScroll) {
                target.scrollTop = target.scrollHeight;
            }
        };

        const knownAgentTokens = this.chatComponent?.getKnownAgentTokens?.() || [];
        const meeting = this.selectedMeeting;
        const isArchiveReadOnlyView = Boolean(
            this.canManageRooms()
            && meeting
            && (String(meeting?.status || '').trim().toLowerCase() === 'archived' || Boolean(String(meeting?.archivedAt || '').trim()))
            && !this.state.session?.participantIdentity
        );
        const chatViewMode = this.state.chatViewMode === 'full' ? 'full' : 'normal';
        if (this.chatViewMode) this.chatViewMode.checked = chatViewMode === 'full';
        const visibleChat = filterChatEntries(this.state.chat, chatViewMode);
        this.chatComponent?.messages?.reconcile(this.state.chat);
        const extras = this.chatList ? prepareChatFeed(this, getChatFeedNode) : null;
        if (this.chatList) renderChatFeed(this, this.chatList, visibleChat, {
            extras,
            knownTokens: knownAgentTokens,
            participantId: this.state.session?.participantIdentity,
            lookup: this.state.chat,
            handlers: this.chatComponent?.messages,
            editSession: this.chatComponent?.messages?.editSession,
            emptyMessage: isArchiveReadOnlyView
                ? 'No messages in this archived room.'
                : 'No messages yet. Start the conversation.'
        });
        finishChatFeed(this, extras, visibleChat);

    }

};
