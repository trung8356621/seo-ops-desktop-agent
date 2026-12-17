function nonNegativeInt(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

export function approvedRemaining(status) {
  return nonNegativeInt(status?.coverage?.by_state?.approved);
}

export function isTimeoutError(error) {
  return error?.name === 'AbortError' || error?.name === 'TimeoutError'
    || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(error?.code)
    || /timed?\s*out|timeout/i.test(String(error?.message || ''));
}

export async function withApplyLock(lock, task) {
  if (lock.current) return null;
  lock.current = true;
  try { return await task(); } finally { lock.current = false; }
}

export async function applyFoundationUntilDone({ apply, refresh, initialStatus, onProgress = () => {} }) {
  const total = approvedRemaining(initialStatus);
  if (total === null) throw new Error('Không xác định được tổng số dữ liệu chờ Apply.');
  const progress = { total, applied: 0, processed: 0, remaining: total, stale: 0, failed: 0 };
  onProgress({ ...progress, state: 'running' });

  while (progress.remaining > 0) {
    const before = progress.remaining;
    let response;
    try {
      response = await apply();
    } catch (error) {
      if (!isTimeoutError(error)) {
        error.applyProgress = { ...progress };
        throw error;
      }
      let status;
      try { status = await refresh(); } catch (_) {
        error.applyProgress = { ...progress };
        throw error;
      }
      const refreshedRemaining = approvedRemaining(status);
      if (refreshedRemaining === null || refreshedRemaining >= before) {
        error.applyProgress = { ...progress, remaining: refreshedRemaining ?? before };
        throw error;
      }
      progress.remaining = refreshedRemaining;
      progress.processed = total - refreshedRemaining;
      const currentApplied = nonNegativeInt(status?.coverage?.by_state?.applied);
      const initialApplied = nonNegativeInt(initialStatus?.coverage?.by_state?.applied) || 0;
      if (currentApplied !== null) progress.applied = Math.max(progress.applied, currentApplied - initialApplied);
      onProgress({ ...progress, state: 'running' });
      continue;
    }

    const remaining = nonNegativeInt(response?.remaining);
    if (remaining === null) throw Object.assign(new Error('Backend không trả remaining hợp lệ.'), { applyProgress: { ...progress } });
    if (remaining >= before) throw Object.assign(new Error('Apply không có tiến triển; đã dừng an toàn.'), { applyProgress: { ...progress, remaining } });
    progress.applied += nonNegativeInt(response?.counts?.applied) || 0;
    progress.stale += nonNegativeInt(response?.counts?.stale) || 0;
    progress.failed += nonNegativeInt(response?.counts?.failed) || 0;
    progress.remaining = remaining;
    progress.processed = total - remaining;
    onProgress({ ...progress, state: 'running' });
    if (progress.failed > 0) {
      throw Object.assign(new Error(`Backend báo ${progress.failed} mục Apply lỗi.`), { applyProgress: { ...progress } });
    }
  }

  const status = await refresh();
  const confirmedRemaining = approvedRemaining(status);
  if (confirmedRemaining !== 0) {
    throw Object.assign(new Error('Backend chưa xác nhận Apply hoàn tất.'), { applyProgress: { ...progress, remaining: confirmedRemaining ?? progress.remaining } });
  }
  onProgress({ ...progress, remaining: 0, processed: total, state: 'done' });
  return { ...progress, remaining: 0, processed: total, status };
}
