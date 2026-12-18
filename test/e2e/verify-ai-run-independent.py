"""Independent check of a real AI skill run against the ORIGINAL input files.

Does not use the Desktop parser or normaliser: it reads the vendor CSV exports directly (stdlib csv, encoding sniffed)
and resolves each citation to the raw row by its key (keyword / domain / query+page), then compares the cited value
with the raw cell. It also scans every number in the finding text against all raw cells and the GSC backend packet.

Usage: python -I verify-ai-run-independent.py <ai-run.json> <fixtures dir> [<out.json>]
"""
import csv, io, json, re, sys
from urllib.parse import unquote
from pathlib import Path

# Raw column per normalised field, per vendor file (from the vendors' export headers, not from Desktop code).
COLS = {
    'ahrefs': {'keyword': 'Keyword', 'position': 'Current position', 'previous_position': 'Previous position', 'volume': 'Volume', 'difficulty': 'KD', 'cpc': 'CPC', 'url': 'Current URL', 'traffic': 'Current organic traffic', 'parent_topic': 'Parent Topic'},
    'semrush': {'keyword': 'Keyword', 'intent': 'Intent', 'volume': 'Volume', 'difficulty': 'Keyword Difficulty', 'cpc': 'CPC (USD)', 'serp_features': 'SERP Features'},
    'competitors': {'domain': 'Domain', 'common_keywords': 'Common keywords', 'organic_keywords': 'Organic keywords', 'organic_traffic': 'Organic traffic'},
    'gsc': {'query': 'Query', 'page': 'Page', 'clicks': 'Clicks', 'impressions': 'Impressions', 'ctr': 'CTR', 'position': 'Position'},
}
KEYS = {'ahrefs': ['keyword'], 'semrush': ['keyword'], 'competitors': ['domain'], 'gsc': ['query', 'page']}


def read_rows(p):
    b = p.read_bytes()
    enc = 'utf-16' if b[:2] in (b'\xff\xfe', b'\xfe\xff') else 'utf-8-sig'
    text = b.decode(enc)
    delim = '\t' if text.split('\n', 1)[0].count('\t') > text.split('\n', 1)[0].count(',') else ','
    return list(csv.DictReader(io.StringIO(text), delimiter=delim))


def kind_of(name):
    n = name.lower()
    return 'ahrefs' if n.startswith('ahrefs') else 'semrush' if n.startswith('semrush') else 'competitors' if 'competitor' in n else 'gsc' if n.startswith('gsc') else None


def num(v):
    if v is None:
        return None
    s = str(v).strip().replace('%', '').replace(',', '')
    try:
        return float(s)
    except ValueError:
        return None


def same(cited, raw, field):
    a, b = num(cited), num(raw)
    if a is not None and b is not None:
        cands = [b, b / 100] if field == 'ctr' else [b]
        return any(abs(a - c) <= max(0.01 * abs(c), 1e-9) for c in cands)
    return norm(cited) == norm(raw)


def norm(v):
    # Desktop percent-encodes URLs on import; the vendor file keeps Unicode. Compare decoded, case-insensitive.
    return unquote(str(v)).strip().lower()


def main():
    run = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    fx = Path(sys.argv[2])
    raw = {}
    all_numbers = set()
    for f in fx.iterdir():
        if f.suffix.lower() == '.csv' and kind_of(f.name):
            raw[f.name] = (kind_of(f.name), read_rows(f))
            for r in raw[f.name][1]:
                for v in r.values():
                    n = num(v)
                    if n is not None:
                        all_numbers.add(n)
    packets = {p['id']: p for p in run.get('packets', []) if p.get('id')}
    for p in packets.values():
        if p.get('mode') == 'backend':  # synthetic GSC from the fake SEO-OPS server: compare with the packet itself
            for r in p.get('rows', []):
                for v in r.values():
                    n = num(v)
                    if n is not None:
                        all_numbers.add(n)
    out = {'run_id': run.get('id'), 'mode': run.get('mode'), 'model': run.get('model'), 'citations': [], 'numbers': []}
    findings = (run.get('result') or {}).get('findings', [])
    for fi, f in enumerate(findings):
        for ev in f.get('evidence') or []:
            ref = str(ev.get('ref', ''))
            m = re.match(r'^(E\d+)#(\d+)$', ref)
            res = {'finding': fi + 1, 'ref': ref, 'field': ev.get('field'), 'value': ev.get('value')}
            if not m or m.group(1) not in packets:
                res['status'] = 'unknown_ref'
            else:
                p = packets[m.group(1)]
                idx = int(m.group(2)) - 1
                prow = p['rows'][idx] if 0 <= idx < len(p.get('rows', [])) else None
                fname = re.search(r'\(([^()]+\.(?:csv|json|tsv))\)', p.get('source') or '')
                if prow is None:
                    res['status'] = 'unknown_row'
                elif not fname:
                    res['source'] = 'backend'
                    res['status'] = 'verified_backend' if ev.get('field') in prow and same(ev.get('value'), prow[ev.get('field')], ev.get('field')) else 'mismatch_backend'
                else:
                    kind, rows = raw.get(fname.group(1), (None, []))
                    cols = COLS.get(kind, {})
                    keys = KEYS.get(kind, [])
                    hit = [r for r in rows if all(norm(r.get(cols[k], '')) == norm(prow.get(k, '')) for k in keys if k in prow)]
                    res['source'] = fname.group(1)
                    res['raw_key'] = {k: prow.get(k) for k in keys}
                    if not hit:
                        res['status'] = 'row_not_in_file'
                    elif ev.get('field') not in cols:
                        res['status'] = 'field_not_in_file'
                    else:
                        rv = hit[0].get(cols[ev['field']])
                        res['raw_value'] = rv
                        res['status'] = 'verified' if same(ev.get('value'), rv, ev['field']) else 'mismatch'
            out['citations'].append(res)
        text = ' '.join(str(f.get(k) or '') for k in ('title', 'action', 'rationale'))
        for tok in re.findall(r'\d[\d.,]*%?', text):
            n = num(tok.rstrip('.,'))
            if n is None or (1900 <= n <= 2100 and float(n).is_integer()) or n < 10:
                continue
            ok = any(abs(n - x) <= max(0.01 * abs(x), 1e-9) or abs(n / 100 - x) <= 1e-9 for x in all_numbers)
            out['numbers'].append({'finding': fi + 1, 'number': tok, 'in_input': ok})
    st = [c['status'] for c in out['citations']]
    out['totals'] = {
        'findings': len(findings),
        'citations': len(st),
        'verified': sum(s in ('verified', 'verified_backend') for s in st),
        'mismatch': sum(s.startswith('mismatch') for s in st),
        'other': sum(s not in ('verified', 'verified_backend') and not s.startswith('mismatch') for s in st),
        'numbers_checked': len(out['numbers']),
        'numbers_not_in_input': sum(not n['in_input'] for n in out['numbers']),
    }
    s = json.dumps(out, ensure_ascii=False, indent=1)
    if len(sys.argv) > 3:
        Path(sys.argv[3]).write_text(s, encoding='utf-8')
    print(json.dumps(out['totals']))


if __name__ == '__main__':
    main()
