#!/usr/bin/env node
// Home Rig: lets chats in the Claude desktop app use the user's Windows GPU PC.
// It speaks MCP over standard input and output and uses no outside packages.
// The only commands it can run are fixed: gpu status, gpu wake, and gpu run with one of the
// scripts in this folder. What a chat writes is only ever sent as data, never as a command.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto'), fs = require('fs'), http = require('http'), os = require('os');
const path = require('path'), readline = require('readline');

const GPU = process.env.GPU_COMMAND || path.join(os.homedir(), '.local/bin/gpu');
const PORT = Number(process.env.GPU_OLLAMA_PORT) || 11434;
const WAIT_MS = Number(process.env.GPU_WAIT_MS) || 45000;   // one tool call never waits longer than this
const DEFAULT_MODEL = 'hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL';
const UPRIGHT = path.join(__dirname, 'upright.js'), SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
const here = f => fs.readFileSync(path.join(__dirname, f), 'utf8'), IMAGE_SCRIPT = here('make-image.sh'), IMAGE_CODE = here('image.py');
const IMAGE_DIR = process.env.GPU_IMAGE_DIR || path.join(os.homedir(), 'Pictures/GPU PC');
const SHAPES = { square: [1024, 1024], landscape: [1344, 768], portrait: [768, 1344] };
const JOB_LIMIT_MS = 15 * 60 * 1000, MAX_PROMPT = 120000, MAX_OUTPUT = 200000, MAX_IMAGE = 40e6;
const ENV = { ...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };

const Settings = require('./settings.js'), Jobs = require('./jobs.js'), ABOUT = require('../manifest.json');   // the name and version are kept only there
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Told extends Error {}   // an error whose message is meant for the user
const set = f => { try { return f(); } catch (e) { throw new Told(e.message); } };   // what is wrong with the settings, the user should know

// ---- the PC ---------------------------------------------------------------
function gpu(args, timeoutMs) {
  return new Promise(resolve => {
    const p = spawn(GPU, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ENV });
    let out = '';
    const add = d => { if (out.length < 20000) out += d; };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const timer = setTimeout(() => p.kill('SIGTERM'), timeoutMs);
    p.on('error', e => { clearTimeout(timer); resolve({ code: 127, out: e.code === 'ENOENT' ? `The gpu command was not found at ${GPU}.` : e.message }); });
    p.on('close', code => { clearTimeout(timer); resolve({ code, out: out.trim() }); });
  });
}

let checking = null, lastGood = 0;
function check() {            // calls that overlap share one check
  if (!checking) checking = gpu(['status'], 40000).then(r => {
    checking = null;
    const game = /^\s*- game: (.+?) is running/m.exec(r.out);
    const s = { on: r.code === 0, off: r.code === 255, text: r.out, game: game && game[1] };
    lastGood = s.on && !s.game ? Date.now() : 0;
    return s;
  });
  return checking;
}

let waking = null;
function wake() {
  if (!waking) waking = gpu(['wake'], 240000).then(r => { waking = null; return r; });
  return waking;
}

// ---- Ollama ---------------------------------------------------------------
function hosts() {
  return set(() => Settings.get('GPU_HOSTS')).split(/\s+/).filter(Boolean);
}

function request(host, method, route, body, { timeoutMs, onLine, signal } = {}) {
  return new Promise((resolve, reject) => {
    const data = body && JSON.stringify(body);
    const req = http.request({ host, port: PORT, method, path: route, signal, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, res => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', d => {
        text += d;
        if (onLine && res.statusCode === 200) {
          let i;
          while ((i = text.indexOf('\n')) >= 0) {
            const line = text.slice(0, i); text = text.slice(i + 1);
            try { if (line.trim()) onLine(JSON.parse(line)); } catch (e) { req.destroy(e); return; }
          }
        }
      });
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, text }); });
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new Error('timed out')), timeoutMs);
    req.on('error', e => { clearTimeout(timer); reject(e); });
    if (data) req.write(data);
    req.end();
  });
}

