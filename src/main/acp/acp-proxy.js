'use strict';

const path = require('node:path');
const core = require('@trung8356621/native-agent-core/src/acp/acp-proxy');

function translatePolicy(policy) {
  const raw = typeof policy === 'function' ? policy() : (policy || {});
  return {
    ...raw,
    autoAllowTools: !!(raw.autoAllowSeoTools || raw.autoAllowTools),
    autoAllowSeoTools: !!raw.autoAllowSeoTools,
  };
}

class AcpProxyConnection extends core.AcpProxyConnection {
  constructor(options = {}) {
    const inner = options.policy;
    super({
      ...options,
      policy: () => translatePolicy(inner),
      permissionPlugin: options.permissionPlugin || path.join(__dirname, 'seo-permission-plugin.js'),
    });
  }
}

module.exports = {
  AcpProxyConnection,
  deserializeError: core.deserializeError,
  killTree: core.killTree,
};
