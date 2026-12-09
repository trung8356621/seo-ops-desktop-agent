'use strict';

/**
 * Renderer clipboard helper. Prefer Electron preload IPC; never rely on navigator.clipboard
 * (Desktop denies clipboard permission to the sandboxed renderer).
 */
async function copyTextViaAgent(writeText, text, onOk, onErr) {
  const payload = String(text ?? '');
  try {
    if (typeof writeText !== 'function') throw new Error('Clipboard API unavailable.');
    const res = await writeText(payload);
    if (res && res.ok === false) {
      throw new Error((res.error && res.error.message) || 'Clipboard write failed.');
    }
    if (onOk) onOk();
    return { ok: true, length: payload.length };
  } catch (e) {
    if (onErr) onErr(e.message || String(e));
    return { ok: false, error: e.message || String(e) };
  }
}

module.exports = { copyTextViaAgent };
