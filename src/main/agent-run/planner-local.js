'use strict';

/**
 * The planner of wave 1, on this machine and without a model: it knows only plain orders to open a screen ("mở Kho Idea",
 * "mở Prepare của abc.com", "mở website thứ ba"). A sentence with anything more in it is not half done: the answer says
 * that free text is not understood yet. Same interface as every planner: next({ run, tools, observations }).
 */

const { fold, withoutSites } = require('./resolve');

/** Names people use for a screen → where it is. The longest name that fits wins. */
const PLACES = [
  [['tong quan', 'overview', 'trang chu'], { view: 'overview' }, 'Tổng quan'],
  [['prepare', 'chuan bi'], { view: 'prepare' }, 'Prepare'],
  [['kien thuc nganh', 'industry context'], { view: 'prepare', module: 'industry' }, 'Kiến thức ngành'],
  [['nghien cuu thi truong', 'market research'], { view: 'prepare', module: 'market-research' }, 'Nghiên cứu thị trường'],
  [['dinh huong website', 'dinh huong'], { view: 'prepare', module: 'website-strategy' }, 'Định hướng website'],
  [['chien luoc chu de', 'chien luoc', 'master strategy'], { view: 'prepare', module: 'master-strategy' }, 'Chiến lược chủ đề'],
  [['kho tu khoa', 'keyword foundation'], { view: 'prepare', module: 'foundation' }, 'Kho từ khóa'],
  [['tinh trang tung website', 'tinh trang website'], { view: 'prepare', module: 'sites' }, 'Tình trạng từng website'],
  [['planning', 'ke hoach thang', 'ke hoach tong quan', 'ke hoach'], { view: 'planning', tab: 'plan' }, 'Planning'],
  [['bai va idea'], { view: 'planning', tab: 'items' }, 'Bài và Idea'],
  [['giao bai'], { view: 'planning', tab: 'handoff' }, 'Giao bài'],
  [['nhan su'], { view: 'planning', tab: 'staff' }, 'Nhân sự'],
  [['hieu qua seo'], { view: 'planning', tab: 'seo' }, 'Hiệu quả SEO'],
  [['lich su ke hoach'], { view: 'planning', tab: 'history' }, 'Lịch sử kế hoạch'],
  [['kho idea', 'kho y tuong'], { view: 'content-projects', tab: 'plans', screen: 'ideas' }, 'Kho Idea'],
  [['ke hoach le'], { view: 'content-projects', tab: 'plans' }, 'Kế hoạch lẻ'],
  [['viet bai bang agent', 'viet bai'], { view: 'content-projects', tab: 'write' }, 'Viết bài bằng Agent'],
  [['seo audit', 'audit seo'], { view: 'seo-audit' }, 'SEO Audit'],
  [['quarantine', 'cach ly'], { view: 'quarantine' }, 'Quarantine'],
  [['link pool', 'kho link'], { view: 'link-pool' }, 'Link Pool'],
  [['reports', 'bao cao'], { view: 'reports' }, 'Báo cáo'],
  [['operations', 'van hanh'], { view: 'operations' }, 'Vận hành'],
  [['members', 'thanh vien'], { view: 'members' }, 'Thành viên'],
  [['templates', 'mau bao cao'], { view: 'templates' }, 'Templates'],
  [['skills & knowledge', 'skills knowledge', 'skills', 'skill'], { view: 'skills' }, 'Skills & Knowledge'],
  [['plans'], { view: 'plans' }, 'Plans'],
  [['settings', 'cai dat'], { view: 'settings' }, 'Cài đặt'],
  [['agent'], { view: 'agent' }, 'Agent'],
].flatMap(([names, target, label]) => names.map((n) => ({ name: fold(n), target, label }))).sort((a, b) => b.name.length - a.name.length);

/** Screens that show one website at a time: "mở website thứ ba" stays on the current one of these. */
const SITE_VIEWS = ['prepare', 'seo-audit', 'quarantine', 'link-pool', 'reports', 'agent', 'content-projects'];

