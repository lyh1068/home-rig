// The user's story library: which stories there are, their search index, and searching it. NOTES.md describes the list.
// The index is made on the PC by a long job (see worker.js). Searching happens on this Mac, so it works with the PC off.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto'), fs = require('fs'), http = require('http'), net = require('net'), os = require('os'), path = require('path');
const Story = require('./story.js');
const LIST = process.env.GPU_LIBRARY_LIST || path.join(os.homedir(), 'GPU Jobs/Library/list.json');
const TEXTS = process.env.GPU_LIBRARY_TEXTS || path.join(os.homedir(), 'GPU Jobs/Library/stories');
const HOME = process.env.GPU_SEARCH_DIR || path.join(os.homedir(), 'Library/Application Support/gpu-jobs/search');
const SIZE = Number(process.env.GPU_SEARCH_SIZE) || 1000, WIDE = 1024;      // characters in a piece, numbers in a vector
const file = n => path.join(HOME, n);

// ---- the library ----------------------------------------------------------
function articles() {                             // one entry per story; copies of the same story are left out
  let list; try { list = JSON.parse(fs.readFileSync(LIST, 'utf8')).articles; } catch (e) { throw new Error(`the story list could not be read (${LIST}): ${e.message}`); }
  const only = process.env.GPU_LIBRARY_ONLY ? new Set(JSON.parse(fs.readFileSync(process.env.GPU_LIBRARY_ONLY, 'utf8'))) : null;      // for trials
  return list.filter(x => !x.duplicate_of && typeof x.p === 'string' && (!only || only.has(x.p)));
}
const real = new Map();                           // where a folder really is, links followed
const place = d => { if (!real.has(d)) real.set(d, fs.realpathSync(d)); return real.get(d); };
function inside(p) {                              // only ordinary files that really are in the library folder
  const f = path.resolve(TEXTS, p), top = place(TEXTS), d = place(path.dirname(f));
  if (!(d === top || d.startsWith(top + path.sep)) || !fs.lstatSync(f).isFile()) throw new Error('not a story in the library');
  return f;
}
const open = p => Story.readText(inside(p));
const pieces = p => Story.pieces(open(p), SIZE);
const texts = (x, list) => list.map(t => `${x.title}\n${t}`);      // what the model reads
const key = list => crypto.createHash('sha256').update(JSON.stringify([1, SIZE, list])).digest('hex').slice(0, 20);

// ---- the index: vectors.bin only grows; done.jsonl says which rows belong to which text -----------------------
function finished() {                             // lost: how many texts have a line but no longer have all their rows
  const done = new Map(); let rows = 0, held = 0, lost = 0;
  try { held = Math.floor(fs.statSync(file('vectors.bin')).size / WIDE); } catch {}
  try { for (const l of fs.readFileSync(file('done.jsonl'), 'utf8').split('\n')) { let d; try { d = JSON.parse(l); } catch { continue; } if (d.at + d.n > held) { lost++; continue; } done.set(d.k, d); rows = Math.max(rows, d.at + d.n); } } catch {}
  return { done, rows, lost };
}
function info() { try { return JSON.parse(fs.readFileSync(file('stories.json'), 'utf8')); } catch { return null; } }

