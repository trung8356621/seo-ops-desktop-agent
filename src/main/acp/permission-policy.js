'use strict';

/** Read-only SEO-OPS External MCP tools the Desktop Agent may use. */
const SEO_OPS_READ_TOOLS = Object.freeze([
  'seo.site_list',
  'seo.data_read',
  'seo.context_prepare',
  'seo.dataset_export',
  'seo.dataset_read',
  'connection.ping',
]);

const MCP_SERVER_NAME = 'seo-ops';

/** ACP tool kinds that never belong to a read-only SEO-OPS MCP call. */
const NON_READ_KINDS = Object.freeze(['execute', 'edit', 'delete', 'move', 'fetch']);

/**
 * Accepted spellings of one canonical tool (B-08/B-11):
 * - canonical `seo.data_read` (default SEO-OPS catalog, mock agents);
 * - native alias `seo_data_read` (SEO-OPS with `X-SEO-OPS-Tool-Names: native`);
 * - runtime-qualified `mcp_seo-ops_seo_data_read` (agy prefixes `mcp_<server>_`).
 * The alias is only accepted as a whole token, so `evil_seo_data_read` or `mcp_other_seo_data_read` do not match.
 */
function spellings(tool) {
  const alias = tool.replace(/\./g, '_');
  return [tool, alias, `mcp_${MCP_SERVER_NAME}_${alias}`];
}

/**
 * Finds which SEO-OPS read tool (if any) a permission request refers to. The ACP toolCall shape for MCP
 * tools is runtime-specific, so the tool name is searched in title/name/rawInput as an exact token.
 * Returns the canonical name.
 */
function matchSeoOpsTool(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return null;
  if (typeof toolCall.kind === 'string' && NON_READ_KINDS.includes(toolCall.kind)) return null;
  const haystack = [toolCall.title, toolCall.name, toolCall.toolName, safeJson(toolCall.rawInput)]
    .filter((v) => typeof v === 'string')
    .join(' ');
  for (const tool of SEO_OPS_READ_TOOLS) {
    for (const spelling of spellings(tool)) {
      const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}($|[^A-Za-z0-9_-])`).test(haystack)) return tool;
    }
  }
  return null;
}

/**
 * Decides a session/request_permission.
 * - Non SEO-OPS actions (shell, file, url, other MCP): rejected automatically.
 * - SEO-OPS read tools: allowed once when autoAllowSeoTools, otherwise asked to the user.
 * @returns {{decision: 'allow'|'reject'|'ask', tool: string|null, optionId: string|null}}
 */
function decidePermission(params, { autoAllowSeoTools }) {
  const options = Array.isArray(params && params.options) ? params.options : [];
  const tool = matchSeoOpsTool(params && params.toolCall);
  const allowOnce = pickOption(options, ['allow_once']);
  const rejectOnce = pickOption(options, ['reject_once', 'reject_always']);
  if (!tool) {
    return { decision: 'reject', tool: null, optionId: rejectOnce };
  }
  if (autoAllowSeoTools && allowOnce) {
    return { decision: 'allow', tool, optionId: allowOnce };
  }
  return { decision: 'ask', tool, optionId: null };
}

function pickOption(options, kinds) {
  for (const kind of kinds) {
    const found = options.find((o) => o && o.kind === kind && typeof o.optionId === 'string');
    if (found) return found.optionId;
  }
  return null;
}

function safeJson(value) {
  if (value === undefined || value === null) return null;
  try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return null; }
}

module.exports = { SEO_OPS_READ_TOOLS, MCP_SERVER_NAME, NON_READ_KINDS, spellings, matchSeoOpsTool, decidePermission, pickOption };
