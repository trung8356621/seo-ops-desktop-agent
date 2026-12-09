import React, { useMemo, useState } from 'react';

/**
 * Skill Tree drill-down for one Skill Node: topics → ideas → exploitation + opportunities.
 * Search/filter + pagination; does not dump the full JSON tree.
 */
export function SkillTree({ node, pageSize = 12, onOpenEvidence }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const topics = Array.isArray(node?.topics) ? node.topics : [];

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return topics;
    return topics.filter((t) => {
      const hay = `${t.name || ''} ${(t.ideas || []).map((i) => i.name || '').join(' ')}`.toLowerCase();
      return hay.includes(needle);
    });
  }, [topics, q]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const slice = filtered.slice(page * pageSize, page * pageSize + pageSize);

  if (!node) {
    return <div className="card skeleton">Chọn một Skill Node trên Radar để xem Skill Tree.</div>;
  }

  return (
    <div className="stack" data-chart="skill-tree">
      <div className="row">
        <b>{node.name}</b>
        <span className="muted small">{node.description || ''}</span>
      </div>
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setPage(0); }}
        placeholder="Lọc chủ đề / idea…"
        style={{ width: '100%' }}
      />
      {slice.length === 0 ? (
        <div className="muted">Không có nhánh khớp bộ lọc.</div>
      ) : slice.map((topic) => (
        <div key={topic.id || topic.name} className="card stack small">
          <div><b>{topic.name}</b></div>
          {(topic.ideas || []).map((idea) => {
            const status = idea.exploitation || idea.status || 'unknown';
            const label = status === 'exploited' || status === 'done' ? 'Đã khai thác'
              : status === 'insufficient' ? 'Chưa đủ evidence'
                : status === 'active' || status === 'open' ? 'Chưa khai thác'
                  : status;
            return (
              <div key={idea.id || idea.name} className="row small">
                <span>{idea.name}</span>
                <span className={`pill ${status === 'exploited' || status === 'done' ? 'pill-ok' : 'pill-partial'}`}>{label}</span>
                {onOpenEvidence && (
                  <button type="button" className="small" onClick={() => onOpenEvidence({ node, topic, idea })}>
                    Evidence
                  </button>
                )}
              </div>
            );
          })}
          {(topic.opportunities || []).length > 0 && (
            <div className="muted small">
              Cơ hội: {(topic.opportunities || []).map((o) => o.title || o.name).filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
      ))}
      {pages > 1 && (
        <div className="row">
          <button type="button" disabled={page <= 0} onClick={() => setPage((p) => p - 1)}>Trước</button>
          <span className="muted small">{page + 1}/{pages}</span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Sau</button>
        </div>
      )}
    </div>
  );
}
