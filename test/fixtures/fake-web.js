'use strict';

/**
 * Deterministic web for research-tool tests and the Electron E2E (no network). A fetchText-compatible function
 * that serves: the keyless search endpoint (HTML results page), robots.txt files and a few market pages with
 * prices and publication dates. Hosts are `.example.vn` / `.test` names; nothing here is a real source.
 *
 * Env (read on each call): FAKE_WEB_BLOCKED=1 → the search endpoint answers with a bot challenge.
 */

const PAGES = {
  'https://xuong-a.example.vn/bao-gia-may-balo': {
    title: 'Báo giá may balo theo yêu cầu 2026 – Xưởng A (MẪU KIỂM THỬ)',
    published: '2026-11-20T08:00:00+07:00',
    body: '<main><h1>Báo giá may balo theo yêu cầu</h1><p>Giá may balo quà tặng in logo từ 95.000 đ đến 260.000 đ mỗi chiếc tùy chất liệu.</p><p>Số lượng tối thiểu (MOQ) 100 chiếc; thời gian sản xuất 15–20 ngày.</p></main>',
  },
  'https://xuong-b.example.vn/may-tui-vai-canvas': {
    title: 'May túi vải canvas số lượng lớn – Xưởng B (MẪU KIỂM THỬ)',
    published: '2026-10-02T09:00:00+07:00',
    body: '<article><h1>May túi canvas</h1><p>Túi canvas in logo giá từ 28.000 đ, đơn tối thiểu 300 túi.</p><p>Mùa cao điểm đặt hàng quà tặng là tháng 10 đến tháng 1.</p></article>',
  },
  'https://site7.test/': { title: 'Website của Owner (MẪU)', published: null, body: '<main><p>Trang chủ website Owner.</p></main>' },
  // Capability discovery tests: a stand-in for the provider documentation page (no network, not the real page).
  'https://serpapi.com/google-trends-api': { title: 'Google Trends API (MẪU KIỂM THỬ)', published: null, body: '<main><h1>Google Trends API</h1><p>data_type: TIMESERIES, GEO_MAP, RELATED_QUERIES, RELATED_TOPICS.</p></main>' },
};

const RESULTS = [
  { url: 'https://xuong-a.example.vn/bao-gia-may-balo', title: 'Báo giá may balo theo yêu cầu 2026 – Xưởng A', snippet: 'Giá may balo quà tặng in logo từ 95.000 đ, MOQ 100 chiếc.' },
  { url: 'https://site7.test/', title: 'Website của Owner', snippet: 'Xưởng may balo, túi xách theo yêu cầu.' },
  { url: 'https://xuong-b.example.vn/may-tui-vai-canvas', title: 'May túi vải canvas số lượng lớn – Xưởng B', snippet: 'Túi canvas in logo giá từ 28.000 đ.' },
];

function resultsHtml() {
  const items = RESULTS.map((r) => `<div class="result results_links web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(r.url)}&amp;rut=x">${r.title}</a></h2><a class="result__snippet" href="#">${r.snippet}</a></div>`);
  return `<html><body><div class="result result--ad"><a class="result__a" href="https://ads.example/">Quảng cáo</a></div>${items.join('')}</body></html>`;
}

function pageHtml(p) {
  return `<html lang="vi"><head><title>${p.title}</title>${p.published ? `<meta property="article:published_time" content="${p.published}">` : ''}<meta name="description" content="${p.title}"></head><body><nav>menu</nav>${p.body}<footer>footer</footer></body></html>`;
}

const requests = [];

async function fakeFetch(raw, opts = {}) {
  const url = String(raw);
  requests.push({ url, method: opts.method || 'GET' });
  if (url.startsWith('https://html.duckduckgo.com/html/')) {
    if (process.env.FAKE_WEB_BLOCKED === '1') return { url, status: 202, body: '<html><form id="challenge-form">anomaly</form></html>', type: 'text/html', truncated: false, redirects: [] };
    return { url, status: 200, body: resultsHtml(), type: 'text/html; charset=UTF-8', truncated: false, redirects: [] };
  }
  if (url.endsWith('/robots.txt')) {
    const body = url.includes('xuong-b.example.vn') ? 'User-agent: *\nDisallow: /noi-bo/\n' : '';
    return { url, status: body ? 200 : 404, body, type: 'text/plain', truncated: false, redirects: [] };
  }
  const p = PAGES[url];
  if (!p) return { url, status: 404, body: '<html><title>404</title></html>', type: 'text/html', truncated: false, redirects: [] };
  return { url, status: 200, body: pageHtml(p), type: 'text/html; charset=utf-8', truncated: false, redirects: [] };
}

module.exports = { fakeFetch, requests, PAGES, RESULTS };
