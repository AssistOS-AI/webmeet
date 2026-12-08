// Who may do what with a message, decided from the server-projected flags only.

export function hasAttachments(entry) {
    return Array.isArray(entry?.metadata?.attachments) && entry.metadata.attachments.length > 0;
}

/** Only the owner edits a plain text message; the server enforces the same rule. */
export function canEditEntry(entry) {
    return entry?.viewerIsOwner === true
        && String(entry?.kind || 'user') === 'user'
        && !entry?.deletedAt
        && !hasAttachments(entry);
}

export function canDeleteEntry(entry) {
    return entry?.viewerCanDelete === true && !entry?.deletedAt;
}

/** Audit (`event`) messages take no reactions or replies. */
export function canReactToEntry(entry, joined) {
    return joined === true && String(entry?.kind || 'user') === 'user' && !entry?.deletedAt;
}

export function canReplyToEntry(entry, joined) {
    return canReactToEntry(entry, joined);
}