function findOllama() {       // asks every address at once and uses the first that answers
  const all = hosts();
  return new Promise(resolve => {
    let left = all.length;
    if (!left) resolve(null);
    for (const h of all) request(h, 'GET', '/api/version', null, { timeoutMs: 3000 })
      .then(r => r.status === 200, () => false)
      .then(ok => { if (ok) resolve(h); else if (--left === 0) resolve(null); });
  });
}
async function getJson(host, route) {
  const r = await request(host, 'GET', route, null, { timeoutMs: 8000 });
  if (r.status !== 200) throw new Told(`Ollama answered with an error (${r.status}).`);
  return JSON.parse(r.text);
}

// Starts one of the serve scripts on the PC. Detached, so closing the app does not cut it off;
// each script stops its own server when it has been idle for a while.
function launch(name, kind) {
  const script = set(() => Settings.forPC(here(`${name}.sh`), kind)), log = path.join(os.tmpdir(), `gpu-connector-${name}-${process.pid}.log`), fd = fs.openSync(log, 'w', 0o600);
  const p = spawn(GPU, ['run', script], { detached: true, stdio: ['ignore', fd, fd], env: ENV }), server = { ended: false };
  fs.closeSync(fd);
  p.on('error', () => { server.ended = true; }); p.on('exit', () => { server.ended = true; }); p.unref();
  server.tail = () => { try { const t = fs.readFileSync(log, 'utf8').trim().split('\n').slice(-3).join('\n').slice(-600); return t ? `\nLast messages:\n${t}` : ''; } catch { return ''; } };
  return server;
}

let starting = null;
function startOllama() {
  if (!starting) starting = (async () => {
    const server = launch('serve-ollama', 'ollama');
    for (let i = 0; i < 30; i++) {
      await sleep(2000);
      const h = await findOllama();
      if (h) return h;
      if (server.ended) break;
    }
    throw new Told(`Ollama did not start on the PC.${server.tail()}`);
  })().finally(() => { starting = null; });
  return starting;
}

// ---- ComfyUI --------------------------------------------------------------
// ComfyUI is reachable only from the PC itself, so requests go through make-image.sh and image.py there.
// The request travels on standard input as JSON; onLine gets each JSON line that comes back.
function imageScript(input, timeoutMs, onLine) {
  const script = input.free ? IMAGE_SCRIPT : set(() => Settings.forPC(IMAGE_SCRIPT, 'pictures'));      // to free the card it needs no folders
  return new Promise(resolve => {
    const p = spawn(GPU, ['run', '-i', script], { stdio: ['pipe', 'pipe', 'pipe'], env: ENV });
    let buf = [], size = 0, err = '';
    const line = t => { let d; try { d = JSON.parse(t); } catch { if (t.trim() && err.length < 2000) err += t.slice(0, 300) + '\n'; return; } if (d && typeof d === 'object') onLine(d); };
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      if ((size += d.length) > MAX_IMAGE) { p.kill('SIGTERM'); return; }
      const parts = d.split('\n');
      while (parts.length > 1) { buf.push(parts.shift()); line(buf.join('')); buf = []; }
      buf.push(parts[0]);
    });
    p.stderr.on('data', d => { if (err.length < 2000) err += d; });
    const timer = setTimeout(() => p.kill('SIGTERM'), timeoutMs);
    p.on('error', e => { clearTimeout(timer); resolve({ code: 127, err: e.message }); });
    p.on('close', code => { clearTimeout(timer); if (buf.join('')) line(buf.join('')); resolve({ code, err: err.trim() }); });
    p.stdin.on('error', () => {}); p.stdin.end(`${JSON.stringify(IMAGE_CODE)}\n${JSON.stringify(input)}`);
  });
}

