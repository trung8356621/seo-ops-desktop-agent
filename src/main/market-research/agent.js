'use strict';

const path = require('node:path');

/**
 * Core agent factory for Market Research runs.
 *
 * - web on: `restricted` profile with ONE application rule — allow `network` (web search / URL read) on any
 *   resource. Files, shell, subagents, MCP and unknown tools stay rejected; the run is unattended
 *   (`interactive: false`), so anything outside the rule is refused instead of asking the Owner.
 * - web off: `skill-porting` (every tool refused); the agent only reads the evidence Desktop supplies.
 * The mock provider (`mock-acp` + a Desktop mock agent script) is used by tests and the E2E, never by default.
 */
function researchAgentFactory({ baseDir, mockAgentPath = null, logger = null, createAgent = null }) {
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  return ({ providerId, web }) => {
    const core = createAgent || require('@trung8356621/native-agent-core').createAgent;
    const mock = providerId === 'mock-acp';
    return core({
      appId: 'seo-ops-desktop-market-research',
      provider: providerId,
      workspace: path.join(baseDir, providerId, 'workspace'),
      jobsDir: path.join(baseDir, providerId, 'jobs'),
      permissionPolicy: { allowedTools: [], autoAllowTools: false },
      ...(web ? { permissions: { rules: [{ id: 'market-research-web', effect: 'allow', operations: ['network'], resources: ['*'] }], interactive: false } } : {}),
      ...(mock && mockAgentPath ? { mockAgentPath } : {}),
      logger: logger || quiet,
    });
  };
}

module.exports = { researchAgentFactory };
