'use strict';

/**
 * OpenCode chat under the Native Agent Core restricted profile.
 *
 * Each runtime is a private, verified OpenCode job (own HOME/config/data, mandatory ask-gate config, no
 * user OpenCode login, so only free models). Every tool request is decided by the Core permission engine:
 *   provider restriction → restricted profile (no shell) → mandatory exclusions (.env, keys, credential
 *   stores...) → SEO-OPS read tools (when "auto allow" is on) and saved decisions → user dialog.
 * Requests rejected by the first three layers never reach the dialog.
 *
 * Cooperative enforcement: OpenCode is trusted to ask before it uses a tool. Not an OS sandbox.
 */
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { AcpProxyConnection } = require('@trung8356621/native-agent-core/src/acp/acp-proxy');
const { SEO_OPS_READ_TOOLS, MCP_SERVER_NAME, spellings } = require('./permission-policy');

const APP_ID = 'seo-ops-desktop';
const READ_TOOL_NAMES = new Set(SEO_OPS_READ_TOOLS.flatMap((t) => spellings(t)));

/** True when the request only calls read-only SEO-OPS MCP tools. */
function isSeoOpsRead(view) {
  if (!view || view.operation !== 'mcp' || !Array.isArray(view.resources) || view.resources.length === 0) return false;
  const prefix = `${MCP_SERVER_NAME}/`;
  return view.resources.every((r) => r.type === 'mcp' && r.value.startsWith(prefix) && READ_TOOL_NAMES.has(r.value.slice(prefix.length)));
}

function tagged(kind, message) {
  const err = new Error(message);
  err.kind = kind;
  return err;
}

/**
 * @param {object} o
 * @param {string} o.binary resolved OpenCode binary
 * @param {object} o.env source environment (filtered again by Core's allowlist)
 * @param {string} o.runtimeDir Desktop runtime dir (jobs and saved permission decisions live here)
 * @param {string} o.workspaceRoot parent of every chat workspace
 * @param {() => object} o.policy Desktop policy ({ autoAllowSeoTools })
 * @param {object} o.clientInfo
 * @param {Function} [o.trace]
 * @param {() => string|null} [o.currentUser] signed-in SEO-OPS account profile; saved decisions belong to it and
 *   are neither used nor created while nobody is signed in
 */
function createSecuredOpenCodeConnection({ binary, env, runtimeDir, workspaceRoot, policy, clientInfo, trace = null, currentUser = () => null }) {
  let conn = null;
  const engine = core.createPermissionEngine({
    appId: APP_ID,
    userId: () => { try { return currentUser() || null; } catch { return null; } },
    profile: 'restricted',
    store: core.createJsonFileRuleStore(path.join(runtimeDir, 'opencode-permission-rules.json')),
    onRequest: (view, ctx) => {
      const p = (typeof policy === 'function' ? policy() : policy) || {};
      if (p.autoAllowSeoTools && isSeoOpsRead(view)) return { decision: 'allow', scope: 'once' };
      return conn ? conn.hostCallback(view, ctx) : null;
    },
  });
  conn = core.createSecuredConnection({
    security: core.opencodeProviderSecurity({ resolveBinary: () => binary, sourceEnv: env }),
    connect: (runtime, innerPolicy) => new AcpProxyConnection({ clientInfo, policy: innerPolicy, trace, runtime }),
    engine,
    workspace: workspaceRoot,
    appId: APP_ID,
    jobsDir: path.join(runtimeDir, 'opencode-jobs'),
  });
  conn.authenticate = async () => {
    throw tagged('unsupported', 'OpenCode chạy trong job bảo mật riêng, không dùng phiên đăng nhập OpenCode của bạn — chỉ dùng model miễn phí.');
  };
  return conn;
}

module.exports = { createSecuredOpenCodeConnection, isSeoOpsRead, APP_ID };
