// Turns a story file into passages to read aloud: [{ text, gap }], where gap is the pause after it in seconds.
// pieces() cuts the same text into larger pieces for the story search.
'use strict';
const fs = require('fs');
const LONG = 160, SHORT = 12, MOST = 100000;      // characters

function readText(f) {
  if (fs.statSync(f).size > 8e6) throw new Error('larger than 8 MB');
  const b = fs.readFileSync(f), mark = b.length > 1 ? b.readUInt16BE(0) : 0; let t;
  if (mark === 0xfffe || mark === 0xfeff) t = new TextDecoder(mark === 0xfffe ? 'utf-16le' : 'utf-16be').decode(b);
  else try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('gb18030').decode(b); }
  const odd = (t.match(/[\0-\x08\x0e-\x1f\ufffd]/g) || []).length;      // almost any bytes "work" as gb18030, so look at what came out
  if (odd > 1 && odd > t.length / 100) throw new Error('it is not plain text, or is saved in an unusual way; save it again as UTF-8');
  return t;
}
// Details at the top of a file, between two --- lines. Every line must look like one, because a story may also begin with a divider.
const DETAILS = /^\s*---[ \t]*\n(?:[ \t]*\n|[\p{L}\w][\p{L}\w .-]*:(?:[ \t].*)?\n|[ \t]+[^\s].*\n|-[ \t].*\n|#.*\n)*---[ \t]*(?:\n|$)/u;
const spoken = t => /[\p{L}\p{N}]/u.test(t);
const heading = t => /^(第.{1,7}[章节回卷部]|[0-9０-９]{1,3}|[一二三四五六七八九十百]{1,4})([\s、.．:：]|$)/.test(t) && t.length <= 25;
function clean(line) {
  return line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^<>]*>/g, '').replace(/https?:\/\/[\x21-\x7e]+/g, '')
    .replace(/^\s*(?:>\s*)*(?:[-*+]\s+)?/, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
}
function cut(t) {                                 // long paragraphs, at the end of a sentence where there is one
  const parts = [];
  while (t.length > LONG) {
    const head = t.slice(0, LONG), ends = [/[。！？!?…]+[」』”’）)]*/g, /[，、；：,;:]/g].map(re => [...head.matchAll(re)].map(m => m.index + m[0].length).filter(i => i >= 40).pop()).filter(Boolean);
    const at = ends[0] || LONG; parts.push(t.slice(0, at)); t = t.slice(at).trim();
  }
  if (spoken(t)) parts.push(t); else if (parts.length) parts[parts.length - 1] += t;
  return parts;
}
function tidy(raw) {                              // the lines of the story, without file details and web link cards
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(DETAILS, '');
  return text.split('\n').map(l => l.trim()).filter(Boolean).filter((l, k, all) => l !== '查看详情' && !(all[k + 1] === '查看详情' && l.length <= 40 && !/[。！？!?…」”.]$/.test(l)));      // web link cards: a book title and "see details"
}
function passages(raw) {
  const list = []; let joining = false;
  const pause = s => { if (list.length) list[list.length - 1].gap = Math.max(list[list.length - 1].gap, s); joining = false; };
  for (const line of tidy(raw)) {
    const title = /^\s*#{1,6}\s/.test(line), t = clean(line.replace(/^\s*#{1,6}\s+/, ''));
    if (!t) continue;
    if (!spoken(t)) { pause(1.2); continue; }     // a divider or a line of dots is silence
    if (title || heading(t)) { pause(1.2); cut(t).forEach(x => list.push({ text: x, gap: 0.55 })); pause(1.2); continue; }
    for (const part of cut(t)) {                  // very short lines sound odd alone, so they join the next one
      const last = list[list.length - 1];
      if (joining && last.text.length < SHORT && last.text.length + part.length <= LONG) last.text += (/[\p{L}\p{N}]$/u.test(last.text) ? '，' : '') + part;
      else list.push({ text: part, gap: 0.55 });
      joining = true;
    }
  }
  return list;
}
function problem(list) {                          // why this text cannot be read aloud, or null
  const all = list.map(p => p.text).join(''), letters = (all.match(/\p{L}/gu) || []).length, chinese = (all.match(/\p{Script=Han}/gu) || []).length;
  if (!letters) return 'there is no text to read';
  if (chinese < letters * 0.5) return 'it is not mainly Chinese, and this voice was chosen and tested for Chinese stories';
  if (all.length > MOST) return `it has ${all.length} characters; the limit is ${MOST}, about 7 hours of sound. Give it one story at a time`;
  return null;
}
function pieces(raw, size) {                      // for the story search: whole lines packed into pieces of about this many characters
  const list = []; let now = '';
  for (const l of tidy(raw)) {
    let t = clean(l.replace(/^#{1,6}\s+/, '')); if (!spoken(t)) continue;
    if (now && now.length + t.length > size) { list.push(now); now = ''; }
    while (t.length > size) { list.push(t.slice(0, size)); t = t.slice(size); }
    now += (now && '\n') + t;
  }
  if (now) { if (list.length && now.length < size / 4) list[list.length - 1] += '\n' + now; else list.push(now); }
  return list;
}
module.exports = { readText, passages, pieces, problem };
