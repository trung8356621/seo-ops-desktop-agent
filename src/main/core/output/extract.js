'use strict';

/**
 * Extracts typed output from a native agent's answer (product-independent).
 * The agent writes prose plus at most a few fenced ```manager-output blocks holding JSON envelopes
 * (`native-manager.output.v1`). Prose outside the fences becomes markdown text blocks. Bad JSON never
 * crashes: it becomes an `invalid` block with the parse error, and the prose is still shown.
 */

const { validateResponse, OUTPUT_SCHEMA } = require('./typed-output');

const FENCE = /```(?:manager-output|manager_output)[^\n]*\n([\s\S]*?)```/g;
const MAX_JSON_BYTES = 512 * 1024;

function extractTypedOutput(text) {
  const src = String(text || '');
  const blocks = [];
  let last = 0;
  let found = 0;
  let m;
  FENCE.lastIndex = 0;
  const pushText = (chunk) => {
    const t = chunk.replace(/\n{3,}/g, '\n\n').trim();
    if (t) blocks.push({ type: 'text', style: 'markdown', text: t.slice(0, 20000), version: 1, source: { kind: 'agent' } });
  };
  while ((m = FENCE.exec(src)) !== null) {
    pushText(src.slice(last, m.index));
    last = m.index + m[0].length;
    found += 1;
    const json = m[1].trim();
    if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES) {
      blocks.push({ type: 'invalid', original_type: null, issues: ['typed output block is larger than 512 KB'] });
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (err) {
      blocks.push({ type: 'invalid', original_type: null, issues: [`JSON parse error: ${String(err.message).slice(0, 200)}`] });
      continue;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.schema && parsed.schema !== OUTPUT_SCHEMA) {
      blocks.push({ type: 'invalid', original_type: null, issues: [`unsupported schema "${String(parsed.schema).slice(0, 80)}" (expected ${OUTPUT_SCHEMA})`] });
      continue;
    }
    blocks.push(...validateResponse(parsed).blocks);
  }
  pushText(src.slice(last));
  return { blocks, typedFences: found, rejected: blocks.filter((b) => b.type === 'invalid' || b.type === 'unsupported').length };
}

module.exports = { extractTypedOutput };
