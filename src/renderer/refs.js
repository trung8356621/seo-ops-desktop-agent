// V0.6 WP9 — renderer twin of main/core/plans/references.js autocompleteQuery (the renderer bundle has no access
// to main-process modules). `$` is the reference prefix; legacy `§` still works. Prices ("$100") never trigger.
export const KINDS = ['Plan', 'Article', 'Keyword', 'Topic', 'Task'];

export function autocompleteQuery(textBeforeCaret) {
  const m = String(textBeforeCaret || '').match(/(?:^|[\s(\[{,;"'“])([$§])([^\s$§]*)$/);
  if (!m) return null;
  const rest = m[2];
  if (rest === '') return { kind: null, query: '', raw: m[1] };
  const km = rest.match(/^([A-Za-z]+)(?::(\S*))?$/);
  if (!km) return null;
  const word = km[1].toLowerCase();
  const exact = KINDS.find((k) => k.toLowerCase() === word);
  if (km[2] !== undefined) return exact ? { kind: exact, query: km[2], raw: m[1] + rest } : null;
  const partial = KINDS.filter((k) => k.toLowerCase().startsWith(word));
  if (!partial.length) return null;
  return { kind: partial.length === 1 ? partial[0] : null, query: '', raw: m[1] + rest };
}

/** Replaces the trailing reference fragment (the one autocompleteQuery matched) with the picked tag. */
export function insertTag(text, tag) {
  return String(text || '').replace(/([$§])[^\s$§]*$/, `${tag} `);
}
