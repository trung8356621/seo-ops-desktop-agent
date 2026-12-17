'use strict';

const core = require('@trung8356621/native-agent-core/src/runtime/env');

/** Desktop-only credential names. The shared library does not hard-code consumer keys. */
const DESKTOP_BLOCKED_ENV = ['SEO_OPS_KEY', 'SEO_OPS_API_KEY'];

function filteredEnv(source = process.env, extraBlocked = []) {
  return core.filteredEnv(source, [...DESKTOP_BLOCKED_ENV, ...(Array.isArray(extraBlocked) ? extraBlocked : [])]);
}

module.exports = {
  BLOCKED_ENV: [...core.BLOCKED_ENV, ...DESKTOP_BLOCKED_ENV],
  filteredEnv,
};
