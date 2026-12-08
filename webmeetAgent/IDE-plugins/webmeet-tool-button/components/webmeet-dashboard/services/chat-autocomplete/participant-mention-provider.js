const MAX_SUGGESTIONS = 5;

/**
 * A "People" group under the existing `@` trigger. Selecting inserts `@Display Name` as plain
 * text. It is never a file reference, an agent tag or a routing instruction (DS008): the
 * result carries no `token`, so the composer does not record it as a mention, and a name that
 * would read as a `@file:` reference is not offered at all.
 */
export function applyParticipantSelection(value, name, triggerInfo) {
    const text = typeof value === 'string' ? value : '';
    const start = Number.isInteger(triggerInfo?.triggerIndex) ? triggerInfo.triggerIndex : -1;
    if (start < 0 || text.charAt(start) !== '@' || !name) return null;
    const end = start + 1 + String(triggerInfo?.token || '').length;
    const tail = text.slice(end);
    const insert = `@${name}${/^\s/.test(tail) ? '' : ' '}`;
    return {
        value: text.slice(0, start) + insert + tail,
        cursor: start + insert.length
    };
}

function usableName(entry) {
    if (!entry || entry.isAgent === true || entry.kind === 'agent' || entry.attributes?.webmeetAgent === 'true') return '';
    const name = String(entry.name ?? entry.displayName ?? '').replace(/\s+/g, ' ').trim();
    if (!name || name === String(entry.id ?? '').trim()) return '';
    if (/^file:/i.test(name) || name.includes('\u0000')) return '';
    return name;
}

export function createParticipantMentionProvider({ getParticipants } = {}) {
    if (typeof getParticipants !== 'function') return null;
    return {
        trigger: '@',
        groupLabel: 'People',
        getSuggestions(value, caret, triggerInfo) {
            const token = String(triggerInfo?.token || '');
            if (triggerInfo?.trigger !== '@' || /^file:/i.test(token) || token.includes('/')) return [];
            const needle = token.toLowerCase();
            const seen = new Set();
            const matches = [];
            for (const entry of getParticipants() || []) {
                const name = usableName(entry);
                const lowered = name.toLowerCase();
                if (!name || seen.has(lowered)) continue;
                if (needle && !lowered.startsWith(needle) && !lowered.includes(` ${needle}`)) continue;
                seen.add(lowered);
                matches.push(name);
                if (matches.length >= MAX_SUGGESTIONS) break;
            }
            return matches.map((name) => ({
                label: name,
                description: 'Person',
                group: 'People',
                applySelection: (current, currentTriggerInfo) => applyParticipantSelection(current, name, currentTriggerInfo)
            }));
        }
    };
}
