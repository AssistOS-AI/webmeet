// Tool calls for message changes. Guests use the `_guest` variants, which also carry the
// joined participant id; authenticated callers never send identity fields.

const BASE_TOOLS = Object.freeze({
    send: 'webmeet_chat_send',
    edit: 'webmeet_chat_edit',
    delete: 'webmeet_chat_delete',
    react: 'webmeet_chat_react'
});

export function chatToolName(action, guest = false) {
    const base = BASE_TOOLS[action];
    if (!base) throw new Error(`Unknown chat action "${action}".`);
    return guest ? `${base}_guest` : base;
}

/**
 * `input`: { roomId, participantId, guest, messageId, message, emoji, reaction, replyToId }.
 * Returns `{ name, args }`.
 */
export function buildChatToolCall(action, input = {}) {
    const guest = input.guest === true;
    const args = { roomId: String(input.roomId || '').trim() };
    if (!args.roomId) throw new Error('Select a meeting first.');
    if (guest) {
        args.participantId = String(input.participantId || '').trim();
        if (!args.participantId) throw new Error('Join the meeting first.');
    }
    if (action !== 'send') args.messageId = String(input.messageId || '').trim();
    if (action === 'send' || action === 'edit') args.message = String(input.message ?? '');
    if (action === 'react') {
        args.emoji = String(input.emoji || '');
        args.action = input.reaction === 'remove' ? 'remove' : 'add';
    }
    if (action === 'send' && input.replyToId) args.replyToId = String(input.replyToId);
    return { name: chatToolName(action, guest), args };
}
