'use strict';
// The real app plus one writing tool that exists only in tests: the confirmation card has nothing to confirm otherwise.
require('../../src/main/adapters/seo-ops/contracts').BUSINESS_TOOLS.push(...require('../fixtures/agent-run-writes').tools);
require('../../src/main/main.js');
