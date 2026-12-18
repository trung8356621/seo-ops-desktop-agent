'use strict';

const path = require('node:path');
const { appToolsFor } = require('../research-tools/mcp-server');

/**
 * Core agent factory for Market Research runs.
 *
 * - web on (Desktop research tools): `restricted` profile. Desktop registers its own MCP server
 *   (research-tools/mcp-server.js) with two read-only tools; Core maps them to the application capabilities
 *   `web.search` / `web.fetch` (appTools → operation `app`) and ONE rule allows exactly those two capabilities.
 *   The provider's built-in web, file, shell, subagent and other MCP tools stay rejected by the profile and by
 *   the absence of any other allow rule; the run is unattended (`interactive: false`), so nothing asks the Owner.
 * - web off: `skill-porting` (every tool refused); the agent only reads the evidence Desktop supplies.
 * The mock provider (`mock-acp` + a Desktop mock agent script) is used by tests and the E2E, never by default.
 */
function researchAgentFactory({ baseDir, mockAgentPath = null, logger = null, createAgent = null }) {
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  return ({ providerId, web, mcp = null }) => {
    const core = createAgent || require('@trung8356621/native-agent-core').createAgent;
    const mock = providerId === 'mock-acp';
    const tools = web && mcp ? {
      mcpServers: [mcp.entry],
      appTools: appToolsFor(mcp.name),
      permissions: { rules: [{ id: 'market-research-desktop-web', effect: 'allow', operations: ['app'], resources: ['web.search', 'web.fetch'] }], interactive: false },
    } : {};
    return core({
      appId: 'seo-ops-desktop-market-research',
      provider: providerId,
      workspace: path.join(baseDir, providerId, 'workspace'),
      jobsDir: path.join(baseDir, providerId, 'jobs'),
      permissionPolicy: { allowedTools: [], autoAllowTools: false },
      ...tools,
      ...(mock && mockAgentPath ? { mockAgentPath } : {}),
      logger: logger || quiet,
    });
  };
}

module.exports = { researchAgentFactory };