// ---- the small model on this Mac ------------------------------------------
// It listens on this Mac only, behind a random password, and stops after ten quiet minutes or with the app.
let model = null, starting = null, quiet = null;
const PROGRAM = process.env.GPU_SEARCH_PROGRAM || file('llama/llama-b13721/llama-server');
const freePort = () => new Promise((ok, no) => { const s = net.createServer().on('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
function ask(m, method, route, body, ms) {
  return new Promise((ok, no) => {
    const q = http.request({ host: '127.0.0.1', port: m.port, method, path: route, timeout: ms, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${m.password}` } }, r => { let t = ''; r.setEncoding('utf8').on('data', d => { t += d; }).on('end', () => ok({ status: r.statusCode, text: t })); });
    q.on('timeout', () => q.destroy(new Error('no answer'))).on('error', no); q.end(body && JSON.stringify(body));
  });
}
async function start() {
  if (!fs.existsSync(PROGRAM) || !fs.existsSync(file('model.gguf'))) throw new Error('the search model is not installed on this Mac');
  const m = { port: await freePort(), password: crypto.randomBytes(18).toString('hex'), gone: false };
  // The shell only waits: when this app ends, its input closes and it stops the model.
  m.p = spawn('/bin/sh', ['-c', 'exec 3<&0; "$@" </dev/null >/dev/null 2>&1 3<&- & k=$!; (cat <&3 >/dev/null; kill $k) & wait $k', 'sh', PROGRAM, '-m', file('model.gguf'), '--embedding', '--pooling', 'last', '--host', '127.0.0.1', '--port', String(m.port), '-c', '2048', '-b', '2048', '-ub', '2048', '-np', '1', '--no-warmup', '--offline', '--no-webui'],
    { stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: os.homedir(), USER: os.userInfo().username, TMPDIR: os.tmpdir(), LLAMA_API_KEY: m.password } });
  m.p.on('error', () => { m.gone = true; }).on('close', () => { m.gone = true; if (model === m) model = null; }); m.p.stdin.on('error', () => {});
  for (const end = Date.now() + 60000; Date.now() < end && !m.gone; await new Promise(r => setTimeout(r, 100))) try { if ((await ask(m, 'GET', '/health', null, 2000)).status === 200) return m; } catch {}
  m.p.stdin.destroy(); throw new Error('the search model did not start on this Mac');
}
function rest() { if (model) model.p.stdin.destroy(); model = null; }
async function vector(text) {
  clearTimeout(quiet);
  if (!model || model.gone) model = await (starting ||= start().finally(() => { starting = null; }));      // searches at the same moment share one
  quiet = setTimeout(rest, 600000); quiet.unref();
  const r = await ask(model, 'POST', '/v1/embeddings', { input: [text] }, 60000);
  if (r.status !== 200) throw new Error(`the search model answered ${r.status}`);
  const v = Float32Array.from(JSON.parse(r.text).data[0].embedding);
  if (v.length !== WIDE) throw new Error('the search model gave an unexpected answer');
  return v;
}
const TASK = 'Given a description of a story in Chinese or English, retrieve passages of the story it describes';
const question = q => vector(`Instruct: ${TASK}\nQuery:${q}`);

// ---- searching ------------------------------------------------------------
async function rowsOf(s) { const h = await fs.promises.open(file('vectors.bin')); try { const b = Buffer.alloc(s.n * WIDE); await h.read(b, 0, b.length, s.at * WIDE); return new Int8Array(b.buffer, b.byteOffset, b.length); } finally { await h.close(); } }
async function average(s) {
  const r = await rowsOf(s), v = new Float32Array(WIDE);
  for (let k = 0; k < s.n; k++) { let n = 0; for (let i = 0; i < WIDE; i++) n += r[k * WIDE + i] ** 2; n = Math.sqrt(n) || 1; for (let i = 0; i < WIDE; i++) v[i] += r[k * WIDE + i] / n; }
  return v;
}
// Goes through the whole index a block at a time. Gives every story its best pieces: [{ s, score, best }]
async function compare(q, stories) {
  let size = 0; for (let i = 0; i < WIDE; i++) size += q[i] * q[i]; size = Math.sqrt(size) || 1;
  const list = [...stories].sort((a, b) => a.at - b.at), out = list.map(s => ({ s, top: [-1, -1, -1], best: 0 })), BLOCK = 8192, b = Buffer.alloc(BLOCK * WIDE), rows = new Int8Array(b.buffer, b.byteOffset, b.length);
  const h = await fs.promises.open(file('vectors.bin')); let k = 0;
  try {
    for (let from = 0; k < list.length; from += BLOCK) {
      const { bytesRead } = await h.read(b, 0, b.length, from * WIDE), n = Math.floor(bytesRead / WIDE); if (!n) break;
      for (let row = Math.max(from, list[k].at); row < from + n;) {
        const s = list[k], o = (row - from) * WIDE; let dot = 0, len = 0;
        for (let i = 0; i < WIDE; i++) { const x = rows[o + i]; dot += x * q[i]; len += x * x; }
        const c = dot / (Math.sqrt(len) || 1) / size, t = out[k].top;
        if (c > t[0]) { t[2] = t[1]; t[1] = t[0]; t[0] = c; out[k].best = row - s.at; } else if (c > t[1]) { t[2] = t[1]; t[1] = c; } else if (c > t[2]) t[2] = c;
        if (++row >= s.at + s.n) { if (++k >= list.length) break; row = Math.max(row, list[k].at); }
      }
    }
  } finally { await h.close(); }
  return out;
}
// Matching by words: how many of the question's pairs of characters a story contains, rare ones counting more (BM25).
// words-*.bin holds the Chinese characters of every story as 16-bit numbers, with a 0 wherever something else stood between them.
const HAN = /\p{Script=Han}/u;
const han = new Uint8Array(65536); for (let c = 0x3400; c < 0xfb00; c++) if (HAN.test(String.fromCharCode(c))) han[c] = 1;
function letters(list) {
  const t = list.join('\n'), out = new Uint16Array(t.length + 1); let n = 0;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (han[c]) out[n++] = c; else if (n && out[n - 1]) out[n++] = 0; }
  if (n && out[n - 1]) out[n++] = 0;
  return out.subarray(0, n);
}
function pairs(q) { const l = letters([q]), s = new Set(); for (let i = 0; i + 1 < l.length; i++) if (l[i] && l[i + 1]) s.add(l[i] * 65536 + l[i + 1]); return [...s]; }
async function match(q, info, stories) {          // a score for each of the stories, in their order
  const g = pairs(q), score = new Float64Array(stories.length); if (!g.length || !info.words) return score;
  const one = new Uint16Array(65536), two = new Uint16Array(65536); let ones = 0, twos = 0;
  for (const p of g) { const a = Math.floor(p / 65536), b = p % 65536; one[a] ||= ++ones; two[b] ||= ++twos; }
  const wide = twos + 1, grid = new Uint16Array((ones + 1) * wide); g.forEach((p, k) => { grid[one[Math.floor(p / 65536)] * wide + two[p % 65536]] = k + 1; });
  const all = [...info.stories].sort((a, b) => a.w - b.w), seen = new Float64Array(g.length), mean = all.reduce((n, s) => n + s.l, 0) / all.length, want = new Map(stories.map((s, k) => [s, k])), found = [];
  const h = await fs.promises.open(file(info.words)), BLOCK = 4e6;
  try {
    for (let k = 0; k < all.length;) {            // whole stories, a few megabytes at a time
      const from = all[k].w; let end = k; while (end < all.length && (end === k || all[end].w + all[end].l - from <= BLOCK)) end++;
      const size = all[end - 1].w + all[end - 1].l - from, b = new Uint16Array(size); await h.read(new Uint8Array(b.buffer), 0, size * 2, from * 2);
      for (; k < end; k++) {
        const s = all[k], count = new Uint32Array(g.length); let last = 0, any = false;
        for (let i = s.w - from, e = i + s.l; i < e; i++) { const c = b[i]; if (last) { const y = two[c]; if (y) { const x = grid[last * wide + y]; if (x) { count[x - 1]++; any = true; } } } last = one[c]; }
        if (any) { for (let x = 0; x < g.length; x++) if (count[x]) seen[x]++; if (want.has(s)) found.push([want.get(s), count, s.l]); }
      }
    }
  } finally { await h.close(); }
  for (const [k, count, l] of found) for (let x = 0; x < g.length; x++) if (count[x]) score[k] += Math.log(1 + (all.length - seen[x] + 0.5) / (seen[x] + 0.5)) * count[x] * 2.2 / (count[x] + 1.2 * (0.25 + 0.75 * l / mean));
  return score;
}
// Puts two kinds of score on the same scale
function level(a) { const m = a.reduce((x, y) => x + y, 0) / a.length, s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) || 1; return Array.from(a, x => (x - m) / s); }
module.exports = { letters, match, level, HOME, LIST, TEXTS, SIZE, WIDE, file, articles, inside, open, pieces, texts, key, finished, info, vector, question, average, compare, rest };
