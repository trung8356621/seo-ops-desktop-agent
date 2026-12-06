'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Small JSON record store (one file per key) with atomic writes. Used for the Organization template layer
 * when the product backend has no template endpoint, and for local Plans / execution history.
 */
class JsonStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  file(key) {
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(key)) throw new Error('invalid store key');
    return path.join(this.dir, `${key}.json`);
  }

  load(key) {
    try { return JSON.parse(fs.readFileSync(this.file(key), 'utf8')); } catch { return null; }
  }

  save(key, value) {
    const f = this.file(key);
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, f);
  }

  remove(key) { try { fs.unlinkSync(this.file(key)); } catch { /* absent */ } }

  ids() {
    try { return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { return []; }
  }
}

module.exports = { JsonStore };
