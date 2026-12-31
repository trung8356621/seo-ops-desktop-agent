'use strict';

/**
 * Who chooses the steps of one Run. A plain order to open a screen is done at once by the local rules, without a model.
 * Everything else goes to the provider the person has chosen for this order; the app never changes it by itself.
 */

const { localPlanner, localOrder, NOT_YET } = require('./planner-local');

/** The providers that can take orders and how each is called. Others are refused by name, never replaced. */
const TRANSPORTS = Object.freeze({
  'anthropic-claude-code': { transport: 'json', label: 'Claude' },
  opencode: { transport: 'mcp', label: 'OpenCode' },
  'mock-acp': { transport: 'mcp', label: 'Mock ACP (giả lập, không phải AI thật)', mock: true },
});
const NAMES = Object.values(TRANSPORTS).filter((t) => !t.mock).map((t) => t.label).join(' hoặc ');

/** @param {{ planners: Record<string, {next}>, ai: boolean }} deps planners: by provider id. ai: real models may be called */
function plannerRouter({ planners, ai }) {
  const say = (text) => ({ type: 'final', text });
  return {
    id: 'router',
    async next(turn) {
      const { run } = turn;
      if (localOrder(run)) return localPlanner.next(turn);
      const known = TRANSPORTS[run.provider];
      if (!ai && !(known && known.mock)) return say(NOT_YET);
      if (!run.provider) return say(`Chưa chọn provider nên tôi chưa làm gì. Chọn ${NAMES} ở đầu ứng dụng rồi gửi lại.`);
      const planner = planners[run.provider];
      if (!planner) return say(`Provider đang chọn chưa điều phối được, nên tôi chưa làm gì. Chọn ${NAMES} ở đầu ứng dụng rồi gửi lại. Tôi không tự đổi provider.`);
      return planner.next(turn);
    },
  };
}

module.exports = { TRANSPORTS, plannerRouter };
