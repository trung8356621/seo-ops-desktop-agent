/**
 * Separates user-facing prose from internal structured contracts in provider text.
 * `manager-output` fences (and any fenced or bare JSON carrying a native-manager schema) are internal: they are
 * buffered, validated and rendered through typed components by the main process, never shown raw. An unclosed
 * fence (still streaming) is hidden too; its size is reported so the UI can show progress.
 */
const FENCE = /```[ \t]*([\w-]*)[^\n]*\n([\s\S]*?)(```|$)/g;
const INTERNAL_LANG = new Set(['manager-output', 'native-manager', 'plan-v2']);
const SCHEMA = /"schema"\s*:\s*"native-manager\.output\.v\d"/;

export function userFacingText(text) {
  const src = String(text || '');
  let structuredChars = 0;
  let prose = src.replace(FENCE, (all, lang, body) => {
    if (INTERNAL_LANG.has(String(lang).toLowerCase()) || SCHEMA.test(body) || (/^json$/i.test(lang) && /"(groups|plan|envelope)"\s*:/.test(body))) {
      structuredChars += all.length;
      return '';
    }
    return all;
  });
  // A bare JSON object with the schema marker (no fence).
  const bare = prose.search(/\{\s*"schema"\s*:\s*"native-manager\.output/);
  if (bare >= 0) { structuredChars += prose.length - bare; prose = prose.slice(0, bare); }
  prose = prose.replace(/\n-{3,}\s*$/g, '').replace(/(\n\s*-{3,}\s*)+\n*$/g, '').trim();
  return { prose, structuredChars };
}
