'use strict';

/**
 * Master Strategy expansion gate (Owner rule, Prepare UX Redesign V2, 2026-12-21).
 *
 * Adding topics to a confirmed topic registry ("+ Thêm chủ đề", "Đề xuất bổ sung", "Generate chủ đề mới" and their
 * IPC / backend mutations) needs both:
 *   1. the initial Master Strategy confirmed (strategy_init.state = confirmed, an active version), and
 *   2. Keyword Foundation applied and verified for that website (verify sets unlocked_at / verified_at).
 * A disabled backend growth gate (`gate:false`) is not a verification. Shared by Electron main (enforcement) and the
 * renderer (what the screens show), so both read the same rule.
 *
 * @param status foundation.status(site) (full, or the Prepare workspace's compact copy)
 */
function expansionGate(status) {
  const s = status || {};
  const si = s.strategy_init || {};
  const active = s.strategy && s.strategy.active_version != null && s.strategy.active_version !== '';
  const confirmed = si.state === 'confirmed' && !!active;
  const verified = !!(s.verified_at || s.unlocked_at || s.unlocked === true);
  const missing = [];
  if (!confirmed) missing.push('Chiến lược ban đầu chưa được xác nhận');
  if (!verified) missing.push('Kho từ khóa chưa áp dụng và xác minh');
  return { allowed: confirmed && verified, confirmed, verified, missing };
}

/** Is the registry already confirmed (so a new generation is an addition, not the initial set)? */
function registryConfirmed(status) {
  return !!(status && status.strategy_init && status.strategy_init.state === 'confirmed');
}

module.exports = { expansionGate, registryConfirmed };
