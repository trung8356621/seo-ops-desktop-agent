'use strict';

/**
 * Text people read: agents write it in a small Markdown, the app shows it as Markdown, and checks and titles read it
 * without the marks. Pure.
 *
 * The rule for prompts keeps every number beside the name it belongs to and every list item a whole sentence: the
 * number and claim checks (here and on SEO-OPS) read sentence by sentence. Hence no tables and no bold numbers.
 */
const MARKDOWN_RULE = [
  'Trình bày bằng Markdown để người đọc lướt được ngay, không viết thành một khối chữ:',
  'câu đầu nêu kết luận, các đoạn cách nhau một dòng trống, mỗi đoạn tối đa 2 câu.',
  'Từ 3 đối tượng, số liệu hoặc ý ngang hàng trở lên thì mỗi ý một dòng bắt đầu bằng "- ".',
  'Mỗi dòng "- " là một câu đủ nghĩa: bắt đầu bằng tên đối tượng, có số kèm đơn vị, kết thúc bằng dấu chấm.',
  'Chỉ in đậm **tên đối tượng**, không in đậm số. Không dùng bảng, tiêu đề #, HTML hay link nhúng.',
  'Trong chuỗi JSON, xuống dòng viết là \\n.',
].join(' ');

const MARKED = /\*\*[^*\n]+\*\*|(?:^|\n)\s*(?:[-*•]|\d{1,2}[.)])\s+\S|(?:^|\n)\s*\|.*\||(?:^|\n)#{1,4}\s|\n\s*\n/u;
const isMarkdown = (text) => MARKED.test(String(text || ''));

/** The words without the Markdown marks; line breaks stay, so list items are still apart. */
function plainText(text) {
  return String(text == null ? '' : text)
    .replace(/\*\*([^*\n]+)\*\*/gu, '$1')
    .replace(/^[ \t]*(?:[-*•]|#{1,4})[ \t]+/gmu, '');
}

// ───────────── Older text without marks ─────────────

/** Positions inside brackets never cut a sentence or a list. */
function depths(t) { let d = 0; return [...t].map((c) => { if (c === '(') d += 1; const at = d; if (c === ')') d = Math.max(0, d - 1); return at; }); }
/** Cuts at the matches of `re` that are outside brackets. */
function cut(text, re) {
  const chars = [...text].length === text.length ? depths(text) : null;
  const out = [];
  let from = 0;
  for (const m of text.matchAll(re)) { if (chars && chars[m.index] > 0) continue; out.push(text.slice(from, m.index)); from = m.index + m[0].length; }
  out.push(text.slice(from));
  return out.map((x) => x.trim()).filter(Boolean);
}
const SENTENCE_END = /(?<=[^\s.]{2}[.!?]|\)[.!?])(?<!\b(?:TP|Tp|tp|ThS|TS|St|vs|v\.v|VD|Vd|vd|No)\.)\s+(?=[\p{Lu}\d"“(])/gu;
const tidy = (x) => x.replace(/^(?:và|và\s+)\s+/iu, '').replace(/[;,]\s*(?:và)?\s*$/iu, '').trim();

/** One sentence that lists things → { lead, items, ordered } or null. Only marks between the items are dropped. */
function listOf(sentence) {
  const numbered = sentence.split(/\s*(?=\(\d{1,2}\)\s)/).map((x) => x.trim()).filter(Boolean);
  if (numbered.length >= 3) {
    const lead = /^\(\d{1,2}\)\s/.test(numbered[0]) ? '' : numbered.shift();
    if (numbered.length >= 2) return { lead, items: numbered.map((x) => tidy(x.replace(/^\(\d{1,2}\)\s*/, ''))), ordered: true };
  }
  const parts = cut(sentence, /:\s+/gu);
  if (parts.length < 2) return null;
  const lead = `${parts[0]}:`;
  const rest = sentence.slice(sentence.indexOf(parts[0]) + parts[0].length).replace(/^\s*:\s+/, '');
  const semi = cut(rest, /;\s+/gu);
  if (semi.length >= 3) return { lead, items: semi.map(tidy), ordered: false };
  // "a (1), b (2), c (3) và d (4)": every item ends in its own brackets.
  const items = cut(rest, /(?<=\)),\s+/gu);
  if (items.length < 2) return null;
  const last = items.pop();
  items.push(...cut(last, /(?<=\))\s+và\s+/gu));
  const whole = items.every((x, i) => (i === items.length - 1 ? /\)[.!?]?$/ : /\)$/).test(x));
  return items.length >= 3 && whole ? { lead, items: items.map(tidy), ordered: false } : null;
}

/** Text to show as Markdown. Marked text stays as written; older plain text gets paragraphs and lists, same words. */
function readableMarkdown(text) {
  const src = String(text == null ? '' : text).replace(/\r\n/g, '\n').trim();
  if (!src || isMarkdown(src)) return src;
  const blocks = [];
  for (const line of src.split('\n').map((x) => x.trim()).filter(Boolean)) {
    let para = '';
    const flush = () => { if (para) blocks.push(para); para = ''; };
    for (const s of cut(line, SENTENCE_END)) {
      const list = listOf(s);
      if (list) {
        flush();
        if (list.lead) blocks.push(list.lead);
        blocks.push(list.items.map((x, i) => `${list.ordered ? `${i + 1}.` : '-'} ${x}`).join('\n'));
      } else if (para && para.length + s.length > 200) { flush(); para = s; } else para = para ? `${para} ${s}` : s;
    }
    flush();
  }
  return blocks.join('\n\n');
}

module.exports = { MARKDOWN_RULE, isMarkdown, plainText, readableMarkdown };
