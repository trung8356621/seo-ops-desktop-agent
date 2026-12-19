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
 * E2E only (needs the mock agent script): `simulateProviders` runs any selected provider on the mock agent, so the
 * provider selection can be checked end to end without AI; `failProviders` makes those providers fail at session
 * start the way Core refuses an unverified provider.
 */
function researchAgentFactory({ baseDir, mockAgentPath = null, logger = null, createAgent = null, simulateProviders = false, failProviders = [] }) {
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const build = researchAgent({ baseDir, mockAgentPath, logger, createAgent, quiet });
  return (o) => {
    if (!(simulateProviders && mockAgentPath && o.providerId !== 'mock-acp')) return build(o);
    if (failProviders.includes(o.providerId)) return { async createSession() { throw new Error(`Provider security could not be verified: simulated refusal of ${o.providerId} (E2E, not a real provider)`); }, async shutdown() {} };
    const a = build({ ...o, providerId: 'mock-acp' });
    return { createSession: (x) => a.createSession({ ...x, providerId: 'mock-acp' }), shutdown: async () => { if (typeof a.shutdown === 'function') await a.shutdown(); } };
  };
}

function researchAgent({ baseDir, mockAgentPath, logger, createAgent, quiet }) {
  // serp: the agent Quick Audit exposes ONLY serp_search (capability serp.search), allowed by its own rule.
  // trends: Google Trends through the shared evidence layer (capability trends.search), same rule as serp.
  // fetchOnly: capability discovery reads documentation pages only (web.fetch, no web search).
  return ({ providerId, web, serp = false, trends = false, fetchOnly = false, mcp = null }) => {
    const core = createAgent || require('@trung8356621/native-agent-core').createAgent;
    const mock = providerId === 'mock-acp';
    const resources = [...(web ? (fetchOnly ? ['web.fetch'] : ['web.search', 'web.fetch']) : []), ...(serp ? ['serp.search'] : []), ...(trends ? ['trends.search'] : [])];
    const ruleId = web && fetchOnly && !serp && !trends ? 'api-capability-discovery-docs' : (serp || trends) && !web ? 'market-research-serp-quick-audit' : 'market-research-desktop-web';
    const tools = mcp && resources.length ? {
      mcpServers: [mcp.entry],
      appTools: appToolsFor(mcp.name, { web: !!web, serp: !!serp, trends: !!trends, fetchOnly: !!fetchOnly }),
      permissions: { rules: [{ id: ruleId, effect: 'allow', operations: ['app'], resources }], interactive: false },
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
