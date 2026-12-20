'use strict';
// Prepare UX finishing pass (FlaUI re-audit 2026-12-21, Desktop 97670a0): the four remaining UX findings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('Website Direction: single-website editing is separate from cluster-wide confirmation with an exact website list', () => {
  const v = read('src/renderer/views/industry/GroupDirections.jsx');
  // Cluster scope card (count + action) comes before the single-website editor.
  assert.ok(v.indexOf('data-ws-cluster-scope="1"') > 0 && v.indexOf('data-ws-cluster-scope="1"') < v.indexOf('data-ws-editor={selected.site_id}'));
  assert.match(v, /data-ws-cluster-confirmed=\{`\$\{confirmedCount\}\/\$\{items\.length\}`\}/);
  assert.match(v, /data-ws-edit-scope=\{selected\.site_id\}/);
  // Confirm only exists inside the preview, which lists every website the call writes.
  const confirmAt = v.indexOf('data-act="group-directions-confirm"');
  const previewAt = v.indexOf('data-ws-confirm-preview={items.length}');
  assert.ok(previewAt > 0 && confirmAt > previewAt, 'confirm button is inside the preview');
  assert.equal((v.match(/data-act="group-directions-confirm"/g) || []).length, 1);
  assert.match(v, /\{items\.map\(\(x\) => \{[\s\S]*data-ws-preview-site=\{x\.domain\}/);
  assert.match(v, /Xác nhận \{items\.length\} website/);
  assert.match(v, /data-act="group-directions-preview-cancel"/);
  // Backend semantics unchanged: one call with every website, full coverage checked on the response.
  assert.match(v, /api\.industry\.confirmDirections\(industryKey, payload\(\)\)/);
  assert.match(v, /r\.confirmed\.length !== items\.length/);
  assert.doesNotMatch(v, /Xác nhận định hướng cho cả cụm \(/);
});

test('Master Strategy: Website Direction wording and the effective version stays stated', () => {
  const v = read('src/renderer/views/MasterStrategyView.jsx');
  assert.doesNotMatch(v, /Chưa có Website Strategy được xác nhận/);
  assert.match(v, /<b>Website Direction của website này<\/b>/);
  assert.match(v, /activeVersion=\{currentActive \? currentActive\.version : null\}/);
  assert.match(v, /Master Strategy v\$\{activeVersion\} đang dùng vẫn có hiệu lực/);
});

test('Keyword Foundation: pending review has direct access, or the exact prerequisite next to the count', () => {
  const p = read('src/renderer/views/PrepareSettings.jsx');
  assert.match(p, /data-prepare-kf-review-open="1"/);
  assert.match(p, /data-prepare-kf-review-blocked="1">duyệt \{assets\.foundation\.blocked \? assets\.foundation\.blocked\.reason/);
  assert.match(p, /data-prepare-kf-review-go=\{assets\.foundation\.blocked\.go\}/);
  assert.match(p, /focusReview=\{reviewFocus\}/);
  const f = read('src/renderer/views/FoundationView.jsx');
  assert.match(f, /focusReview = 0 \}\) \{/);
  assert.match(f, /if \(!focusReview\) return undefined;\s*setStep\(2\);/);
  assert.match(f, /\[data-fnd="review"\], \[data-fnd="review-gated"\], \[data-fnd="need-step1"\]/);
});

test('HTTP 429 and other failed reads end loading, show the error and offer an inline retry', () => {
  const p = read('src/renderer/views/PrepareSettings.jsx');
  // Website Direction no longer stays "Đang tải…" when the cluster summary read failed.
  assert.match(p, /summary\.available === false && summary\.error \? \{ load: 'failed', loadError: summary\.error\.message \}/);
  assert.match(p, /data-prepare-retry=\{module\}/);
  assert.match(p, /data-prepare-retry="all"/);
  for (const dep of ['[life.phase, reloadTick]', '[life.phase, activeStep, reloadTick]', '[siteId, life.phase, life.loading, reloadTick]']) assert.ok(p.includes(dep), dep);
  // A retry after an error shows loading again instead of the stale error.
  assert.match(p, /cur\.siteId === siteId && !cur\.error \? cur/);
  const ms = read('src/renderer/views/MasterStrategyView.jsx');
  assert.match(ms, /data-ms="load-error"/);
  assert.match(ms, /data-act="ms-retry"/);
  assert.match(ms, /if \(loadError && !data\)/);
  const f = read('src/renderer/views/FoundationView.jsx');
  assert.match(f, /data-fnd="load-error"/);
  assert.match(f, /data-act="fnd-load-retry"/);
});
