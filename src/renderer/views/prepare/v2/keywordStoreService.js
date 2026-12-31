import { api, unwrap } from '../../../api';

/**
 * Every call Kho từ khóa makes, in one place; the screens never touch Electron. The same functions are plain methods of
 * KeywordStore in the main process, where an Agent can call them without a screen.
 */
export function createKeywordStoreService(a) {
  return {
    overview: () => unwrap(a.keywordStore.overview()),
    site: (siteId) => unwrap(a.keywordStore.site(siteId)),
    search: (req) => unwrap(a.keywordStore.search(req)),
    show: (siteId, keywordId) => unwrap(a.keywordStore.show(siteId, keywordId)),
    block: (siteId, keywordId, note) => unwrap(a.keywordStore.block(siteId, keywordId, note)),
    reopen: (siteId, keywordId) => unwrap(a.keywordStore.reopen(siteId, keywordId)),
    // The Agent reads only the keywords that need it; the run goes on in Main when the screen changes.
    survey: (req) => unwrap(a.foundation.run({ ...req, pendingOnly: true })),
    runner: (siteId) => unwrap(a.foundation.runner(siteId)),
    pause: (siteId) => unwrap(a.foundation.pause(siteId)),
    resume: (req) => unwrap(a.foundation.run(req)),
    onProgress: (siteId, fn) => a.onEvent((ev) => { if (ev.type === 'foundation.progress' && Number(ev.siteId) === Number(siteId)) fn(ev.checkpoint); }),
  };
}

export const keywordStoreService = createKeywordStoreService(api);