let imagesMayBeLoaded = true;   // unknown after a restart, so check once
async function freeComfyUI() {
  if (!imagesMayBeLoaded) return false;
  let freed = false, error = null;
  const r = await imageScript({ free: true }, 45000, d => { freed = !!d.freed; if (typeof d.error === 'string') error = d.error; });
  if (error) throw new Told(`${error} A picture may still be in progress, so nothing else was loaded. Try again in a minute.`);
  if (r.code === 0) imagesMayBeLoaded = false;
  return freed;
}

function preview(file) {        // a smaller JPEG for the chat; the full picture stays in the file
  return new Promise(resolve => {
    const out = path.join(os.tmpdir(), `gpu-connector-${crypto.randomBytes(6).toString('hex')}.jpg`);
    const p = spawn('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '1024', file, '--out', out], { stdio: 'ignore' });
    const done = () => { let b = null; try { b = fs.readFileSync(out); fs.unlinkSync(out); } catch {} resolve(b && b.length < 700000 ? b.toString('base64') : null); };
    p.on('error', done); p.on('close', done);
  });
}

function mac(command, args) {   // one of the picture programs that come with macOS
  return new Promise(resolve => {
    const p = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], env: ENV }); let out = '';
    p.stdout.on('data', d => { out += d; }); p.on('error', () => resolve(null)); p.on('close', code => resolve(code === 0 ? out : null));
    setTimeout(() => p.kill('SIGKILL'), 60000).unref();
  });
}

// Pictures a chat may edit: the user's own in GPU Jobs/Pictures, and those made here before. Only ordinary files directly
// in these two folders count, chosen by name; links are left out, so nothing elsewhere can be picked up.
function madePictures() {
  let list = []; try { list = fs.readdirSync(IMAGE_DIR, { withFileTypes: true }); } catch {}
  return list.filter(e => e.isFile() && /^[^.].*\.png$/i.test(e.name)).map(e => e.name).sort().reverse();
}
function findPicture(given) {
  Jobs.folders();
  const own = Jobs.dir('pictures', 'in'), name = ([own, IMAGE_DIR].includes(path.dirname(given)) ? path.basename(given) : given).normalize('NFC');
  for (const [dir, names] of [[own, Jobs.waiting('pictures')], [IMAGE_DIR, madePictures()]]) {
    const hit = names.find(n => n.normalize('NFC') === name);
    if (hit) return path.join(dir, hit);
  }
  throw new Told(`There is no picture called "${given.slice(0, 200)}". Use the exact name of a file in "${own}", which long_jobs lists, or of a picture made earlier. The newest of those: ${madePictures().slice(0, 5).join(' | ') || 'none'}`);
}

