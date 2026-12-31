'use strict';

/**
 * Tests and E2E only: a planner that plays a written script, one entry per turn, so a Run can be exercised without a
 * model. A script is a list of planner answers, or { rules: [{ when: 'regex', steps: [...] }], steps: [...] } chosen by the
 * goal. "$site" stands for the website of the sentence, "$summary" for what the last step reported.
 */

const fs = require('node:fs');

function scriptedPlanner(script) {
  const rules = Array.isArray(script) ? [] : script.rules || [];
  const fallback = Array.isArray(script) ? script : script.steps || [];
  return {
    id: 'mock',
    async next({ run, observations }) {
      const rule = rules.find((r) => new RegExp(r.when, 'iu').test(run.goal));
      const step = (rule ? rule.steps : fallback)[observations.length];
      const last = observations[observations.length - 1];
      if (typeof step === 'function') return step({ run, observations });
      if (!step) return { type: 'final', text: (last && last.summary) || 'Hết kịch bản thử.' };
      const site = (run.references[0] && run.references[0].site_id) || run.focus.site_id;
      return JSON.parse(JSON.stringify(step), (_k, v) => (v === '$site' ? site : typeof v === 'string' ? v.replace('$summary', () => (last && last.summary) || '') : v));
    },
  };
}

/** The planner of DESKTOP_AGENT_RUN_MOCK_PLANNER (a .json script), or null. */
function plannerFromEnv(file) {
  if (!file || !/\.json$/i.test(file) || !fs.existsSync(file)) return null;
  return scriptedPlanner(JSON.parse(fs.readFileSync(file, 'utf8')));
}

module.exports = { scriptedPlanner, plannerFromEnv };
