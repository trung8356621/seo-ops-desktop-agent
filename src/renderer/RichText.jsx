import React from 'react';
import { plainText, readableMarkdown } from '../shared/readable-text.js';

/**
 * Safe presentation of assistant output: Output Layer blocks when present, else a small Markdown subset
 * (pipe tables, headings, bold, bullet and numbered lists, warnings, paragraphs). React elements only, never innerHTML.
 */

function inline(text, keyBase) {
  // **bold** and `code`; everything else stays literal text.
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(tok.startsWith('**') ? <b key={`${keyBase}-${i++}`}>{tok.slice(2, -2)}</b> : <code key={`${keyBase}-${i++}`}>{tok.slice(1, -1)}</code>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function splitRow(line) {
  const cells = [];
  let cur = '';
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '\\' && body[i + 1] === '|') { cur += '|'; i += 1; continue; }
    if (body[i] === '|') { cells.push(cur.trim()); cur = ''; continue; }
    cur += body[i];
  }
  cells.push(cur.trim());
  return cells;
}

function Table({ columns, rows, keyBase }) {
  return (
    <div className="rt-table-wrap">
      <table className="rt-table">
        <thead><tr>{columns.map((c, i) => <th key={i}>{inline(String(c), `${keyBase}-h${i}`)}</th>)}</tr></thead>
        <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((v, ci) => <td key={ci}>{inline(String(v), `${keyBase}-${ri}-${ci}`)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const BULLET = /^\s*[-*•] /;
const NUMBER = /^\s*\d{1,2}[.)] /;
const HEADING = /^\s*#{1,4} /;

/** Markdown subset -> React elements. */
export function MarkdownView({ text }) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const columns = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(splitRow(lines[i])); i += 1; }
      out.push(<Table key={k} keyBase={`t${k}`} columns={columns} rows={rows} />);
      k += 1;
      continue;
    }
    if (HEADING.test(line)) { out.push(<p key={k} className="rt-heading"><b>{inline(line.replace(HEADING, ''), `h${k}`)}</b></p>); k += 1; i += 1; continue; }
    if (BULLET.test(line) || NUMBER.test(line)) {
      const mark = BULLET.test(line) ? BULLET : NUMBER;
      const List = mark === BULLET ? 'ul' : 'ol';
      const start = mark === NUMBER ? Number(/\d+/.exec(line)[0]) : null;
      const items = [];
      while (i < lines.length && mark.test(lines[i])) { items.push(lines[i].replace(mark, '')); i += 1; }
      out.push(<List key={k} className="rt-list" {...(start != null && start !== 1 ? { start } : {})}>{items.map((t, j) => <li key={j}>{inline(t, `l${k}-${j}`)}</li>)}</List>);
      k += 1;
      continue;
    }
    if (line.trim() === '') { i += 1; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() !== '' && !BULLET.test(lines[i]) && !NUMBER.test(lines[i]) && !HEADING.test(lines[i]) && !/^\s*\|.*\|\s*$/.test(lines[i])) { para.push(lines[i]); i += 1; }
    const joined = para.join('\n');
    const cls = joined.startsWith('⚠') ? 'rt-warning' : /^\*\*[^*]+\*\*$/.test(joined.trim()) ? 'rt-heading' : 'rt-p';
    out.push(<p key={k} className={cls}>{inline(joined, `p${k}`)}</p>);
    k += 1;
  }
  return <div className="rt">{out}</div>;
}

/** Any text an agent or a person wrote, for reading: Markdown as written, older plain text cut into paragraphs and lists. */
export function Readable({ text }) { return <MarkdownView text={readableMarkdown(text)} />; }
/** The same words without marks, for one-line and clamped places. */
export { plainText };

/** Output Layer blocks -> React elements. */
export function BlocksView({ blocks }) {
  return (
    <div className="rt">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading': return <p key={i} className="rt-heading"><b>{b.text}</b></p>;
          case 'text': return <p key={i} className="rt-p">{b.text}</p>;
          case 'warning': return <p key={i} className="rt-warning">⚠ {b.text}</p>;
          case 'facts': return <ul key={i} className="rt-facts">{(b.items || []).map((f, j) => <li key={j}><span className="rt-fact-label">{f.label}</span> {f.value}</li>)}</ul>;
          case 'table': return (
            <div key={i}>
              {b.title ? <p className="rt-heading"><b>{b.title}</b></p> : null}
              <Table keyBase={`b${i}`} columns={(b.columns || []).map((c) => c.label)} rows={b.rows || []} />
            </div>
          );
          case 'references': return <ul key={i} className="rt-list">{(b.items || []).map((r, j) => <li key={j}>{r.label} <code>{r.ref}</code></li>)}</ul>;
          default: return null;
        }
      })}
    </div>
  );
}

/** Assistant/user message body. */
export function RichText({ text, blocks }) {
  if (Array.isArray(blocks) && blocks.length) return <BlocksView blocks={blocks} />;
  return <MarkdownView text={text} />;
}
