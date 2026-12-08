'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

/**
 * Manual local Backup ZIP (Core). Collects the local-first Manager data (templates, Plans, Skills, conversation
 * history) into a ZIP the Manager saves where they choose. Never included: settings (connection key, provider
 * authentication), runtime folders, provider profiles, or any file whose name looks like a secret. No upload,
 * no automatic server sync.
 */

const SECRET_NAME = /(^|[._-])(settings|secret|secrets|credential|credentials|token|tokens|auth|key|keys|cookie|cookies|\.env)([._-]|$)|\.env$|\.pem$|\.key$/i;
const MAX_FILES = 20000;
const MAX_BYTES = 512 * 1024 * 1024;

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function dosTime(d) {
  return {
    time: ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff,
    date: (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff,
  };
}

/** Minimal ZIP writer (deflate), enough for a backup archive. entries: [{ name, data: Buffer, mtime }] */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8');
    const raw = e.data;
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const { time, date } = dosTime(e.mtime || new Date());
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12); central.writeUInt16LE(date, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function walk(root, rel, out, excluded) {
  let names;
  try { names = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const d of names) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (SECRET_NAME.test(d.name)) { excluded.push(r); continue; }
    if (d.isSymbolicLink()) { excluded.push(r); continue; }
    if (d.isDirectory()) walk(root, r, out, excluded);
    else if (d.isFile() && (d.name.endsWith('.json') || d.name.endsWith('.md'))) out.push(r);
    else excluded.push(r);
  }
}

/**
 * @param {{ userData: string, include: string[], now?: Date, appVersion?: string }} opts include = top-level dirs under userData
 * @returns {{ buffer: Buffer, manifest: object }}
 */
function buildBackup({ userData, include, now = new Date(), appVersion = '0', extra = [] }) {
  const files = [];
  const excluded = [];
  for (const top of include) {
    if (SECRET_NAME.test(top)) { excluded.push(top); continue; }
    walk(userData, top, files, excluded);
  }
  if (files.length > MAX_FILES) throw Object.assign(new Error('Backup quá lớn (số file).'), { kind: 'unsupported' });
  let bytes = 0;
  const entries = files.map((rel) => {
    const abs = path.join(userData, rel);
    const data = fs.readFileSync(abs);
    bytes += data.length;
    if (bytes > MAX_BYTES) throw Object.assign(new Error('Backup quá lớn (dung lượng).'), { kind: 'unsupported' });
    return { name: `data/${rel}`, data, mtime: fs.statSync(abs).mtime };
  });
  for (const e of extra) entries.push({ name: `data/${e.name}`, data: Buffer.from(JSON.stringify(e.value, null, 2)), mtime: now });
  const manifest = {
    schema: 'native-manager.backup.v1',
    created_at: now.toISOString(),
    app_version: appVersion,
    files: files.length + extra.length,
    bytes,
    included: include,
    excluded_count: excluded.length,
    policy: 'Local Manager data only. Settings, connection keys, provider authentication and runtime folders are never included.',
  };
  entries.unshift({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)), mtime: now });
  return { buffer: zip(entries), manifest, excluded };
}

module.exports = { buildBackup, zip, crc32, SECRET_NAME };
