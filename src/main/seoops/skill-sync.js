'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** Read-only parts of the public SEO-OPS Agent Context package used as implicit skills. */
const SKILL_FILE_FILTER = (p) => p === 'AGENTS.md' || p.startsWith('seo-analysis/');

/**
 * Copies the public discovery package files (AGENTS.md + seo-analysis/*) into the session workspace so the
 * native agent can discover the SEO-OPS skill on its own. Every file is checked against the manifest sha256.
 * Paths are taken only from the manifest and must stay inside the workspace.
 */
async function syncSkills({ discoveryUrl, workspaceDir, fetchImpl = globalThis.fetch }) {
  const res = await fetchImpl(discoveryUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`discovery HTTP ${res.status}`);
  const manifest = await res.json();
  const marker = path.join(workspaceDir, '.seo-ops-context.json');
  const previous = readJson(marker);
  if (previous && previous.content_sha256 === manifest.content_sha256) {
    return { version: manifest.version, files: previous.files, cached: true };
  }
  const files = (manifest.files || []).filter((f) => f && typeof f.path === 'string' && SKILL_FILE_FILTER(f.path));
  const written = [];
  for (const f of files) {
    const target = path.resolve(workspaceDir, f.path);
    if (!target.startsWith(path.resolve(workspaceDir) + path.sep)) throw new Error(`unsafe path ${f.path}`);
    if (!String(f.url || '').startsWith(new URL(discoveryUrl).origin + '/')) throw new Error(`foreign url for ${f.path}`);
    const fileRes = await fetchImpl(f.url, { headers: { Accept: 'text/markdown' } });
    if (!fileRes.ok) throw new Error(`file ${f.path} HTTP ${fileRes.status}`);
    const buf = Buffer.from(await fileRes.arrayBuffer());
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (f.sha256 && sha !== f.sha256) throw new Error(`sha256 mismatch for ${f.path}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
    written.push(f.path);
  }
  fs.writeFileSync(marker, JSON.stringify({ version: manifest.version, content_sha256: manifest.content_sha256, files: written }, null, 2));
  return { version: manifest.version, files: written, cached: false };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

module.exports = { syncSkills, SKILL_FILE_FILTER };
