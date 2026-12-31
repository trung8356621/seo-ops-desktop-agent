import contract from '../../shared/agent-run-contract.js';
import { lockReason, viewAllowed } from '../lifecycle.js';
import { OWN_WEBSITE } from './screens.mjs';

/**
 * Opens a NavigationTarget. Same rules as a click on the menu: a locked menu stays closed and says why, an unsaved edit is
 * asked about first, and a change of the selected website is told. The address inside a menu (tab, screen, filters) is
 * handed over only after that menu is on screen.
 */
const SITE = ['siteId'];
export const INSIDE = {
  prepare: { event: 'prepare:go', key: 'module', parts: ['overview', 'industry', 'market-research', 'website-strategy', 'master-strategy', 'foundation', 'sites'], first: 'overview', params: [...SITE, 'ref', 'filter', 'group', 'topic', 'view', 'tab', 'key', 'tag', 'section', 'part', 'history', 'version', 'uid', 'bucket', 'claim', 'used', 'q', 'stage', 'reason', 'state'] },
  planning: { event: 'planning:go', key: 'tab', parts: ['plan', 'items', 'handoff', 'staff', 'seo', 'history'], first: 'plan', params: [...SITE, 'site', 'stage', 'staff', 'kind', 'type', 'hold', 'q', 'open'] },
  'content-projects': { event: 'content-projects:go', key: 'tab', parts: ['plans', 'write'], first: 'plans', params: [...SITE, 'q'] },
};
const refuse = (status, text) => ({ status, text });

/** { target, inner, siteId } or a refusal; nothing is opened for an address the app does not know. */
export function readTarget(raw, siteIds) {
  let t;
  try { t = contract.navigationTarget(raw); } catch { return refuse('invalid', 'Không mở được: màn hình này không có trong app.'); }
  const spec = INSIDE[t.view] || null;
  const part = t.module || t.tab;
  const given = t.params.siteId ?? t.params.site ?? (t.site_ids.length === 1 ? t.site_ids[0] : null);
  const siteId = given == null || given === 0 || given === '' ? null : Number(given);
  if (siteId != null && !siteIds.includes(siteId)) return refuse('invalid', 'Không mở được: website này không nằm trong phạm vi của bạn.');
  if (!spec) return { target: t, inner: null, siteId };
  if ((part && !spec.parts.includes(part)) || Object.keys(t.params).some((k) => !spec.params.includes(k))) return refuse('invalid', 'Không mở được: phần này không có trong màn hình cần mở.');
  const params = { ...t.params };
  if (siteId != null && params.siteId == null && params.site == null) params[t.view === 'planning' && part === 'items' ? 'site' : 'siteId'] = siteId;
  for (const k of ['siteId', 'site', 'staff']) if (params[k] != null) params[k] = Number(params[k]);
  const bare = !part && t.screen === 'main' && !Object.keys(params).length;
  return { target: t, siteId, inner: bare ? null : { event: spec.event, detail: { [spec.key]: part || spec.first, screen: t.screen, params } } };
}

/** app(): { view, siteId, siteIds, connected, title(view), siteName(id), lifeOf(id), setView, setSite } as they are now. */
export function createNavigator({ screen, app, emit, waitMs = 8000 }) {
  let turn = 0;
  /** true once the screen has published itself: its own listeners are attached by then. */
  const mounted = (view, mine) => new Promise((resolve) => {
    let seen = false;
    let off = () => {};
    let timer = null;
    const end = (ok) => { clearTimeout(timer); off(); resolve(ok); };
    const look = () => {
      const at = (screen.part('app') || {}).view;
      seen = seen || at === view;
      if (mine !== turn || (seen && at !== view)) end(false); // another order, or the person went elsewhere
      else if (seen && screen.has(view)) end(true);
    };
    timer = setTimeout(() => end(false), waitMs);
    off = screen.subscribe(look);
    look();
  });

  return async function open(raw, { discard = false } = {}) {
    turn += 1;
    const mine = turn;
    const read = readTarget(raw, app().siteIds);
    if (read.status) return read;
    const { target, inner, siteId } = read;
    const title = app().title(target.view);
    if (!app().connected && !['settings', 'skills'].includes(target.view)) return refuse('locked', 'Chưa kết nối SEO-OPS nên chưa mở được.');
    // Planning and Kế hoạch lẻ pick a website inside; everywhere else it is the selected website of the whole app.
    const changes = siteId != null && siteId !== app().siteId && (target.view === 'prepare' || !OWN_WEBSITE.includes(target.view));
    const checked = changes ? siteId : app().siteId;
    const life = await app().lifeOf(checked);
    if (mine !== turn) return refuse('replaced', '');
    if (checked && !viewAllowed(life, target.view)) return refuse('locked', `${title} đang khóa. ${lockReason(life, target.view, app().siteName(checked))}`);
    if (!discard && screen.snapshot().unsaved_edit) return refuse('ask', `Màn đang mở có phần bạn chưa lưu. Mở ${title} sẽ bỏ phần đó.`);
    const before = app().siteId;
    if (changes && target.view !== 'prepare') app().setSite(siteId);
    if (app().view !== target.view) app().setView(target.view);
    if (inner) {
      if (!(await mounted(target.view, mine))) return mine === turn ? refuse('timeout', `${title} chưa mở xong nên chưa chuyển tới đúng chỗ. Thử mở lại.`) : refuse('replaced', '');
      if (changes && target.view === 'prepare') inner.detail.params.siteId = siteId;
      emit(inner.event, { ...inner.detail, highlight_ids: target.highlight_ids });
    }
    const said = changes ? ` Website đang chọn đổi${before ? ` từ ${app().siteName(before)}` : ''} sang ${app().siteName(siteId)}.` : '';
    return { status: 'done', text: `Đã mở ${title}.${said}` };
  };
}
