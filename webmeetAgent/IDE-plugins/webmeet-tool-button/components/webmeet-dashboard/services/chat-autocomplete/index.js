export { findTriggerAt } from './find-trigger.js';
export {
    escapeHtml,
    extractMentionTokenAt,
    findMentionRanges,
    normalizeMentionToken,
    renderComposerMentionOverlayHtml,
    renderMessageWithMentionHighlights
} from './mention-highlights.js';
export {
    applyWorkspacePathSelection,
    createWorkspacePathsProvider
} from './workspace-paths-provider.js';
export { createExplorerSearchAdapter } from './explorer-search-adapter.js';
export { createChatAutocomplete } from './chat-autocomplete.js';
export { applyEmojiSelection, createEmojiShortcodeProvider } from './emoji-shortcode-provider.js';
export { applyParticipantSelection, createParticipantMentionProvider } from './participant-mention-provider.js';
