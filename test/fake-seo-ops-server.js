'use strict';
/* Local fake of the SEO-OPS External Agent MCP + discovery endpoints for the Electron smoke test. */
const http = require('node:http');
const crypto = require('node:crypto');

// Dummy key in the real SEO-OPS format (ext_agent_{8hex}_{secret}); not a real credential.
const FAKE_KEY = 'ext_agent_0a1b2c3d_' + 'FakeSecretForLocalTestsOnly0123456789abc';

function start(port = 0) {
  const skill = '# SEO-OPS skill (fake)';
  const sha = crypto.createHash('sha256').update(skill).digest('hex');
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.method === 'GET' && req.url === '/api/v1/external-agent/context') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ version: 'fake', content_sha256: 'fake1', files: [{ path: 'seo-analysis/SKILL.md', url: `${base}/api/v1/external-agent/context/files/seo-analysis/SKILL.md`, sha256: sha }] }));
    }
    if (req.method === 'GET' && req.url.startsWith('/api/v1/external-agent/context/files/')) return res.end(skill);
    if (req.method === 'POST' && req.url === '/api/v1/external-agent/mcp') {
      if (req.headers.authorization !== `Bearer ${FAKE_KEY}`) { res.statusCode = 401; return res.end('{}'); }
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const msg = JSON.parse(body);
        if (msg.id === undefined) { res.statusCode = 202; return res.end(); } // MCP notification
        // Mirrors the SEO-OPS opt-in (B-08): native clients get only dot-free names.
        const native = String(req.headers['x-seo-ops-tool-names'] || '').toLowerCase() === 'native';
        const toolNames = ['seo.site_list', 'seo.data_read', 'seo.context_prepare'].map((n) => (native ? n.replace('.', '_') : n));
        const result = {
          initialize: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake-seo-ops', version: '0' }, connection: { id: 1, name: 'fake-readonly', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 1, site_id: null } },
          'tools/list': { tools: toolNames.map((name) => ({ name, description: `Read-only ${name} (fake)`, inputSchema: { type: 'object', properties: { site_id: { type: 'integer' } } } })) },
          'tools/call': { structuredContent: { sites: [{ site_id: 5, domain: 'site5.test', status: 'active' }, { site_id: 7, domain: 'site7.test', status: 'active' }], connection_site_id: null } },
        }[msg.method];
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
      });
      return undefined;
    }
    res.statusCode = 404;
    return res.end();
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { start, FAKE_KEY };
if (require.main === module) start(Number(process.argv[2] || 8765)).then((s) => console.log(`fake SEO-OPS on ${s.address().port}`));
