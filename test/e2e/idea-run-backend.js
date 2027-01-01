'use strict';
/**
 * The real SEO-OPS (client + addons) over HTTP on throwaway PostgreSQL databases, for tests of Agent runs. Several PHP
 * processes behind one address, so that two requests really run at the same time. The address in front of them can lose an
 * answer: `cut(match, 'before' | 'after')` drops the connection of the next matching request, before or after PHP got it.
 */
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PHP = process.env.IR_PHP || 'php';
const CLIENT = path.join(__dirname, '..', '..', '..', 'client');
const EXT = ['-d', 'extension=pdo_pgsql', '-d', 'extension=pgsql', '-d', 'memory_limit=1G'];

function env(more = {}) {
  const [core, seo] = [process.env.IR_CORE_DB || '', process.env.IR_SEO_DB || ''];
  if (!core.endsWith('_test') || !seo.endsWith('_test')) throw new Error('IR_CORE_DB and IR_SEO_DB must name databases that end in _test.');
  const db = (p, name) => ({ [`${p}_DRIVER`]: 'pgsql', [`${p}_HOST`]: '127.0.0.1', [`${p}_PORT`]: '5432', [`${p}_DATABASE`]: name, [`${p}_USERNAME`]: 'postgres', [`${p}_PASSWORD`]: '' });
  return { ...process.env, ...db('DB', core), ...db('SEO_DB', seo), DB_CONNECTION: 'mysql', CACHE_STORE: 'database', CACHE_DRIVER: 'database', QUEUE_CONNECTION: 'sync', SESSION_DRIVER: 'array', APP_DEBUG: 'false', LOG_CHANNEL: 'stderr', EXTERNAL_AGENT_RUNS_ENABLED: 'true', EXTERNAL_AGENT_RUNS_MAX_LEVEL: '1', ...more };
}

function db(op, more = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(PHP, [...EXT, path.join(__dirname, 'idea-run-backend.php')], { env: env({ CACHE_STORE: 'array', CACHE_DRIVER: 'array' }) });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', () => { try { resolve(JSON.parse(out)); } catch { reject(new Error(`${op}: ${(out + err).slice(0, 1500)}`)); } });
    p.stdin.end(JSON.stringify({ op, ...more }));
  });
}

const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

async function start({ workers = 4, more = {} } = {}) {
  const log = fs.openSync(path.join(os.tmpdir(), `idea-run-php-${process.pid}.log`), 'w');
  const php = [];
  for (let i = 0; i < workers; i += 1) {
    const port = await freePort(); // eslint-disable-line no-await-in-loop -- one after the other, so that no port is given twice
    php.push({ port, busy: 0, p: spawn(PHP, [...EXT, '-S', `127.0.0.1:${port}`, '-t', 'public', 'public/index.php'], { cwd: CLIENT, env: env(more), stdio: ['ignore', log, log] }) });
  }
  const cuts = []; const seen = []; const firsts = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const f = firsts.findIndex((x) => x.match(`${req.method} ${req.url}`, Buffer.concat(chunks).toString('utf8')));
      if (f >= 0) await firsts.splice(f, 1)[0].run().catch(() => {});
      const n = cuts.findIndex((c) => c.match.test(`${req.method} ${req.url}`));
      const cut = n >= 0 ? cuts.splice(n, 1)[0] : null;
      const line = { method: req.method, path: req.url.replace('/api/v1/external-agent/', ''), as: /^Bearer .*(?:run|rt)_/i.test(req.headers.authorization || '') ? 'run' : 'key', status: null, cut: cut ? cut.when : null };
      seen.push(line);
      if (cut && cut.when === 'before') { req.socket.destroy(); return; }
      const w = php.reduce((a, b) => (b.busy < a.busy ? b : a)); w.busy += 1;
      const up = http.request({ host: '127.0.0.1', port: w.port, method: req.method, path: req.url, headers: { ...req.headers, connection: 'close' } }, (r) => {
        const body = []; r.on('data', (c) => body.push(c));
        r.on('end', () => { w.busy -= 1; line.status = r.statusCode; if (cut) { req.socket.destroy(); return; } const h = { ...r.headers }; delete h['transfer-encoding']; res.writeHead(r.statusCode, h); res.end(Buffer.concat(body)); });
      });
      up.on('error', () => { w.busy -= 1; line.status = 'php'; req.socket.destroy(); });
      up.end(Buffer.concat(chunks));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const w of php) for (let i = 0; ; i += 1) { const ok = await new Promise((r) => { const s = net.connect(w.port, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); }); if (ok) break; if (i > 100) throw new Error('php did not start'); await new Promise((r) => setTimeout(r, 100)); } // eslint-disable-line no-await-in-loop
  return {
    url: `http://127.0.0.1:${server.address().port}`, seen,
    cut: (match, when) => cuts.push({ match, when }),
    /** Runs `run` once, before the first request `match(line, body)` accepts is passed on. */
    first: (match, run) => firsts.push({ match, run }),
    stop: async () => { server.closeAllConnections?.(); server.close(); for (const w of php) w.p.kill(); await new Promise((r) => setTimeout(r, 300)); try { fs.closeSync(log); } catch { /* closed */ } },
  };
}

