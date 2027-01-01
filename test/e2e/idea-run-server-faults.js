'use strict';
/*
 * The cases of AG-02 P17B that need two real processes or a database connection that really breaks. Real SEO-OPS over HTTP on
 * throwaway PostgreSQL databases; no Electron, no AI. Usage: IR_PHP=… IR_CORE_DB=…_test IR_SEO_DB=…_test IR_PSQL=… node test/e2e/idea-run-server-faults.js [out.json]
 */
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');
const B = require('./idea-run-backend');

const PSQL = process.env.IR_PSQL || 'psql';
const args = (d) => ['-U', 'postgres', '-h', '127.0.0.1', '-d', d, '-At', '-v', 'ON_ERROR_STOP=1'];
const sql = (d, q) => execFileSync(PSQL, [...args(d), '-c', q], { encoding: 'utf8' }).trim();
const [CORE, SEO] = [process.env.IR_CORE_DB, process.env.IR_SEO_DB];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const R = {}; const check = (id, ok, detail) => { R[id] = { result: ok ? 'PASS' : 'FAIL', detail }; console.log(R[id].result, id, JSON.stringify(detail)); };
  const { key } = await B.db('seed', B.SEED);
  const srv = await B.start({ workers: 4 });
  const api = async (method, path, body, token = key) => { const r = await fetch(`${srv.url}/api/v1/external-agent/manager/${path}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* a page */ } return { status: r.status, body: j, code: j && j.error && j.error.code }; };
  let seq = 0;
  const proposed = async (names) => {
    seq += 1;
    const run = (await api('POST', 'runs', { client_run_id: `run_faults${String(seq).padStart(6, '0')}`, site_ids: [4], constraints: [], level: 1 })).body;
    const a = (await api('POST', `runs/${run.run_ref}/actions`, { workflow: 'planning', action: 'ideas-add', idempotency_key: `faults-key-${seq}`, input: { site_id: 4, ideas: names.map((name) => ({ name, reason: 'x' })) } }, run.token)).body;
    const at = `runs/${run.run_ref}/actions/${a.action_ref}`;
    return { run, a, at, confirm: () => api('POST', `${at}/confirm`, { action_hash: a.action_hash }), get: () => api('GET', at) };
  };
  const names = async () => (await B.db('stores'))[4].map((i) => i.name);
  /** Holds the row of the store, so that a confirmation stops in the middle of its write. */
  const hold = async () => {
    const p = spawn(PSQL, args(SEO), { stdio: ['pipe', 'pipe', 'inherit'] });
    p.stdin.write('begin; select id from seo_content_project_idea_workspaces where site_id = 4 for update;\n');
    await new Promise((r) => p.stdout.once('data', r));
    held = () => new Promise((r) => { held = null; p.once('close', r); p.stdin.end('commit;\n\\q\n'); });
    return held;
  };
  let held = null;
  const waiting = async () => { for (let i = 0; i < 100; i += 1) { const n = sql(SEO, `select pid from pg_stat_activity where datname = '${SEO}' and wait_event_type = 'Lock'`); if (n) return n.split(/\s+/); await pause(100); } throw new Error('nobody waits'); };
  try {
    // 1 — two windows press at the same moment
    for (let round = 1; round <= 3; round += 1) {
      const p = await proposed([`hai cửa sổ ${round}`]); const before = (await names()).length;
      const answers = await Promise.all([p.confirm(), p.confirm(), p.confirm(), p.confirm()]);
      await pause(200);
      const end = await p.get(); const now = await names();
      check(`four_at_once_${round}`, now.length === before + 1 && end.body.status === 'done' && sql(SEO, `select count(*) from seo_external_agent_receipts where action_ref = '${p.a.action_ref}'`) === '1', { answers: answers.map((x) => x.code || x.body.status), store: [before, now.length] });
    }
    // 2 — one is in the middle of writing, the other presses
    { const p = await proposed(['đang ghi thì bấm lần hai']); const before = (await names()).length; const free = await hold();
      const first = p.confirm(); await waiting(); const second = await p.confirm(); const between = (await names()).length; await free();
      const one = await first; check('second_while_first_writes', one.body.status === 'done' && second.body && second.body.status !== 'done' && between === before && (await names()).length === before + 1, { first: one.body.status, second: second.code || second.body.status, unclear: second.body.unclear }); }
    // 3 — the database with the Ideas goes away in the middle of the write
    { const p = await proposed(['đứt kết nối kho']); const before = (await names()).length; const free = await hold();
      const first = p.confirm(); const pids = await waiting(); pids.forEach((x) => sql(SEO, `select pg_terminate_backend(${x})`)); const one = await first; await free();
      const end = await p.get(); check('store_connection_lost', (await names()).length === before && end.body.status !== 'done', { confirm: one.code || one.body.status, now: end.body.status, store: [before, (await names()).length] }); }
    // 4 — the core database goes away after the Ideas were written, before it is noted there
    { const p = await proposed(['đứt kết nối sổ']); const before = (await names()).length; const free = await hold();
      const first = p.confirm(); await waiting();
      const killed = sql(CORE, `select count(pg_terminate_backend(pid)) from pg_stat_activity where datname = '${CORE}' and pid <> pg_backend_pid()`); await free();
      const one = await first; const end = await p.get();
      check('core_connection_lost', (await names()).length === before + 1 && end.body.status === 'done' && end.body.result.count === 1, { killed, confirm: one.code || one.body.status, now: end.body.status, store: [before, (await names()).length] }); }
    // 5 — the core database refuses the note: written, not noted, settled later from the receipt
    { const p = await proposed(['sổ từ chối ghi nhận']); const before = (await names()).length; await B.db('refuse-core');
      const one = await p.confirm(); const during = sql(CORE, `select status from external_agent_run_actions where action_ref = '${p.a.action_ref}'`); await B.db('allow-core');
      const again = await p.confirm(); const end = await p.get();
      check('core_refuses_the_note', during === 'executing' && end.body.status === 'done' && (await names()).length === before + 1, { confirm: one.code || one.body.status || one.status, during, again: again.code || again.body.status, now: end.body.status, store: [before, (await names()).length] }); }
    // 6 — one person takes an Idea back while another puts it into a plan
    { // The plan itself comes from the kit: its own door also asks for a complete Prepare, which is not the subject here.
      const planRef = (await B.db('empty-plan', { site_id: 4 })).plan_ref;
      const ready = async (name) => { const p = await proposed([name]); const done = (await p.confirm()).body; const ref = done.result.written[0].ref; const u = (await api('POST', `${p.at}/undo`, {})).body;
        return { ref, undo: () => api('POST', `runs/${p.run.run_ref}/actions/${u.action_ref}/confirm`, { action_hash: u.action_hash }),
          propose: () => api('POST', 'workflows/planning/ideas-generate', { target_site_id: 4, site_id: 4, ideas: [{ cluster_ref: ref, seed_text: name, source_type: 'manual_seed' }] }),
          plan: () => B.db('propose', { site_id: 4, plan_ref: planRef, ref, name }),
          state: async () => ({ inStore: (await B.db('stores'))[4].some((i) => i.ref === ref), used: Number(sql(SEO, `select (select count(*) from seo_planning_idea_runs where source_ideas::text like '%${ref}%') + (select count(*) from seo_content_plan_items where evidence::text like '%${ref}%')`)) }) }; };
      const tally = { kept: 0, takenBack: 0, broken: [] };
      for (let round = 1; round <= 24; round += 1) {
        const t = await ready(`tranh chấp ${round}`); const use = round % 2 ? t.propose : t.plan;
        const order = round % 4 < 2 ? [t.undo, use] : [use, t.undo]; const first = order[0](); await pause(round % 2 ? (round % 6) * 15 : 300 + (round % 12) * 40); await Promise.all([first, order[1]()]);
        const s = await t.state(); if (s.used > 0 && s.inStore) tally.kept += 1; else if (s.used === 0 && !s.inStore) tally.takenBack += 1; else tally.broken.push({ round, ...s });
      }
      check('use_and_undo_at_once', !!planRef && tally.broken.length === 0 && tally.kept + tally.takenBack === 24, { planRef, ...tally });
      // the same two, with the order fixed by holding the store: whoever waits first is served first
      for (const firstIs of ['undo', 'propose']) { const t = await ready(`thứ tự ${firstIs}`); const free = await hold(); const one = t[firstIs](); await waiting(); const two = firstIs === 'undo' ? t.propose() : t.undo(); await pause(1500);
        const blocked = (await waiting()).length; await free(); const [x, y] = await Promise.all([one, two]); const s = await t.state();
        const good = blocked === 2 && (firstIs === 'undo' ? !s.inStore && s.used === 0 && y.status === 422 : s.inStore && s.used === 1 && y.code === 'action_changed');
        check(`first_${firstIs}`, good, { waiting: blocked, first: x.code || x.status, second: [y.status, y.code, y.body && y.body.error && y.body.error.message], ...s }); } }
  } catch (e) { check('fatal', false, String(e.stack || e).slice(0, 800)); }
  if (held) await held();
  await srv.stop(); await B.db('clean');
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(R, null, 1));
  const bad = Object.values(R).filter((x) => x.result !== 'PASS').length;
  console.log(`${Object.keys(R).length - bad}/${Object.keys(R).length} PASS`); process.exit(bad ? 1 : 0);
})();
