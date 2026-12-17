'use strict';

const { decidePermission } = require('./permission-policy');
const { permissionGuard, mapPreparedContext } = require('./seo-read-guard');

/** Loaded by the ACP proxy host. Policy object still uses Desktop's autoAllowSeoTools flag. */
function decide(params, policy) {
  return decidePermission(params, { autoAllowSeoTools: !!(policy && (policy.autoAllowSeoTools || policy.autoAllowTools)) });
}

module.exports = {
  decidePermission: decide,
  permissionGuard,
  mapPreparedContext,
};
