'use strict';

/**
 * Agent Providers that can run or re-read Market Research (a verified Core security profile exists for them).
 * One list for the main process, which refuses the others, and the renderer, which says why a run button is locked.
 */
const RESEARCH_PROVIDERS = Object.freeze({
  'google-antigravity': { label: 'Antigravity', web: true },
  opencode: { label: 'OpenCode', web: true },
  'mock-acp': { label: 'Mock ACP (giả lập, không phải AI thật)', web: true, mock: true },
});

module.exports = { RESEARCH_PROVIDERS };
