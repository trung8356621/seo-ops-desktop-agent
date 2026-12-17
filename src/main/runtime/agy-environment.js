'use strict';

const core = require('@trung8356621/native-agent-core/src/runtime/agy-environment');

/** Existing Desktop Antigravity profile directory. Changing it would orphan the current login profile. */
const APP_DATA_DIR = 'seo-ops-desktop';

function prepareAgyEnvironment(runtimeDir, options = {}) {
  return core.prepareAgyEnvironment(runtimeDir, { ...options, appDataDir: options.appDataDir || APP_DATA_DIR });
}

module.exports = {
  APP_DATA_DIR,
  SETTINGS: core.SETTINGS,
  prepareAgyEnvironment,
  personalGeminiDir: core.personalGeminiDir,
};