const topic = (id, name, goal, scope, hints = []) => ({ id: `dir_ideae2e${id}`, name, goal, content_scope: scope, keywords_hint: hints, status: 'active' });
/** Six invented websites with approved Prepare; the fifth has no approved strategy. */
const SEED = {
  sites: [
    { site_id: 1, domain: 'congtybalo.test', direction: 'Xưởng may balo cho doanh nghiệp, đặt theo lô có in logo.', priorities: ['Balo laptop cho nhân viên'], goals: 'Nhận đơn đặt balo đồng phục của công ty', audiences: 'Phòng hành chính nhân sự', topics: [topic('b1', 'Balo laptop đồng phục', 'Lấy báo giá', 'Chọn mẫu, chất liệu, in logo', ['balo laptop in logo']), topic('b2', 'Balo quà tặng sự kiện', 'Lấy đơn theo sự kiện', 'Hội nghị, khai trương')], ideas: ['balo laptop đồng phục công ty', 'balo quà tặng hội nghị khách hàng', 'quy trình in logo lên balo'] },
    { site_id: 2, domain: 'xuongmay.test', direction: 'Xưởng may gia công túi vải số lượng lớn.', priorities: [], goals: 'Nhận gia công', audiences: 'Chủ thương hiệu', topics: [topic('x1', 'Gia công túi vải', 'Lấy báo giá gia công', 'Quy trình, giá, thời gian')], ideas: ['giá gia công túi vải'] },
    { site_id: 3, domain: 'maytuivai.test', direction: 'Túi vải không dệt cho cửa hàng bán lẻ.', priorities: [], goals: 'Bán sỉ túi', audiences: 'Chủ cửa hàng', topics: [topic('k1', 'Túi vải không dệt', 'Lấy đơn sỉ', 'Kích thước, định lượng, in ấn')], ideas: ['túi vải không dệt ép nhiệt', 'túi vải không dệt đựng quần áo'] },
    { site_id: 4, domain: 'maytuicanvas.test', direction: 'Chuyên túi canvas may theo yêu cầu cho doanh nghiệp và cửa hàng, nhấn vào túi dùng lâu dài thay túi nhựa.', priorities: ['Túi canvas làm quà tặng khách hàng'], goals: 'Tăng yêu cầu báo giá túi canvas in logo', audiences: 'Phòng marketing, chủ cửa hàng thời trang, ban tổ chức sự kiện', restrictions: 'Không viết về túi da và balo học sinh.', topics: [topic('c1', 'Túi canvas in logo doanh nghiệp', 'Lấy yêu cầu báo giá', 'Kỹ thuật in, vị trí in, số lượng đặt, túi cho sự kiện', ['túi canvas in logo']), topic('c2', 'Chất liệu và định lượng canvas', 'Giúp khách chọn đúng vải', 'Độ dày, độ bền, cách giặt', ['vải canvas 12oz']), topic('c3', 'Túi canvas quà tặng', 'Đơn theo dịp', 'Quà khách hàng, hội nghị, khai trương')], ideas: ['túi canvas in logo giá rẻ', 'túi canvas 12oz là gì', 'túi canvas quà tặng khách hàng'] },
    { site_id: 5, domain: 'balohocsinh.test', direction: 'Balo học sinh bán theo lớp và trường.', priorities: [], goals: '', audiences: '', topics: [], ideas: [] },
    { site_id: 6, domain: 'hopphat.test', direction: 'Xưởng may balo túi xách tổng hợp.', priorities: [], goals: 'Nhận đơn may mẫu', audiences: 'Khách đặt may theo mẫu', topics: [topic('h1', 'May balo túi xách theo mẫu', 'Lấy đơn đặt may', 'Nhận mẫu, báo giá, thời gian')], ideas: ['may balo theo mẫu riêng'] },
  ],
  findings: [
    { key: 'f1', statement: 'Khách doanh nghiệp hỏi nhiều về túi canvas có ngăn đựng laptop khi đặt quà tặng hội nghị.', claim_type: 'inference', confidence: 'medium', site_ids: [4] },
    { key: 'f2', statement: 'Người mua so sánh độ bền hình in lụa và in chuyển nhiệt trên vải canvas trước khi đặt.', claim_type: 'verified_fact', confidence: 'high', site_ids: [4] },
    { key: 'f3', statement: 'Nhu cầu đặt balo đồng phục tăng vào quý 1.', claim_type: 'inference', confidence: 'medium', site_ids: [] },
  ],
  facts: [
    { id: 'bf1', kind: 'moq', value: '100 sản phẩm', condition: '', status: 'confirmed', site_ids: [] },
    { id: 'bf2', kind: 'sample_time', value: '3–5 ngày', condition: '', status: 'confirmed', site_ids: [] },
    { id: 'bf3', kind: 'forbidden', value: 'Không viết “rẻ nhất thị trường”', condition: '', status: 'confirmed', site_ids: [] },
  ],
};

module.exports = { start, db, SEED };
