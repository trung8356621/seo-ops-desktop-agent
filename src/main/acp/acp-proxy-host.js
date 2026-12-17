'use strict';

/**
 * Desktop ACP proxy host. The process lifecycle stays the extracted host; this entry only
 * installs the SEO-OPS permission plugin and keeps the historical fork path used by tests.
 */
const path = require('node:path');

const pluginPath = path.join(__dirname, 'seo-permission-plugin.js');

process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'configure') {
    message.permissionPlugin = message.permissionPlugin || pluginPath;
    const policy = message.policy || {};
    message.policy = {
      ...policy,
      autoAllowTools: !!(policy.autoAllowSeoTools || policy.autoAllowTools),
      autoAllowSeoTools: !!policy.autoAllowSeoTools,
    };
  }
});

require('@trung8356621/native-agent-core/src/acp/acp-proxy-host');
