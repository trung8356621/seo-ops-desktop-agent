/**
 * The Agent step of a plan being analysed. The run lives outside the screens: opening another tab, or another page of the
 * app, neither stops it nor starts it a second time. A finished run is kept, failed or not: only the Manager starts another
 * one, also when SEO-OPS did not take the result. `clear` allows the next automatic run (a new analysis was asked for).
 */
export function createAnalysisRuns() {
  const runs = new Map();
  const subs = new Set();
  let version = 0;
  const tell = () => { version += 1; subs.forEach((f) => f()); };
  return {
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    version: () => version,
    get: (ref) => runs.get(ref) || null,
    clear(ref) { runs.delete(ref); tell(); },
    /** start: () => Promise. Resolves to its result, or null when it failed or one is already running. */
    async run(ref, start) {
      if ((runs.get(ref) || {}).running) return null;
      runs.set(ref, { running: true, error: '', startedAt: Date.now() });
      tell();
      try {
        const out = await start();
        runs.set(ref, { running: false, error: '' });
        return out || {};
      } catch (e) {
        runs.set(ref, { running: false, error: (e && e.message) || 'Agent chưa trả kết quả hợp lệ.' });
        return null;
      } finally { tell(); }
    },
  };
}
export const analysisRuns = createAnalysisRuns();