const POLITE = '(?:(?:hay|vui long|lam on|ban|giup|giup toi|giup minh|cho toi|cho minh) )*';
const OPEN = new RegExp(`^${POLITE}(?:mo|vao|xem|hien|chuyen (?:sang|toi|den|qua)|di (?:toi|den)|cho (?:toi|minh|anh|em) xem)(?: (?:man hinh|muc|menu|tab|phan|trang))? ?(.*)$`);
const FILLER = new Set(['cua', 'cho', 'website', 'web', 'site', 'trang', 'nhe', 'nha', 'di', 'a', 'ra', 'len', 'giup', 'toi', 'minh', 'voi', 'o']);

const NOT_YET = 'Hiện tôi mới làm được lệnh mở màn hình, ví dụ "mở Kho Idea", "mở SEO Audit" hoặc "mở Prepare của" kèm tên website. Phần hiểu câu tự do chưa được bật, nên tôi chưa làm gì với yêu cầu này.';

/** { target, label } | { ask } | null for one sentence. `answered`: the website was given in answer to a question. */
function parse(text, { sites, references, screen, answered = false }) {
  const order = OPEN.exec(withoutSites(text, sites));
  if (!order) return null;
  if (references.some((r) => r.excluded)) return null; // "mở ... trừ website thứ hai" is no order to open a screen
  const ids = [...new Set(references.map((r) => r.site_id))];
  const place = PLACES.find((p) => order[1] === p.name || order[1].startsWith(`${p.name} `));
  const rest = (place ? order[1].slice(place.name.length) : order[1]).trim();
  if (!place && !ids.length) {
    const unknown = /^(?:website|web|site) ([^ ]+\.[^ ]+)$/.exec(rest);
    return unknown ? { ask: `Không thấy website "${unknown[1]}" trong phạm vi của bạn. Bạn muốn mở website nào?` } : null;
  }
  const left = rest.split(' ').filter((w) => w && !FILLER.has(w));
  if (left.length) {
    const unknown = /^(?:cua|cho) (?:website |web |site |trang )?([^ ]+)$/.exec(rest);
    if (!place || !unknown) return null;
    if (!answered) return ids.length ? null : { ask: `Không thấy website "${unknown[1]}" trong phạm vi của bạn. Bạn muốn mở ${place.label} của website nào?` };
  }
  if (ids.length > 1) return { ask: `Mỗi lần chỉ mở được một website. Bạn muốn mở ${[...new Set(references.map((r) => r.label))].join(' hay ')}?` };
  const target = place ? place.target : { view: screen && SITE_VIEWS.includes(screen.view) ? screen.view : 'prepare', ...(screen && screen.view === 'prepare' && screen.module ? { module: screen.module } : {}) };
  const site = ids.length ? references.find((r) => r.site_id === ids[0]).label : null;
  return { target: { ...target, ...(ids.length ? { site_ids: ids } : {}) }, label: [place ? place.label : null, site].filter(Boolean).join(' của ') };
}

/** The plain order in the sentence of a Run, or null: then a model has to read it. */
function localOrder(run) {
  if (run.site_among) return null; // "website đó" of an answer about several: its words have to be read
  const { sites, screen } = run.scope;
  const from = { sites, screen, references: run.references };
  // "Bạn muốn nói website nào?" → "abc.com": the order is the one of the question.
  return parse(run.goal, from) || (run.previous && run.previous.question && run.references.length ? parse(run.previous.goal, { ...from, answered: true }) : null);
}

const localPlanner = {
  id: 'local',
  async next({ run, observations }) {
    const order = localOrder(run);
    if (!order) return { type: 'final', text: NOT_YET };
    if (order.ask) return { type: 'ask', text: order.ask };
    const done = observations[observations.length - 1];
    if (!done) return { type: 'call', tool: 'ui.open', input: order.target };
    return { type: 'final', text: done.state === 'done' ? `Đang mở ${order.label}.` : `Chưa mở được ${order.label}. ${done.summary}` };
  },
};

module.exports = { localOrder, localPlanner, NOT_YET };
