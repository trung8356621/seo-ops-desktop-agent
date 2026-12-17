'use strict';

// Compatibility entry: Desktop tests require ./sdk-peer from this file's runtime graph.
const { loadSdk } = require('./sdk-peer');
const core = require('@trung8356621/native-agent-core/src/acp/acp-client');
const { decidePermission } = require('./permission-policy');
const guard = require('./seo-read-guard');

class AcpConnection extends core.AcpConnection {
  constructor(options = {}) {
    const policy = typeof options.policy === 'function' ? options.policy : () => (options.policy || { autoAllowSeoTools: false });
    super({
      ...options,
      policy,
      decidePermission: (params, state) => decidePermission(params, {
        autoAllowSeoTools: !!(state && (state.autoAllowSeoTools || state.autoAllowTools)),
      }),
      permissionGuard: guard.permissionGuard,
    });
    this.mapPreparedContext = guard.mapPreparedContext;
  }
}

module.exports = {
  AcpConnection,
  ProviderError: core.ProviderError,
  classify: core.classify,
  ACP_PROTOCOL_VERSION: core.ACP_PROTOCOL_VERSION,
  preparedResources: guard.preparedResources,
  readFingerprint: guard.readFingerprint,
  isRedundantRead: guard.isRedundantRead,
  redundantReadReason: guard.redundantReadReason,
  normalizedRead: guard.normalizedRead,
  requestSummary: guard.requestSummary,
  BLOCK_REASONS: guard.BLOCK_REASONS,
  loadSdk,
};
