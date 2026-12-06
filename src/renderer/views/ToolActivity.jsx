import React from 'react';

const STATUS_TEXT = { pending: 'chờ', in_progress: 'đang chạy', completed: 'xong', failed: 'lỗi', blocked: 'bị chặn' };
const BY_TEXT = { prepared_context: 'đã có dữ liệu', policy: 'chính sách', user: 'người dùng' };

function nameOf(t) {
  return toolName(t.tool, t.title || t.name);
}

/** Same rule as the main process: group by tool id, not by the runtime's verb. */
export function toolName(tool, title) {
  const raw = String(tool || title || 'tool').trim();
  const strip = (t) => t.replace(/^mcp__?[a-z0-9-]+?__?(?=[a-z])/i, '');
  const parts = raw.split(/\s+/);
  // Runtime titles are "<Verb> <tool id>" (e.g. "Run mcp_seo-ops_seo_data_read") or "<Verb> <path>" ("File C:/…").
  if (parts.length > 1 && /^[A-Z][a-z]+$/.test(parts[0])) return /^[\w.-]+$/.test(parts[1]) ? strip(parts[1]) : parts[0].toLowerCase();
  const m = strip(raw).match(/^[\w.-]+/);
  return m ? m[0] : raw.slice(0, 60);
}

/**
 * One list of requests for a turn: started tools plus blocked requests, each blocked request merged into its
 * started entry when the runtime reported both for the same tool call.
 */
export function toolRequests(tools = [], blocked = []) {
  const items = tools.map((t, i) => ({ key: t.id || `t${i}`, name: nameOf(t), title: t.title, status: t.status || 'completed', request: t.request || null }));
  blocked.forEach((b, i) => {
    const hit = b.id ? items.find((x) => x.key === b.id) : null;
    const entry = { status: 'blocked', by: b.by, reason: b.reason || null, reasonText: b.reasonText || null };
    if (hit) Object.assign(hit, entry, { request: hit.request || b.request || null });
    else items.push({ key: b.id || `b${i}`, name: nameOf(b), title: b.title, request: b.request || null, ...entry });
  });
  return items;
}

/** Requests grouped by tool name, in first-seen order. */
export function groupRequests(items) {
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.name)) groups.set(it.name, []);
    groups.get(it.name).push(it);
  }
  return [...groups.entries()].map(([name, list]) => ({ name, list, blocked: list.filter((x) => x.status === 'blocked').length, running: list.filter((x) => x.status === 'pending' || x.status === 'in_progress').length }));
}

function requestText(r) {
  if (!r) return null;
  return Object.entries(r).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' · ');
}

/** Tool Activity: collapsed by default; one row per tool name with a count, details per request and block reason. */
export default function ToolActivity({ tools, blocked, live = false }) {
  const items = toolRequests(tools, blocked);
  if (!items.length) return null;
  const groups = groupRequests(items);
  const totalBlocked = groups.reduce((n, g) => n + g.blocked, 0);
  const running = live && groups.some((g) => g.running);
  return (
    <details className="tool-activity">
      <summary>
        Hoạt động công cụ · {items.length} yêu cầu{totalBlocked ? ` · ${totalBlocked} bị chặn` : ''}{running ? ' · đang chạy' : ''}
        <span className="tool-groups">{groups.map((g) => <span key={g.name} className={`tool${g.blocked ? ' blocked' : ''}`}>{g.name} ×{g.list.length}</span>)}</span>
      </summary>
      {groups.map((g) => (
        <div key={g.name} className="tool-group">
          <div className="tool-group-name">{g.name} <span className="muted">×{g.list.length}{g.blocked ? ` · ${g.blocked} bị chặn` : ''}</span></div>
          <ol>
            {g.list.map((it) => (
              <li key={it.key} className={`tool-request ${it.status}`}>
                <span className="tool-status">{STATUS_TEXT[it.status] || it.status}</span>
                <span className="tool-args">{requestText(it.request) || it.title}</span>
                {it.status === 'blocked' && (
                  <div className="tool-reason">Lý do: {it.reasonText || BY_TEXT[it.by] || it.by || 'không rõ'}</div>
                )}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </details>
  );
}