async function upright(file, to, most) {      // writes an upright PNG copy without place, date or camera details, and gives its width and height
  if (fs.statSync(file).size > 100e6) throw new Told('That picture file is larger than 100 MB.');
  const made = await mac('/usr/bin/osascript', ['-l', 'JavaScript', UPRIGHT, file, to, String(most)]) !== null && await mac('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', to]);
  const [, w, h] = /pixelWidth: (\d+)\s+pixelHeight: (\d+)/.exec(made || '') || [];
  if (!w) throw new Told('That file could not be read as a picture.');
  return [Number(w), Number(h)];
}
async function firstFrame(file) {             // for a video; the PC gives it the size of the clip
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-connector-')), a = path.join(dir, 'a.png'), b = path.join(dir, 'b.png');
  try {
    const size = await upright(file, a, 1536);
    if (await mac('/usr/bin/sips', ['--matchTo', SRGB, a, '--out', b]) === null) throw new Told('That picture could not be prepared for a video.');
    return { picture: fs.readFileSync(b).toString('base64'), size };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// The model works at about one megapixel, so the copy that is sent has that size, in the same proportions.
async function copyForEditing(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-connector-')), a = path.join(dir, 'a.png'), b = path.join(dir, 'b.png');
  try {
    const [w, h] = await upright(file, a, 2048);
    if (w / h > 4 || h / w > 4) throw new Told('That picture is too long and narrow to edit: one side is more than four times the other.');
    const keep = w % 16 === 0 && h % 16 === 0 && Math.abs(w * h / 1024 ** 2 - 1) < 0.06;   // already right, for example made here
    const side = r => Math.round(1024 * Math.sqrt(r) / 16) * 16, [width, height] = keep ? [w, h] : [side(w / h), side(h / w)];
    if (await mac('/usr/bin/sips', ['--matchTo', SRGB, '-z', String(height), String(width), a, '--out', b]) === null) throw new Told('That picture could not be prepared for editing.');
    return { picture: fs.readFileSync(b).toString('base64'), width, height };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function save(png, seed, note) {
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
  const t = new Date(), two = n => String(n).padStart(2, '0');
  const name = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}.${two(t.getMinutes())}.${two(t.getSeconds())} seed ${seed}${note}`;
  for (let i = 1; ; i++) {
    const file = path.join(IMAGE_DIR, `${name}${i > 1 ? ` (${i})` : ''}.png`);
    try { fs.writeFileSync(file, png, { flag: 'wx' }); return file; } catch (e) { if (e.code !== 'EEXIST' || i > 50) throw new Told(`The picture was made but could not be saved in ${IMAGE_DIR}: ${e.message}`); }
  }
}

// ---- questions and pictures -----------------------------------------------
const jobs = new Map();
async function pcIsFree(kind, model) {
  const long = Jobs.active(), shares = long && ['batch', 'summaries'].includes(long.kind);   // a question can share the model with a text batch or summaries; nothing else fits next to a long job
  if (long && kind === 'question' && shares && model !== long.model) throw new Told(`${long.kind === 'batch' ? 'A text batch' : 'A summary'} is using ${long.model}. A question with another model would make the PC swap models back and forth. Ask with that model, or wait for it.`);
  if (long && !(kind === 'question' && shares)) throw new Told('A long job is using the graphics card. Wait for it, or ask the user whether to stop it with stop_long_job.');
  if (Date.now() - lastGood > 60000) {
    const s = await check();
    if (s.off) throw new Told('The PC is off or unreachable. Use gpu_wake first, then ask again.');
    if (!s.on) throw new Told(`Could not check the PC:\n${s.text}`);
    if (s.game) throw new Told(`A game is running on the PC (${s.game}). Games come first, so nothing was sent. Tell the user, and try again when they have finished.`);
  }
}

async function draw(job, a) {
  await pcIsFree('picture');
  let input;
  if (!a.file) input = { width: SHAPES[a.shape][0], height: SHAPES[a.shape][1] };
  else {
    job.stage = 'preparing a copy of the picture'; input = await copyForEditing(a.file);
    job.label = `${input.width}x${input.height}, seed ${a.seed}. Edited from "${path.basename(a.file)}", which has not changed`;
  }
  job.stage = 'starting ComfyUI on the PC';
  imagesMayBeLoaded = true;
  const server = launch('serve-comfyui', 'pictures');   // ends at once if ComfyUI is already running
  let png = null, error = null;
  const r = await imageScript({ prompt: a.prompt, ...input, seed: a.seed }, JOB_LIMIT_MS, d => {
    if (typeof d.stage === 'string') job.stage = d.stage;
    if (typeof d.error === 'string') error = d.error;
    if (typeof d.image === 'string') png = Buffer.from(d.image, 'base64');
  });
  if (error) throw new Told(error.slice(0, 800) + (/did not start/.test(error) ? server.tail() : ''));
  if (!png || png.length < 100 || png.readUInt32BE(0) !== 0x89504e47) throw new Told(`The PC did not send a picture back.${r.err ? `\n${r.err.split('\n').pop().slice(-500)}` : ''}`);
  job.file = save(png, a.seed, a.file ? ' edited' : '');
  job.hidden = a.preview === false;
  if (!job.hidden) job.jpeg = await preview(job.file);
}

async function answer(job, a) {
  await pcIsFree('question', a.model);
  await freeComfyUI();          // the two kinds of model do not fit on the GPU together
  let host = await findOllama();
  if (!host) { job.stage = 'starting Ollama on the PC'; host = await startOllama(); }
  const names = ((await getJson(host, '/api/tags')).models || []).map(m => m.name);
  if (!names.includes(a.model)) throw new Told(`The PC does not have the model "${a.model}". It has:\n${names.map(n => `- ${n}`).join('\n') || '- none'}`);
  const loaded = ((await getJson(host, '/api/ps')).models || []).some(m => m.name === a.model);
  job.stage = loaded ? 'waiting for the model' : 'loading the model, which can take a minute or more';
  const messages = [{ role: 'user', content: a.prompt }];
  if (a.system) messages.unshift({ role: 'system', content: a.system });
  let failed = null;
  const r = await request(host, 'POST', '/api/chat',
    { model: a.model, messages, stream: true, think: a.think, keep_alive: '10m', options: { num_predict: a.max_tokens } },
    { timeoutMs: JOB_LIMIT_MS, onLine: d => {
      if (d.error) failed = String(d.error);
      const m = d.message || {};
      if (m.thinking) job.stage = 'thinking';
      if (m.content) { job.stage = 'writing the answer'; if (job.text.length < MAX_OUTPUT) job.text += m.content; }
      if (d.done) job.end = d;
    } });
  if (r.status !== 200) { let e = r.text; try { e = JSON.parse(r.text).error || e; } catch {} throw new Told(`Ollama refused the question: ${String(e).slice(0, 500)}`); }
  if (failed) throw new Told(`The model stopped with an error: ${failed.slice(0, 500)}`);
  if (!job.end) throw new Told('The connection to the PC ended before the answer was finished.');
}

function begin(kind, work, a, label) {
  for (const [id, j] of jobs) if (j.finished && Date.now() - j.finished > 3600000) jobs.delete(id);
  const open = [...jobs.values()].filter(j => !j.finished);
  if (open.some(j => j.kind !== kind)) throw new Told(`The PC is still busy with ${kind === 'picture' ? 'a question' : 'a picture'}. Wait for it to finish, because both do not fit on the GPU together.`);
  if (open.length >= 3) throw new Told('Three requests are already in progress. Wait for one to finish.');
  const job = { id: crypto.randomBytes(4).toString('hex'), kind, label, stage: 'checking the PC', text: '', began: Date.now() };
  jobs.set(job.id, job);
  job.promise = work(job, a).catch(e => { job.error = e instanceof Told ? e.message : `The PC could not be reached: ${e.message}`; }).then(() => { job.finished = Date.now(); });
  return job;
}

async function report(job) {
  await Promise.race([job.promise, sleep(WAIT_MS)]);
  const secs = Math.round(((job.finished || Date.now()) - job.began) / 1000);
  if (!job.finished) return say(`Not finished yet after ${secs} seconds: ${job.stage}.\nCall get_local_answer with job_id "${job.id}" to keep waiting.`);
  if (job.error) return say(job.error + (job.text ? `\n\nPartial answer:\n${job.text}` : ''), true);
  if (job.kind === 'picture') {
    const r = say(`Saved on the Mac: ${job.file}\n${job.label}. Took ${secs} seconds.${job.jpeg ? ' The picture shown here is a smaller preview.' : job.hidden ? ' As asked, the picture was not sent to this chat. Tell the user where the file is.' : ' No preview could be made, so tell the user where the file is.'}`);
    if (job.jpeg) r.content.unshift({ type: 'image', data: job.jpeg, mimeType: 'image/jpeg' });
    return r;
  }
  const d = job.end, speed = d.eval_duration ? ` at ${(d.eval_count / (d.eval_duration / 1e9)).toFixed(0)} tokens/s` : '';
  const cut = d.done_reason === 'length' ? '\nThe answer was cut off at max_tokens. Ask again with a higher limit if the rest is needed.' : '';
  return say(`${job.text.trim() || '(The model returned an empty answer.)'}\n\n---\nFrom ${job.label} on the GPU PC: ${secs} seconds, ${d.eval_count} tokens${speed}.${cut}`);
}

// ---- tools ----------------------------------------------------------------
const say = (text, isError) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const JOB_ID = { type: 'string', pattern: '^[0-9a-f]{8}$', description: 'The job_id given by ask_local_model, make_image or edit_image' };

const TOOLS = {
  gpu_status: {
    title: 'Check the GPU PC', annotations: { readOnlyHint: true, openWorldHint: false }, inputSchema: obj({}),
    description: "See whether the user's Windows GPU PC (RTX 3090, 24 GB) is on, what it is doing, whether a game is running, and which local models are available or loaded. Takes about 10 seconds.",
    async run() {
      const s = await check();
      if (s.off) return say('The PC is off or unreachable. gpu_wake can wake it.');
      if (!s.on) return say(`Could not check the PC:\n${s.text}`, true);
      let extra = 'Ollama: not running. ask_local_model starts it when needed.';
      const h = await findOllama();
      if (h) try {
        const [tags, ps] = await Promise.all([getJson(h, '/api/tags'), getJson(h, '/api/ps')]);
        const list = (a, f) => (a || []).map(f).join(', ') || 'none';
        extra = `Ollama: running. Models: ${list(tags.models, m => m.name)}. Loaded now: ${list(ps.models, m => `${m.name} (${(m.size_vram / 1e9).toFixed(1)} GB of GPU memory)`)}`;
      } catch { extra = 'Ollama: starting or stopping, so its models could not be listed.'; }
      return say(`${s.text}\n${extra}`);
    } },
  gpu_wake: {
    title: 'Wake the GPU PC', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: obj({}),
    description: "Wake the user's Windows GPU PC. Usually takes about 35 seconds and at most 3 minutes. Only wake it when the task needs it. This connector cannot turn it off again: the user does that, or asks Claude Code on the Mac.",
    async run() {
      const r = await Promise.race([wake(), sleep(WAIT_MS)]);
      if (!r) return say('Still waking up. Call gpu_wake again to keep waiting.');
      return say(r.out || (r.code === 0 ? 'The PC is on.' : 'The PC did not wake.'), r.code !== 0);
    } },
  ask_local_model: {
    title: 'Ask a local model', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: "Send a question to a language model running on the user's own GPU PC, through Ollama. The text stays on the user's own machines once sent. The model sees only what is in prompt and system, not this conversation. The PC must be on. If the model is not loaded yet, the first answer takes about a minute; you then may get a job_id to use with get_local_answer. It is refused while a game is running.",
    inputSchema: obj({
      prompt: { type: 'string', minLength: 1, maxLength: MAX_PROMPT, description: 'The full question, including any text it should work on' },
      system: { type: 'string', maxLength: 20000, description: 'Optional instructions for how the model should behave' },
      model: { type: 'string', maxLength: 200, default: DEFAULT_MODEL, description: 'Optional. Another model name listed by gpu_status' },
      think: { type: 'boolean', default: false, description: 'Let the model reason first. Slower, better for hard problems' },
      max_tokens: { type: 'integer', minimum: 1, maximum: 8000, default: 2000, description: 'Longest answer allowed' },
    }, ['prompt']),
    run(a) { const q = { model: DEFAULT_MODEL, think: false, max_tokens: 2000, ...a }; return report(begin('question', answer, q, q.model)); } },
  make_image: {
    title: 'Make a picture', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: "Make one picture from a description on the user's own GPU PC, with ComfyUI and the Z-Image Turbo model. The full picture is saved on the Mac and a preview is returned. The PC must be on. The first picture takes two or three minutes while the model loads; you then get a job_id to use with get_local_answer. It is refused while a game is running. Do not use it for sexual images, or to show real people in made-up situations.",
    inputSchema: obj({
      prompt: { type: 'string', minLength: 1, maxLength: 4000, description: 'What the picture should show: subject, setting, style and light, in plain sentences. English or Chinese. Put text that should appear in the picture in quotes' },
      shape: { type: 'string', enum: Object.keys(SHAPES), default: 'square', description: 'square is 1024x1024, landscape 1344x768, portrait 768x1344' },
      seed: { type: 'integer', minimum: 0, maximum: 4294967295, description: 'Optional. The same seed and description give the same picture again' },
    }, ['prompt']),
    run(a) { const q = { shape: 'square', seed: crypto.randomBytes(4).readUInt32BE(0), ...a }; return report(begin('picture', draw, q, `${SHAPES[q.shape].join('x')}, seed ${q.seed}`)); } },
  edit_image: {
    title: 'Edit a picture', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: `Change one picture as described, on the user's own GPU PC, with ComfyUI and the Qwen Image Edit 2509 model: for example the background, the light, the style, an object or the lettering. The picture is one that make_image or edit_image saved, or a file of the user's in "${Jobs.dir('pictures', 'in')}", where only the user can put files; long_jobs lists those. The original stays as it is. The result is a new picture of about one megapixel in the same proportions, saved on the Mac, and a preview of it comes into this chat. The PC must be on. The first edit takes several minutes while the model loads; you then get a job_id to use with get_local_answer. It is refused while a game is running. Do not use it for nude or sexual pictures, to change the body or clothes of anyone who may be under 18, or to show real people in made-up or degrading situations.`,
    inputSchema: obj({
      picture: { type: 'string', minLength: 1, maxLength: 1000, description: 'The exact file name' },
      change: { type: 'string', minLength: 1, maxLength: 4000, description: 'What to change, as a plain instruction, and what must stay the same. English or Chinese. Put lettering that should appear in quotes' },
      seed: { type: 'integer', minimum: 0, maximum: 4294967295, description: 'Optional. Another seed gives another try; the same one repeats a result' },
      preview: { type: 'boolean', default: true, description: 'false if the user does not want the picture sent to this chat' },
    }, ['picture', 'change']),
    run(a) { const q = { prompt: a.change, file: findPicture(a.picture), preview: a.preview, seed: a.seed ?? crypto.randomBytes(4).readUInt32BE(0) }; return report(begin('picture', draw, q, `seed ${q.seed}`)); } },
  get_local_answer: {
    title: 'Get a local answer or picture', annotations: { readOnlyHint: true, openWorldHint: false }, inputSchema: obj({ job_id: JOB_ID }, ['job_id']),
    description: 'Get the result of an earlier ask_local_model, make_image or edit_image request. Waits up to 45 seconds; call it again if the result is not ready.',
    run(a) { const j = jobs.get(a.job_id); if (!j) throw new Told('There is no request with that job_id. Results are kept for an hour and are lost when the app restarts.'); return report(j); } },
  unload_local_model: {
    title: 'Free the GPU memory', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: obj({}),
    description: 'Unload every local language and picture model on the PC, which frees its GPU memory, for example before the user plays a game. Otherwise they unload after about 10 minutes without requests.',
    async run() {
      if ([...jobs.values()].some(j => !j.finished)) throw new Told('A request is still in progress. Wait for it to finish first.');
      if (Jobs.active()) throw new Told('A long job is using the graphics card. stop_long_job stops it and frees the memory.');
      const done = [], h = await findOllama();
      for (const { name } of h ? (await getJson(h, '/api/ps')).models || [] : []) {
        const r = await request(h, 'POST', '/api/generate', { model: name, keep_alive: 0, stream: false }, { timeoutMs: 30000 });
        if (r.status !== 200) throw new Told(`Could not unload ${name}.`);
        done.push(name);
      }
      imagesMayBeLoaded = true;
      if (await freeComfyUI()) done.push('the picture model');
      if (imagesMayBeLoaded) return say(`${done.length ? `Unloaded: ${done.join(', ')}. ` : ''}The picture model could not be checked; the PC may be off.`, true);
      return say(done.length ? `Unloaded: ${done.join(', ')}` : 'No model is loaded.');
    } },
};

Object.assign(TOOLS, Jobs.tools({ say, Told, obj, check, DEFAULT_MODEL, busyHere: () => [...jobs.values()].some(j => !j.finished), findPicture, firstFrame }));

function badInput(schema, a) {
  if (a === null || typeof a !== 'object' || Array.isArray(a)) return 'The input must be an object.';
  for (const k of schema.required) if (a[k] === undefined) return `"${k}" is required.`;
  for (const [k, v] of Object.entries(a)) {
    const s = Object.prototype.hasOwnProperty.call(schema.properties, k) && schema.properties[k];
    if (!s) return `"${k}" is not a known input.`;
    if (s.type === 'array') {
      if (!Array.isArray(v) || v.length < s.minItems || v.length > s.maxItems || v.some(x => typeof x !== 'string' || !x || x.length > s.items.maxLength)) return `"${k}" must be a list of ${s.minItems} to ${s.maxItems} names.`;
      continue;
    }
    if (s.type === 'integer' ? !Number.isInteger(v) : typeof v !== s.type) return `"${k}" must be a ${s.type}.`;
    if (s.type === 'string' && ((s.minLength && v.trim().length < s.minLength) || (s.maxLength && v.length > s.maxLength))) return `"${k}" must have ${s.minLength || 0} to ${s.maxLength} characters.`;
    if (s.enum && !s.enum.includes(v)) return `"${k}" must be one of: ${s.enum.join(', ')}.`;
    if (s.pattern && !new RegExp(s.pattern).test(v)) return `"${k}" is not in the right form.`;
    if (s.type === 'integer' && (v < s.minimum || v > s.maximum)) return `"${k}" must be from ${s.minimum} to ${s.maximum}.`;
  }
  return null;
}

// ---- MCP over standard input and output -----------------------------------
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');

async function handle(m) {
  const p = m.params || {};
  switch (m.method) {
    case 'initialize':
      return { protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[1], capabilities: { tools: {} }, serverInfo: { name: ABOUT.name, title: ABOUT.display_name, version: ABOUT.version },
        instructions: "Home Rig: tools for the user's own Windows PC with a strong graphics card, which they may call the GPU PC, gaming PC or rig. It is also their gaming PC and is usually off, so wake it only when a task needs it. These tools cannot run other commands, copy files or shut it down; for those, suggest Claude Code on the user's Mac." };
    case 'ping': return {};
    case 'tools/list': return { tools: Object.entries(TOOLS).map(([name, { run: _, ...t }]) => ({ name, ...t })) };
    case 'tools/call': {
      const t = Object.prototype.hasOwnProperty.call(TOOLS, p.name) && TOOLS[p.name];
      if (!t) throw Object.assign(new Error(`Unknown tool: ${p.name}`), { rpc: -32602 });
      const a = p.arguments === undefined ? {} : p.arguments, bad = badInput(t.inputSchema, a);
      if (bad) return say(bad, true);
      try { return await t.run(a); } catch (e) { return say(e instanceof Told ? e.message : `Something went wrong: ${e.message}`, true); }
    }
    default: throw Object.assign(new Error(`Unknown method: ${m.method}`), { rpc: -32601 });
  }
}

module.exports = { GPU, ENV, Told, sleep, check, findOllama, startOllama, getJson, request, freeComfyUI, findPicture, firstFrame };   // for worker.js

if (!global.gpuPcWorker) {   // the app loads this file from its own host script, so require.main cannot be used here
process.stdout.on('error', () => process.exit(0));
readline.createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'That was not valid JSON.' } }); }
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') { if (m && m.id !== undefined && !('result' in m) && !('error' in m)) send({ id: m.id, error: { code: -32600, message: 'Invalid request.' } }); return; }
  if (m.id === undefined) return;   // notifications need no answer
  handle(m).then(result => send({ id: m.id, result }), e => send({ id: m.id, error: { code: e.rpc || -32603, message: e.message } }));
}).on('close', () => process.exit(0));
}
