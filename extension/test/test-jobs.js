// Offline tests for the long jobs: node test/test-jobs.js [part of a scene's name]   (needs ffmpeg; does not touch the PC)
// Everything happens in a new temporary folder. "Hostile" text only ever tries to create a marker file there.
const { spawn, execFileSync } = require('child_process'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path'), assert = require('assert');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-jobs-test-')), wait = ms => new Promise(r => setTimeout(r, ms));
let port = 32000 + (process.pid % 400) * 25, pass = 0; const bad = [];
fs.writeFileSync(T + '/config', 'GPU_HOSTS="127.0.0.1"\nGPU_COMFYUI=\'D:\\My ComfyUI\'\nGPU_VIDEO_COMFYUI=\'D:\\ComfyUI video\'\nGPU_WORK=\'E:\\Work\'\n');
execFileSync('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', T + '/tone.m4a']);
execFileSync('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x176:r=24:d=5.1667', '-f', 'lavfi', '-i', 'sine=d=5', '-pix_fmt', 'yuv420p', T + '/clip.mp4']);
fs.writeFileSync(T + '/host.mjs', 'await import(process.argv[2]);\n');   // the app loads the extension like this, not as the main script
const M = 'hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL';

const Story = require('../server/story.js'), { isWorker } = require('../server/jobs.js');
const Summary = require('../server/summary.js'), Video = require('../server/video.js'), png = require('./png.js');
{ // the text for the video model
  assert.deepEqual([3, 5, 10].map(Video.frames), [73, 124, 243]); assert.deepEqual([[16, 9], [9, 16], [5, 4], [1, 1]].map(s => Video.shapeOf(...s)), ['landscape', 'portrait', 'square', 'square']);
  const p = Video.prompt({ scene: '[Shot 1] A fox\n runs. [Shot 2] At 00:03.500, the camera cuts to snow.', music: 'Piano.' }); assert(p.startsWith('integrated_multimodal_description: [Shot 1] A fox runs. [Shot 2] At'), p); assert.match(p, /\n\noverall_soundscape: The natural.*\n\nnon_diegetic_music: Piano\.$/);
  assert.match(Video.prompt({ scene: 'A fox runs.', picture: 'x', sound: 'Wind.' }), /^For the target video, at 0\.00 .*fully referenced\.\n\nintegrated_multimodal_description: \[Shot 1\] Continuing the scene shown in <Picture 1>\. A fox runs\.\n\noverall_soundscape: Wind\.\n\nnon_diegetic_music: N\/A$/);
  assert.equal(Video.lateCut('[Shot 1] a [Shot 2] At 00:03.500, b [Shot 3] At 00:06.000, c', 5), '00:06.000'); assert.equal(Video.lateCut('[Shot 2] At 00:03.500, b', 5), null);
}
{ // what the model may make of the table of people: bold type, dashes, bars at the ends, a heading, a proof that is not there
  const t = '𠮷甲说。' + '他走了很久，'.repeat(200) + '后来，她嫁给了一个大夫。' + '雪一直下，'.repeat(200), p = Summary.people('第一张\n1. 去年：她走了\n姓名｜身份｜去向｜原文\n---|---|---|---\n- **小雪**｜主角｜成婚｜「后来她嫁给了一个大夫。」\n| 小明 | 友 | 死了 | 「他死在了雪地里」 |', t);
  assert.match(p.rest, /1\. 去年：她走了/); assert.deepEqual(p.rows[1], { name: '小明', role: '友', fate: '未交代', passage: null }); assert(p.rows.length === 2 && p.rows[0].name === '小雪' && p.rows[0].passage.includes('后来，她嫁给了一个大夫。') && p.rows[0].passage.length === 1000);
  assert.deepEqual(Summary.settled(p.rows[0], '写的是她。\n**关系：** 主角\n**去向：**嫁给大夫'), { name: '小雪', role: '主角', fate: '嫁给大夫' }); assert.equal(Summary.settled(p.rows[0], '不知道').fate, '未交代'); assert.equal(Summary.sections(t).join(''), t);
}
{ // a write-up that skips a quarter of the section, or not
  const part = k => Array.from({ length: 900 }, (_, i) => String.fromCharCode(0x4e00 + k * 1000 + i)).join(''), all = [0, 1, 2, 3].map(part).join(''); assert.equal(Summary.partial(all, all), false); assert.equal(Summary.partial(all, part(0) + part(1) + part(3)), true); assert.equal(Summary.partial(all, 'Written in English'), false);
  assert.equal(Summary.corrected('第一句不对。\n**简介：**\n' + '新'.repeat(50), '旧'), '新'.repeat(50)); for (const bad of ['都对。', '简介：无', '<10>']) assert.equal(Summary.corrected(bad, '旧'), '旧');
  assert.equal(Summary.tidy('Tang Wan (Tang Wan) met Gu Yu (古羽) in the inn (an old one).'), 'Tang Wan met Gu Yu (古羽) in the inn (an old one).');
}
const WRONG = '甲因为爱慕丙而杀死了乙，然后逃走，故事就这样结束了。'.repeat(3), RIGHT = '甲被乙拒绝以后恼羞成怒，杀死了乙，最后被警察抓住。'.repeat(3);
function fakeOllama(n, slow, reqs, model) {
  let loaded = [];
  return http.createServer((q, s) => {
    let b = ''; q.setEncoding('utf8').on('data', c => b += c).on('end', async () => {
      const j = x => s.end(JSON.stringify(x));
      if (q.url === '/api/version') return j({});
      if (q.url === '/api/tags') return j({ models: [{ name: M }] });
      if (q.url === '/api/ps') return j({ models: loaded.map(name => ({ name, context_length: model.room })) });
      const r = JSON.parse(b); reqs.push(r);
      if (q.url === '/api/generate') { loaded = r.keep_alive === 0 ? [] : [r.model]; return j({ done: true }); }
      if (slow) await wait(slow);
      const t = r.messages[1].content;
      if (t.includes('CRASH')) { s.statusCode = 500; return j({ error: 'runner crashed' }); }
      const last = r.messages.at(-1).content, part = (/<<<\n([\s\S]*)\n>>>/.exec(last) || [])[1], said = model.ends && /写三部分/.test(last) ? `**概要**\n概要。\n\n**人物**\n甲，主角\n\n**结局**\n${WRONG}` : /作品结局/.test(r.messages[0].content) ? `有一句错。\n没有漏掉\n\n**改正后：**\n${RIGHT}` : /列出作品里的人物/.test(last) ? '叙述者｜林｜「心里想着很多年以前的旧事。」\n叙述者｜林｜「没有这样一句话」\n**凶手**｜杀人的人｜叙述者的朋友\n凶手｜又写了一遍\n林婉婉｜林｜凶手的朋友' : /“我”叫什么名字/.test(last) ? '别人这样叫。\n名字：旧事' : /小说译者/.test(r.messages[0].content) ? `EN${t.length}` : model.skips && /^任务：把下面/.test(last) ? (part.length > 2500 ? part.slice(0, part.length / 5) : part) : /时间线和人物/.test(last) ? '第一年：真相大白\n甲｜主角｜和乙成婚｜「凶手，就是他自己」\n| 乙 | 甲的朋友 | 和甲成婚 | 「他们后来成了婚，生了孩子」 |' : /^人物：甲$/m.test(last) ? '片段里没有写成婚。\n关系：主角\n去向：就是凶手' : /写三部分/.test(last) ? `<${t.length}>\n甲，主角，未交代\n乙，朋友，最后未交代。\n丙，未交代，去了北方` : `<${t.length}>`;
      s.write(JSON.stringify({ message: { content: said } }) + '\n'); s.end(JSON.stringify({ done: true, done_reason: model.endless || (/^你核对/.test(r.messages[0].content) && model.circles-- > 0) ? 'length' : 'stop', prompt_eval_count: model.loses ? 90 : model.full ? model.room - 1500 : Math.round(r.messages.map(m => m.content).join('').length * 0.7) }) + '\n');
    });
  }).listen(n, '127.0.0.1');
}

// Scenes run side by side, but only as many as the machine can keep up with: they watch for things that last a moment.
let places = Number(process.env.SCENES) || Math.min(12, 2 * os.availableParallelism()); const queue = [];
const scene = async (name, ...rest) => {
  if (process.argv[2] && !name.includes(process.argv[2])) return;
  if (places > 0) places--; else await new Promise(ok => queue.push(ok));
  try { await play(name, ...rest); } finally { const next = queue.shift(); if (next) next(); else places++; }
};
async function play(name, slow, fn, second = '10') {
  const n = port++, d = `${T}/${n}`, reqs = [];
  const env = { ...process.env, PC: `${d}/pc`, CLIP: T + '/clip.mp4', GPU_IMAGE_DIR: `${d}/made`, CALLS: `${d}/calls`, SLOW: slow ? String(slow) : '', GPU_COMMAND: `${d}/gpu`, GPU_CONFIG: T + '/config', GPU_OLLAMA_PORT: String(n), GPU_JOBS_DIR: `${d}/jobs`, GPU_JOBS_STATE: `${d}/state`, GPU_JOBS_SECOND: second, GPU_LIBRARY_LIST: `${d}/library.json`, GPU_LIBRARY_TEXTS: `${d}/library`, GPU_SEARCH_DIR: `${d}/search`, GPU_SEARCH_PROGRAM: `${d}/model` };
  for (const s of ['jobs/Recordings', 'jobs/Stories', 'jobs/Texts']) fs.mkdirSync(`${d}/${s}`, { recursive: true });
  fs.writeFileSync(env.PC, 'on'); fs.writeFileSync(env.CALLS, '');
  fs.writeFileSync(env.GPU_COMMAND, `#!/bin/bash\nexec "${process.execPath}" "${__dirname}/fake-pc.js" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(`${d}/model`, `#!/bin/bash\necho start >> "${d}/starts"\nexec "${process.execPath}" "${__dirname}/fake-search.js" "$@"\n`, { mode: 0o755 });
  const model = { room: 4096 }, o = fakeOllama(n, slow, reqs, model);
  const s = spawn(process.execPath, [T + '/host.mjs', path.resolve(__dirname, '../server/index.js')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '', id = 0; const open = new Map();
  s.stdout.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); open.get(m.id)(m); } });
  const call = async (tool, args = {}) => {
    const r = (await new Promise(ok => { open.set(++id, ok); s.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: args } }) + '\n'); })).result;
    return { t: r.content.at(-1).text, e: !!r.isError, image: (r.content.find(c => c.type === 'image') || {}).data };
  };
  const state = i => JSON.parse(fs.readFileSync(`${d}/state/${i}.json`));
  const x = {
    call, reqs, d, state, model,
    pc: v => fs.writeFileSync(env.PC, v),
    rec: f => fs.copyFileSync(T + '/tone.m4a', `${d}/jobs/Recordings/${f}`),
    story: (f, t) => fs.writeFileSync(`${d}/jobs/Stories/${f}`, t),
    tools: async () => (await new Promise(ok => { open.set(++id, ok); s.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params: {} }) + '\n'); })).result.tools,
    library: list => {
      fs.mkdirSync(`${d}/library/a`, { recursive: true }); fs.mkdirSync(`${d}/search`, { recursive: true }); fs.writeFileSync(`${d}/search/model.gguf`, 'x');
      fs.writeFileSync(`${d}/library.json`, JSON.stringify({ articles: list.map(([title, text, more]) => { if (text !== null) fs.writeFileSync(`${d}/library/a/${title}.md`, `---\ntitle: "${title}"\n---\n\n${text}`); return { p: `a/${title}.md`, title, genre: '现代言情', tags: [], chars: (text || '').length, duplicate_of: null, popularity: null, series: null, order: null, ...more }; }) }));
    },
    text: (f, t) => fs.writeFileSync(`${d}/jobs/Texts/${f}`, t),
    out: f => fs.readFileSync(`${d}/jobs/${f}`, 'utf8'), has: f => fs.existsSync(`${d}/jobs/${f}`),
    calls: () => fs.readFileSync(env.CALLS, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)),
    id: r => { const m = /Job id ([0-9a-f]{8})/.exec(r.t); assert(m, r.t); return m[1]; },
    until: async (i, f, ms = 15000) => { for (const e = Date.now() + ms; Date.now() < e; await wait(50)) if (f(state(i))) return state(i); throw new Error('timed out: ' + JSON.stringify(state(i)).slice(0, 400)); },
  };
  try { await fn(x); pass++; } catch (e) { bad.push(`${name}: ${e.message.split('\n').slice(0, 5).join(' ')}`); } finally {
    for (const f of fs.existsSync(`${d}/state`) ? fs.readdirSync(`${d}/state`).filter(f => /^[0-9a-f]{8}\.json$/.test(f)) : []) { const j = state(f.slice(0, 8)); if (j.state === 'running' && j.pid && isWorker(j.pid, j.id)) process.kill(j.pid); }      // a failed scene must not leave its job running
    s.kill(); o.close(); o.closeAllConnections();
  }
}
const seconds = f => Number(execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]));
const ended = j => j.state !== 'running';
const yes = (r, re) => { assert.match(r.t, re); assert(!r.e, r.t); }, no = (r, re) => { assert.match(r.t, re); assert(r.e, r.t); };

Promise.all([
  scene('transcripts', 0, async x => {
    no(await x.call('make_transcripts'), /nothing to do[\s\S]*Recordings/);
    const odd = '-i odd; $(touch marker).m4a';
    x.rec('会议 1.m4a'); x.rec(odd); x.rec('notes.exe');
    fs.writeFileSync(x.d + '/jobs/Recordings/broken.mp3', 'not sound');
    fs.writeFileSync(x.d + '/jobs/Recordings/list.mp4', `ffconcat version 1.0\nfile '${T}/tone.m4a'\n`);   // a playlist pointing elsewhere
    fs.symlinkSync(T + '/config', x.d + '/jobs/Recordings/link.mp3');
    yes(await x.call('long_jobs'), /Recordings \(4\)/);
    no(await x.call('make_transcripts', { files: ['../../config'] }), /Not in/); no(await x.call('make_transcripts', { files: ['link.mp3'] }), /Not in/);
    no(await x.call('make_transcripts', { files: 'a' }), /list of/); no(await x.call('make_transcripts', { language: 'klingon' }), /one of/);
    const r = await x.call('make_transcripts', { language: 'zh' }); yes(r, /4 recordings/);
    const j = await x.until(x.id(r), ended); assert.equal(j.state, 'finished');
    assert.deepEqual(Object.fromEntries(j.items.map(i => [i.name, i.state])), { [odd]: 'done', 'broken.mp3': 'failed', 'list.mp4': 'failed', '会议 1.m4a': 'done' });
    assert.equal(x.out('Transcripts/会议 1.m4a.txt'), '[00:00:00] 天色微亮，晨雾未散。\n[01:01:01] 告辞。\n');
    assert.match(x.out('Transcripts/会议 1.m4a.srt'), /2\n01:01:01,250 --> 01:02:05,000\n告辞。/);
    const c = x.calls(); assert(c.filter(k => k.got).every(k => Math.abs(k.got - 32000) < 4000 && k.language === 'zh'));
    assert(c.filter(k => k.script).every(k => !k.script.includes('odd') && k.script.includes('NET=no') && k.script.length < 5000)); assert.equal(c.filter(k => k.other).length, 0);
    const at = f => j.items.findIndex(i => i.name === f) + 1;
    yes(await x.call('read_job_result', { job_id: j.id, number: at('会议 1.m4a') }), /page 1 of 1[\s\S]*告辞/);
    no(await x.call('read_job_result', { job_id: j.id, number: at('会议 1.m4a'), page: 2 }), /only 1/); no(await x.call('read_job_result', { job_id: j.id, number: at('broken.mp3') }), /no result/);
    yes(await x.call('long_jobs', { job_id: j.id }), /broken\.mp3: failed/); no(await x.call('make_transcripts', { files: ['会议 1.m4a'] }), /already have/);
    assert(!fs.existsSync(x.d + '/state/lock'));
  }),
  scene('full card', 0, async x => {
    x.rec('a.m4a'); x.pc('full'); const j = await x.until(x.id(await x.call('make_transcripts')), ended).catch(e => { throw e; });
    assert.equal(j.items[0].state, 'done'); assert.equal(x.calls().filter(k => k.listen).length, 2); assert(x.calls().some(k => k.free));
  }),
  scene('game before and during', 3000, async x => {
    x.rec('a.m4a'); x.pc('game'); no(await x.call('make_transcripts'), /Games come first/);
    x.pc('on'); const i = x.id(await x.call('make_transcripts')); await x.until(i, j => /%|loading/.test(j.items[0].note || ''));
    x.pc('game'); await x.until(i, j => /paused because a game/.test(j.note)); assert(x.calls().some(k => k.closed), 'the PC was told to stop');
    await wait(1500); assert.match(x.state(i).note, /paused/); assert.equal(x.calls().filter(k => k.listen).length, 1);
    x.pc('on'); const j = await x.until(i, ended, 20000); assert.equal(j.state, 'finished'); assert.equal(j.items[0].state, 'done');
  }),
  scene('stop, one at a time, other tools wait', 60000, async x => {
    x.rec('a.m4a'); x.rec('b.m4a'); x.text('t.txt', 'hi'); const i = x.id(await x.call('make_transcripts')); await x.until(i, j => j.items[0].state === 'working');
    no(await x.call('start_text_batch', { name: 'x', instruction: 'summarise' }), /only one runs/); no(await x.call('ask_local_model', { prompt: 'hi' }), /long job is using/);
    no(await x.call('make_image', { prompt: 'cat' }), /long job is using/); no(await x.call('unload_local_model'), /long job/);
    yes(await x.call('stop_long_job', { job_id: i }), /stopped[\s\S]*Stopped as asked/); assert.deepEqual(x.state(i).items.map(k => k.state), ['waiting', 'waiting']);
    assert(!fs.existsSync(x.d + '/state/lock')); assert(!x.has('Transcripts/a.m4a.txt'));
  }),
  scene('picture in progress', 0, async x => { x.text('a.txt', 'hello'); x.pc('picture'); no(await x.call('start_text_batch', { name: 'p', instruction: 'summarise' }), /picture is being made/); assert.equal(x.reqs.length, 0); }),
  scene('Mac restarted during a job', 0, async x => {      // the old process number now belongs to something else, here this test itself
    x.text('a.txt', 'hello'); fs.mkdirSync(x.d + '/state', { recursive: true }); fs.writeFileSync(x.d + '/state/lock', `${process.pid} 0000abcd`);
    fs.writeFileSync(x.d + '/state/0000abcd.json', JSON.stringify({ id: '0000abcd', kind: 'batch', state: 'running', note: 'working', began: Date.now() - 9e6, pid: process.pid, items: [{ name: 'a.txt', state: 'working' }], out: x.d }));
    yes(await x.call('long_jobs'), /stopped unexpectedly/); const j = await x.until(x.id(await x.call('start_text_batch', { name: 'again', instruction: 'summarise' })), ended); assert.equal(j.state, 'finished');
  }),
  scene('PC goes off', 60000, async x => {
    x.rec('a.m4a'); const i = x.id(await x.call('make_transcripts')); await x.until(i, j => j.items[0].state === 'working'); x.pc('off');
    const j = await x.until(i, ended); assert.equal(j.state, 'stopped'); assert.match(j.note, /turned off/);
  }),
  scene('worker dies', 60000, async x => {
    x.rec('a.m4a'); const i = x.id(await x.call('make_transcripts')); await x.until(i, j => j.pid && j.items[0].state === 'working');
    process.kill(x.state(i).pid, 'SIGKILL');   // the worker this test started
    let r; for (let n = 0; n < 50 && !/stopped unexpectedly/.test(r?.t); n++) { await wait(100); r = await x.call('long_jobs'); } yes(r, /stopped unexpectedly/);
    const k = x.id(await x.call('make_transcripts')); await x.until(k, j => j.items[0].state === 'working'); yes(await x.call('stop_long_job', { job_id: k }), /Stopped/);
  }),
  scene('audiobook', 0, async x => {
    const odd = "15. 入戏'; $(touch marker).md", raw = '---\ntitle: "x"\n---\n\n某某专栏：别的书名\n\n查看详情\n\n入戏\n\n1\n\n天色微亮，晨雾未散，他站在老屋的院门外。\n\n「嗯。」\n\n「好。」\n\n他走了，再也没有回头看过一眼。\n\n……\n\nSKIP这一段会被漏读一句话。\n\n' + '他说了一句很长的话。'.repeat(40);
    x.story(odd, raw); x.story('english.txt', 'Once upon a time there was a king.'); x.story('empty.md', '---\ntitle: x\n---\n……\n'); x.story('huge.txt', '很长的故事。'.repeat(20000)); x.story('notes.docx', 'x');
    fs.symlinkSync(T + '/config', x.d + '/jobs/Stories/link.txt');
    yes(await x.call('long_jobs'), /Stories \(4\)/);
    for (const f of ['../../config', 'link.txt', 'notes.docx']) no(await x.call('make_audiobook', { stories: [f] }), /not in ".*Stories"|story list could not be read/);
    no(await x.call('make_audiobook', { file: 'english.txt' }), /./); no(await x.call('make_audiobook', { stories: ['english.txt'] }), /not mainly Chinese/); no(await x.call('make_audiobook', { stories: ['empty.md'] }), /no text/); no(await x.call('make_audiobook', { stories: ['huge.txt'] }), /limit is 100000/);
    assert.equal(x.calls().length, 0, 'nothing reached the PC');
    const j = await x.until(x.id(await x.call('make_audiobook', { stories: [odd] })), ended); assert.equal(j.items[0].state, 'done', j.items[0].note);
    const c = x.calls().find(k => k.story), said = c.story.map(p => p[1]); assert.equal(c.voice, 'Serena');
    assert.deepEqual(said.slice(0, 5), ['入戏', '1', '天色微亮，晨雾未散，他站在老屋的院门外。', '「嗯。」「好。」他走了，再也没有回头看过一眼。', 'SKIP这一段会被漏读一句话。']); assert.equal(said.slice(5).join(''), '他说了一句很长的话。'.repeat(40)); assert(said.every(t => t.length <= 165));
    assert(x.calls().filter(k => k.script).every(k => !/入戏|marker/.test(k.script) && k.script.includes('NET=no') && k.script.length < 5000));
    const f = `${x.d}/jobs/Audiobooks/15. 入戏'; $(touch marker).m4a`, want = said.length * 0.1 + 0.55 * (said.length - 3) + 1.2 * 3; assert(Math.abs(seconds(f) - want) < 0.15, `${seconds(f)} s, expected ${want}`);
    assert.match(j.items[0].note, /1 passage may have wrong or missing words, at 00:00:0\d/); assert.equal(x.out('Stories/' + odd), raw);
    assert(!fs.readdirSync(x.d + '/state').some(n => n.startsWith('book-'))); assert(!fs.readdirSync(x.d + '/jobs/Audiobooks').some(n => n.startsWith('.')));
    no(await x.call('make_audiobook', { stories: [odd] }), /already an audiobook/); no(await x.call('read_job_result', { job_id: j.id, number: 1 }), /sound file/);
  }),
  scene('audiobook stopped, then a game, then finished', 700, async x => {
    x.story('a.txt', Array.from({ length: 9 }, (_, k) => `这是故事的第${'一二三四五六七八九'[k]}段，说的是很久以前的事情。`).join('\n')); const n = i => /^\d+%$/.test(i.items[0].note || '');
    const i = x.id(await x.call('make_audiobook', { stories: ['a.txt'] })); await x.until(i, n); no(await x.call('ask_local_model', { prompt: 'hi' }), /long job is using/);
    yes(await x.call('stop_long_job', { job_id: i }), /Stopped as asked/); assert(!x.has('Audiobooks/a.m4a'));
    const k = x.id(await x.call('make_audiobook', { stories: ['a.txt'] })); await x.until(k, n); x.pc('game'); await x.until(k, j => /paused/.test(j.note)); x.pc('on');
    const j = await x.until(k, ended, 25000); assert.equal(j.items[0].state, 'done', j.items[0].note); assert.match(j.items[0].note, /every passage checked/);
    const asked = x.calls().filter(c => c.story).map(c => c.story.length); assert.equal(asked.length, 3); assert.equal(asked[0], 9); assert(asked[1] < 9 && asked[2] < asked[1], `asked for ${asked}`);
    assert(Math.abs(seconds(x.d + '/jobs/Audiobooks/a.m4a') - 9 * 0.65) < 0.15);
  }),
  scene('audiobook: full card, then a fault', 0, async x => {
    x.story('a.txt', '这是一个很短的故事，只有一段话。'); x.pc('full'); let j = await x.until(x.id(await x.call('make_audiobook', { stories: ['a.txt'] })), ended); assert.equal(j.items[0].state, 'done'); assert.equal(x.calls().filter(k => k.reads).length, 2);
    x.story('b.txt', 'CRASH这个故事会让电脑出错。'); j = await x.until(x.id(await x.call('make_audiobook', { stories: ['b.txt'] })), ended); assert.equal(j.items[0].state, 'failed'); assert.match(j.items[0].note, /listening software stopped/); assert(!x.has('Audiobooks/b.m4a'));
  }),
  scene('audiobook: unusual files', 0, async x => {
    const body = '夜里下了一场大雨，山路变得很滑，他提着灯慢慢往上走。', le = Buffer.from('\ufeff' + body, 'utf16le'), told = () => x.calls().filter(c => c.story).at(-1).story.map(p => p[1]).join('|');
    x.story('divider.txt', `---\n第一章 雨夜\n${body}\n---\n第二章 天亮\n太阳出来了，山上很安静，只有鸟在叫。`); x.story('utf16.txt', le); x.story('utf16be.txt', Buffer.from(le).swap16()); x.story('noise.txt', require('crypto').randomBytes(5000)); x.story('nomark.txt', le.subarray(2));
    for (const f of ['noise.txt', 'nomark.txt']) no(await x.call('make_audiobook', { stories: [f] }), /not plain text/); assert.equal(x.calls().length, 0);
    for (const [f, want] of [['divider.txt', `第一章 雨夜|${body}|第二章 天亮|太阳出来了，山上很安静，只有鸟在叫。`], ['utf16.txt', body], ['utf16be.txt', body]]) { const j = await x.until(x.id(await x.call('make_audiobook', { stories: [f] })), ended); assert.equal(j.items[0].state, 'done', j.items[0].note); assert.equal(told(), want); }
  }),
  scene('audiobook: sound that cannot be kept stops the PC', 60000, async x => {
    x.story('a.txt', '这是第一段很长很长的故事。\n这是ODDSOUND很长很长的故事。'); const j = await x.until(x.id(await x.call('make_audiobook', { stories: ['a.txt'] })), ended); assert.equal(j.items[0].state, 'failed'); assert.match(j.items[0].note, /does not fit/); assert(x.calls().some(k => k.closed), 'the PC was told to stop');
  }),
  scene('audiobook running: everything else waits', 60000, async x => {
    x.story('a.txt', '这是第一段很长很长的故事。\n这是第二段很长很长的故事。'); x.story('b.txt', '这是另一个很长很长的故事。'); x.rec('a.m4a'); x.text('t.txt', 'hi');
    const i = x.id(await x.call('make_audiobook', { stories: ['a.txt'] })); await x.until(i, j => /%|loading/.test(j.items[0].note || ''));
    no(await x.call('make_image', { prompt: 'cat' }), /long job is using/); no(await x.call('ask_local_model', { prompt: 'hi' }), /long job is using/); no(await x.call('unload_local_model'), /long job/);
    no(await x.call('make_transcripts'), /only one runs/); no(await x.call('start_text_batch', { name: 'x', instruction: 'summarise' }), /only one runs/);
    assert.equal(x.reqs.length, 0); yes(await x.call('stop_long_job', { job_id: i }), /Stopped/);
  }),
  scene('transcripts running: no audiobook', 60000, async x => { x.story('a.txt', '这是一个很长很长的故事。'); x.rec('a.m4a'); const i = x.id(await x.call('make_transcripts')); await x.until(i, j => j.items[0].state === 'working'); no(await x.call('make_audiobook', { stories: ['a.txt'] }), /only one runs/); yes(await x.call('stop_long_job', { job_id: i }), /Stopped/); }),
  scene('batch running: no audiobook', 3000, async x => { x.story('a.txt', '这是一个很长很长的故事。'); x.text('t.txt', 'hi'); const i = x.id(await x.call('start_text_batch', { name: 'b', instruction: 'summarise' })); await x.until(i, j => j.items[0].note === 'working'); no(await x.call('make_audiobook', { stories: ['a.txt'] }), /only one runs/); yes(await x.call('stop_long_job', { job_id: i }), /Stopped/); }),
  scene('question running: no audiobook', 3000, async x => { x.story('a.txt', '这是一个很长很长的故事。'); const q = x.call('ask_local_model', { prompt: 'hi', system: 's' }); for (let n = 0; n < 100 && !x.reqs.some(r => r.messages); n++) await wait(50); no(await x.call('make_audiobook', { stories: ['a.txt'] }), /question or picture is still/); await q; }),
  scene('picture or game: no audiobook', 0, async x => { x.story('a.txt', '这是一个很长很长的故事。'); x.pc('picture'); no(await x.call('make_audiobook', { stories: ['a.txt'] }), /picture is being made/); x.pc('game'); no(await x.call('make_audiobook', { stories: ['a.txt'] }), /Games come first/); assert(!x.calls().some(k => k.reads)); }),
  scene('summaries: spoiler-free and full', 0, async x => {
    x.model.room = 65536; const line = k => `第${k}句，他沿着河边慢慢地走，心里想着很多年以前的旧事。`, text = Array.from({ length: 700 }, (_, k) => line(k)).join('\n') + '\n最后，真相大白，凶手就是他自己。';
    x.library([['长夜', text], ['短', '太短了。'], ['巨', '很长的故事讲了很久。'.repeat(26000)]]); x.story('mine.txt', text.slice(0, 5000)); const asked = () => x.reqs.filter(r => r.messages);
    no(await x.call('summarize_stories', { stories: ['a/短.md', 'a/巨.md', 'a/无.md'], kind: 'full' }), /too short[\s\S]*has 26\d{4} characters; the limit for a full summary is 250000[\s\S]*not in the story library/); assert.equal(x.reqs.length, 0);
    const r = await x.call('summarize_stories', { stories: ['a/长夜.md'], kind: 'both' }); yes(r, /2 summaries[\s\S]*1\. 长夜, spoiler-free\n2\. 长夜, full summary/); let j = await x.until(x.id(r), ended); assert.deepEqual(j.items.map(i => [i.state, i.result]), [['done', '长夜 (spoiler-free).md'], ['done', '长夜 (full summary).md']], j.items.map(i => i.note).join());
    const [free, look2, ...full] = asked(), all = m => m.map(q => q.content).join('\n'); assert(!/真相大白/.test(all(free.messages) + all(look2.messages)), 'the ending stays out of the second look too'); assert(look2.messages.length === 2 && look2.messages[1].content.includes(free.messages[1].content), 'the second look sees the opening'); const saw = free.messages[1].content; assert(text.startsWith(saw) && saw.length > 1000 && saw.length <= 3000);
    const parts = Math.ceil(text.length / 3500); assert.equal(full.length, parts + 5); const who = full.splice(1, 1)[0].messages; assert(who.length === 2 && who[1].content.length < 1000, 'who “I” is gets a second look at one passage'); assert([0, parts + 1].every(k => full[k].messages[1].content === text), 'the names and the timeline are made with the whole story in view'); const each = full.slice(1, parts + 1), written = each.map(q => /<<<\n([\s\S]*)\n>>>/.exec(q.messages.at(-1).content)[1]); assert.equal(written.length, parts); assert.equal(written.join('').length, text.length); assert(written.join('') === text, 'every character is written up once'); each.forEach((q, k) => { const saw = q.messages[1].content; assert.match(saw, /\n叙述者“我”：旧事\n凶手｜旧事的朋友\n\n/); assert.equal((saw.match(/<\d+>/g) || []).length, k, 'and the notes so far'); assert(saw.length < 400, 'not the rest of the story'); }); assert(full.every(q => q.think === false && q.options.num_predict === (/^你核对/.test(q.messages[0].content) ? 1000 : 4000)));
    const look = full[parts + 2].messages; assert.equal(look.length, 2, 'the second look knows nothing of the first'); assert.match(look[1].content, /叙述者“我”：旧事[\s\S]*凶手就是他自己/); assert(look[1].content.length < 1200);
    const given = full.at(-1).messages[1].content; assert.match(given, /每行是一个不同的人：\n叙述者“我”：旧事\n凶手｜旧事的朋友\n/); assert.match(given, /第一年：真相大白[\s\S]*\n甲｜主角｜就是凶手\n乙｜甲的朋友｜未交代$/); assert(!/成婚/.test(given), 'what the story does not say is struck out'); assert.match(x.out('Summaries/长夜 (full summary).md'), /\n甲，主角\n乙，朋友。\n丙，去了北方\n/);
    yes({ t: x.out('Summaries/长夜 (spoiler-free).md') }, /^# 长夜\n\n\*Spoiler-free\. Written by the local model from the first \d+ of \d+ characters/); assert(!/too long/.test(x.out('Summaries/长夜 (full summary).md')), 'no such warning when the whole story fits'); const f = x.out('Summaries/长夜 (full summary).md'); assert.match(f, new RegExp(`gives everything away.*read all ${text.length} characters in ${parts} sections`)); assert.equal(f.split('## 详细情节')[1].match(/<\d+>/g).length, parts);
    assert(x.reqs.some(q => q.keep_alive === 0), 'the card is freed'); yes(await x.call('read_job_result', { job_id: j.id, number: 1 }), /Spoiler-free/); no(await x.call('summarize_stories', { stories: ['a/长夜.md'] }), /already a summary called 长夜 \(spoiler-free\)\.md/);
    const e = await x.call('summarize_stories', { language: 'English' }); yes(e, /a spoiler-free summary of mine in English, which/); j = await x.until(x.id(e), ended); yes(await x.call('long_jobs', { job_id: j.id }), /1\. mine, spoiler-free in English: done/); assert.deepEqual(j.items.map(i => i.result), ['mine (spoiler-free, English).md']); assert.match(asked().at(-1).messages[0].content, /翻译成英文/); assert.match(asked().at(-3).messages[0].content, /无剧透/); assert.match(asked().at(-2).messages[0].content, /核对作品简介/); assert.match(x.out('Summaries/mine (spoiler-free, English).md'), /\n\nEN\d+\n$/); assert(x.calls().filter(c => c.script).every(c => !/长夜|旧事/.test(c.script)));
  }),
  scene('summaries: cut off, endless, too little room, very long', 0, async x => {
    const text = '他沿着河边慢慢地走，心里想着旧事。\n'.repeat(900); x.story('a.txt', text); x.story('b.txt', text.repeat(6)); const go = async (f, kind) => (await x.until(x.id(await x.call('summarize_stories', { stories: [f], kind })), ended, 20000)).items[0];
    let i = await go('a.txt', 'full'); assert.equal(i.state, 'failed'); assert.match(i.note, /only 4096 tokens/); x.model.room = 65536; x.model.loses = true; for (const k of ['full', 'spoiler_free']) { i = await go('a.txt', k); assert.equal(i.state, 'failed'); assert.match(i.note, /not given the whole text/); }
    x.model.loses = false; x.model.full = true; i = await go('a.txt', 'full'); assert.equal(i.state, 'failed', 'no room left for the answer'); assert.match(i.note, /not given the whole text/); x.model.full = false; x.model.endless = true; i = await go('a.txt', 'full'); assert.match(i.note, /did not come to an end/); x.model.endless = false; assert(!fs.readdirSync(x.d + '/jobs/Summaries').length); x.reqs.length = 0;
    i = await go('b.txt', 'full'); assert.equal(i.state, 'done', i.note); assert.match(x.out('Summaries/b (full summary).md').split('\n')[2], /even the ending\. This story is too long[\s\S]*check the ending[^*]*\.\*$/, 'a warning at the top'); const q = x.reqs.filter(r => r.messages), body = Story.pieces(text.repeat(6), 1000).join('\n'); assert.equal(q.filter(r => /<<</.test(r.messages[3].content)).map(r => /<<<\n([\s\S]*)\n>>>/.exec(r.messages[3].content)[1]).join(''), body); assert(q.every(r => r.messages.map(m => m.content).join('').length < 70000), 'never more than fits: at most 0.83 tokens per character were measured'); assert(/<\d+>\n\n<\d+>/.test(q.at(-1).messages[1].content));
  }),
  scene('summaries: too long for a full one, not for a spoiler-free one', 0, async x => {
    x.model.room = 65536; x.library([['巨', '很长的故事讲了很久。\n'.repeat(26000)]]);
    const r = await x.call('summarize_stories', { stories: ['a/巨.md'], kind: 'both' }); yes(r, /spoiler-free summary of 巨[\s\S]*Left out:\n- a\/巨\.md: it has \d+ characters; the limit for a full summary is 250000/);
    const j = await x.until(x.id(r), ended); assert.deepEqual(j.items.map(i => [i.state, i.result]), [['done', '巨 (spoiler-free).md']], j.items.map(i => i.note).join());
    assert(x.reqs.filter(q => q.messages).every(q => q.messages.map(m => m.content).join('').length < 5000), 'only the opening is sent');
  }),
  scene('summaries: a check that goes round in circles', 0, async x => {
    x.model.room = 65536; x.story('a.txt', '他沿着河边慢慢地走，心里想着很多年以前的旧事。\n'.repeat(200) + '凶手，就是他自己。'); const go = async kind => (await x.until(x.id(await x.call('summarize_stories', { stories: ['a.txt'], kind })), ended)).items[0], asked = re => x.reqs.filter(r => r.messages && re.test(r.messages[0].content));
    x.model.circles = 99; let i = await go('spoiler_free'); assert.match(i.note, /did not come to an end/, 'an unchecked one is never kept'); assert.equal(asked(/无剧透/).length, 3); assert(asked(/^你核对/).every(r => r.options.num_predict === 1000));
    x.reqs.length = 0; x.model.circles = 2; i = await go('spoiler_free'); assert.equal(i.state, 'done', i.note); assert.equal(asked(/无剧透/).length, 2, 'written anew');
    x.model.circles = 99; i = await go('full'); assert.equal(i.state, 'done', i.note); const given = x.reqs.filter(r => r.messages && /写三部分/.test(r.messages.at(-1).content)).at(-1).messages[1].content; assert.match(given, /\n甲｜主角｜未交代\n乙｜甲的朋友｜未交代$/, 'what could not be checked is left out'); assert.match(given, /没有查到名字/);
  }),
  scene('summaries: the ending is checked against the last part of the story', 0, async x => {
    x.model.room = 65536; x.model.ends = true; const text = Array.from({ length: 700 }, (_, k) => `第${k}句，他沿着河边慢慢地走，心里想着很多年以前的旧事。`).join('\n'); for (const f of ['a', 'b', 'c']) x.story(`${f}.txt`, text);
    const go = async (f, language) => (await x.until(x.id(await x.call('summarize_stories', { stories: [`${f}.txt`], kind: 'full', language })), ended)).items[0], looks = () => x.reqs.filter(r => r.messages && /作品结局/.test(r.messages[0].content));
    let i = await go('a'); assert.equal(i.state, 'done', i.note); let t = x.out('Summaries/a (full summary).md'); assert(t.includes(`**结局**\n${RIGHT}\n\n## 详细情节`) && !t.includes(WRONG) && t.includes('**概要**\n概要。') && !/改正后|没有漏掉/.test(t), t.slice(0, 900));
    const [q] = looks(), end = /<<<\n([\s\S]*)\n>>>/.exec(q.messages[1].content)[1]; assert.equal(looks().length, 1); assert(text.endsWith(end) && end.length > 4000 && end.length <= 8000, 'the last part of the story'); assert(q.messages[1].content.includes(WRONG)); assert.match(q.messages[1].content, /^作品的详细情节：\n<\d+>\n\n<\d+>/); assert.equal(q.options.num_predict, 1500); assert.equal(q.options.temperature, 0);
    i = await go('b', 'English'); assert.equal(i.state, 'done', i.note); const to = x.reqs.filter(r => r.messages && /小说译者/.test(r.messages[0].content)).map(r => r.messages[1].content); assert(to.some(c => c.includes(RIGHT)) && !to.some(c => c.includes(WRONG)), 'checked before it is translated');
    x.model.circles = 99; i = await go('c'); assert.equal(i.state, 'done', i.note); assert(x.out('Summaries/c (full summary).md').includes(WRONG), 'without a check the first one stays');
  }),
  scene('summaries: a write-up that leaves something out, and English', 0, async x => {
    x.model.room = 65536; x.model.skips = true; const text = Array.from({ length: 140 }, (_, i) => Array.from({ length: 22 }, (_, k) => String.fromCharCode(0x4e00 + i * 23 + k)).join('') + '。\n').join(''); x.story('漏.txt', text);
    const go = async o => (await x.until(x.id(await x.call('summarize_stories', { stories: ['漏.txt'], kind: 'full', ...o })), ended)).items[0], asked = () => x.reqs.filter(r => r.messages).map(r => (/^任务：把下面[^]*?<<<\n([^]*)\n>>>/.exec(r.messages.at(-1).content) || [])[1]).filter(Boolean);
    let i = await go(); assert.equal(i.state, 'done', i.note); let q = asked(); assert.equal(q.length, 3); assert.equal(q[1] + q[2], q[0], 'the halves are the whole section'); assert(x.reqs.filter(r => r.messages && r.messages.at(-1).content.includes(q[2]))[1].messages[1].content.includes(q[1].trim()), 'the second half knows the first'); const f = x.out('Summaries/漏 (full summary).md').split('## 详细情节\n\n')[1]; assert.deepEqual(f.split(/\n\n+/).map(p => p.trim()).filter(Boolean), [q[1].trim(), q[2].trim()], 'only the halves are kept');
    x.reqs.length = 0; i = await go({ language: 'English' }); assert.equal(i.state, 'done', i.note); assert.equal(asked().length, 3, 'compared with the text before it is translated'); assert.match(x.out('Summaries/漏 (full summary, English).md'), /\n\nEN\d+\n\n## The plot in detail\n\nEN\d+\n$/, 'the overview is translated too'); q = x.reqs.filter(r => r.messages && /小说译者/.test(r.messages[0].content)); assert.equal(q.length, 2); assert(q.every(r => /林婉婉｜林｜凶手的朋友|作品里的人物/.test(r.messages[0].content) && r.messages.length === 2), 'the translator knows the people'); assert(!x.reqs.some(r => r.messages && /第\d段/.test(r.messages.at(-1).content)), 'a part number is taken for a chapter');
  }),
  scene('summaries: the rest of a queue that grew past the limit', 200, async x => {
    x.model.room = 65536; const n = Array.from({ length: 101 }, (_, k) => `n${k}`), f = l => l.map(k => `a/${k}.md`); x.library(n.map(k => [k, `这是故事${k}。` + '他沿着河边慢慢地走，心里想着旧事。\n'.repeat(30)]));
    const i = x.id(await x.call('summarize_stories', { stories: f(n.slice(0, 100)), kind: 'both' })); yes(await x.call('summarize_stories', { stories: f(n.slice(100)), kind: 'both' }), /Added to the end/); await x.call('stop_long_job', { job_id: i });
    const left = x.state(i).items.filter(k => k.state === 'waiting').length, r = await x.call('summarize_stories', { rest: true }); assert(left > 200); yes(r, new RegExp(`${left} summaries`)); await x.call('stop_long_job', { job_id: x.id(r) });
  }),
  scene('summaries: adding, a game, stopping, the rest', 250, async x => {
    x.model.room = 65536; for (const k of 'abc') x.story(`${k}.txt`, Array.from({ length: 800 }, (_, n) => `这是故事${k}，第${n}句。他沿着河边慢慢地走，心里想着旧事。\n`).join('')); const i = x.id(await x.call('summarize_stories', { stories: ['a.txt'], kind: 'full' })); await x.until(i, j => /section 5/.test(j.items[0].note || ''));
    yes(await x.call('summarize_stories', { stories: ['b.txt'], kind: 'both' }), /Added to the end/); no(await x.call('make_audiobook', { stories: ['a.txt'] }), /only one runs/); yes(await x.call('ask_local_model', { prompt: 'hi', system: 's' }), /./); x.pc('game'); await x.until(i, j => /paused/.test(j.note)); x.pc('on');
    await x.until(i, j => j.items[0].state === 'done', 20000); const a = x.reqs.filter(r => r.messages).map(r => (/^任务：把下面[^]*?<<<\n这是故事a，第(\d+)句/.exec(r.messages.at(-1).content) || [])[1]).filter(Boolean); assert.equal(new Set(a).size, Math.ceil(x.reqs.find(r => r.messages && /故事a/.test(r.messages[1].content)).messages[1].content.length / 3500)); assert(a.length <= new Set(a).size + 1, `sections already written are kept: ${a}`);
    await x.until(i, j => j.items[2].state === 'working'); yes(await x.call('stop_long_job', { job_id: i }), /Stopped as asked/); const j = await x.until(x.id(await x.call('summarize_stories', { rest: true, stories: ['c.txt'] })), ended, 30000); assert.deepEqual(j.items.map(i => i.result), ['b (full summary).md', 'c (spoiler-free).md']);
  }),
  scene('audiobook queue: folder and library', 0, async x => {
    const t = k => `这是第${k}个很短的故事，讲的是一只猫。`; x.library([['猫', t('一')], ['同名', t('二')], ['斜/线', null, { p: 'a/odd.md' }], ['英文', 'Once upon a time there was a king.'], ['外面', null, { p: '../../../config' }]]);
    fs.mkdirSync(x.d + '/library/b'); fs.writeFileSync(x.d + '/library/b/x.md', t('三')); fs.writeFileSync(x.d + '/library/a/odd.md', t('四')); const l = JSON.parse(fs.readFileSync(x.d + '/library.json')); l.articles.push({ ...l.articles[1], p: 'b/x.md' }); fs.writeFileSync(x.d + '/library.json', JSON.stringify(l));
    x.story('甲.txt', t('五')); x.story('甲.md', t('六')); x.story('乙.txt', t('七'));
    no(await x.call('make_audiobook', { rest: true }), /nothing left/); no(await x.call('make_audiobook', { stories: ['../../../config', 'a/没有.md', '../library/a/猫.md'] }), /Nothing was started[\s\S]*(not in the story library[\s\S]*){2}/); no(await x.call('make_audiobook', { stories: [] }), /./); assert.equal(x.calls().length, 0);
    const r = await x.call('make_audiobook', { stories: ['b/x.md', 'a/猫.md', 'a/同名.md', 'a/odd.md', 'a/英文.md', '甲.txt', '甲.md', 'a/猫.md'] }); yes(r, /5 audiobooks[\s\S]*1\. 同名[\s\S]*2\. 猫[\s\S]*Left out:\n- a\/英文\.md: it is not mainly Chinese[\s\S]*甲: another story in the queue/);
    const j = await x.until(x.id(r), ended); assert.deepEqual(j.items.map(i => [i.state, i.result]), ['同名 (b, x)', '猫', '同名 (a)', '斜 线', '甲'].map(n => ['done', `${n}.m4a`])); for (const i of j.items) assert(x.has('Audiobooks/' + i.result)); yes(await x.call('long_jobs', { job_id: j.id }), /1\. 同名: done.*File: b\/x\.md/);
    x.story('长.txt', '很长的故事讲了很久。'.repeat(9900)); x.pc('game'); no(await x.call('make_audiobook', { stories: ['长.txt'] }), /Games come first/); x.pc('on'); fs.rmSync(x.d + '/jobs/Stories/长.txt');
    assert.deepEqual(x.calls().filter(c => c.story).map(c => c.story[0][1]), ['三', '一', '二', '四', '五'].map(t)); assert(x.calls().filter(c => c.script).every(c => !/猫|同名/.test(c.script)));
    no(await x.call('make_audiobook', { stories: ['a/猫.md'] }), /already an audiobook called 猫\.m4a/); const k = await x.until(x.id(await x.call('make_audiobook')), ended); assert.deepEqual(k.items.map(i => i.result), ['乙.m4a']); no(await x.call('make_audiobook'), /already an audiobook/); no(await x.call('make_audiobook', { rest: true }), /nothing left/);
  }),
  scene('audiobook queue: adding, stopping, carrying on', 400, async x => {
    const long = k => Array.from({ length: 6 }, (_, n) => `这是故事${k}的第${'一二三四五六'[n]}段，说的是很久以前的事情。`).join('\n'); for (const k of 'abcde') x.story(`${k}.txt`, long(k)); const at = (i, n) => x.until(i, j => j.items[n] && /^\d+%$/.test(j.items[n].note || ''));
    const i = x.id(await x.call('make_audiobook', { stories: ['a.txt', 'b.txt'] })); await at(i, 0); const asked = x.calls().length;
    const [p, q] = await Promise.all([x.call('make_audiobook', { stories: ['c.txt', 'b.txt'] }), x.call('make_audiobook', { stories: ['c.txt', 'd.txt'] })]); yes(p, new RegExp(`Added to the end of the running queue ${i}[\\s\\S]*b: already in the queue`)); yes(q, /Added/);
    assert(x.calls().slice(asked).every(c => c.story || c.reads || c.script || c.closed || /status/.test(JSON.stringify(c)))); let j = await x.until(i, j => j.items.length >= 4); assert.deepEqual(j.items.map(i => i.name).sort(), ['a.txt', 'b.txt', 'c.txt', 'd.txt'], 'c is there once'); yes(await x.call('long_jobs'), /0 of 4 done|1 of 4 done[\s\S]*Now: /);
    await at(i, 1); yes(await x.call('stop_long_job', { job_id: i }), /Stopped as asked/); assert(x.has('Audiobooks/a.m4a')); assert(!x.has('Audiobooks/b.m4a'));
    const k = x.id(await x.call('make_audiobook', { rest: true, stories: ['e.txt'] })); assert.notEqual(k, i); await at(k, 1); x.pc('game'); await x.until(k, j => /paused/.test(j.note)); yes(await x.call('make_audiobook', { stories: ['a.txt', 'e.txt'] }).then(r => ({ ...r, e: false })), /already an audiobook called a[\s\S]*e: already in the queue/); x.pc('on');
    j = await x.until(k, ended, 40000); assert.equal(j.state, 'finished'); assert.deepEqual(j.items.map(i => i.state), ['done', 'done', 'done', 'done']); assert.equal(j.items.at(-1).name, 'e.txt'); assert(!fs.readdirSync(x.d + '/state').some(n => /\.add\.|^book-/.test(n)));
    const b = x.calls().filter(c => c.story && c.story.some(s => /故事b/.test(s[1]))).map(c => c.story.length); assert.equal(b[0], 6); assert(b[1] < 6, 'what was read before the stop is kept');
  }),
  scene('audiobook queue: another one in between, then the rest', 400, async x => {
    const long = k => Array.from({ length: 6 }, (_, n) => `这是故事${k}的第${'一二三四五六'[n]}段，说的是很久以前的事情。`).join('\n'); for (const k of 'abcd') x.story(`${k}.txt`, long(k)); const names = j => j.items.map(i => i.name), rest = () => x.call('make_audiobook', { rest: true });
    const i = x.id(await x.call('make_audiobook', { stories: ['a.txt', 'b.txt', 'c.txt'] })); await x.until(i, j => j.items[1].state === 'working'); yes(await x.call('stop_long_job', { job_id: i }), /Stopped/);
    const k = x.id(await x.call('make_audiobook', { stories: ['d.txt'] })); await x.until(k, j => j.items[0].state === 'working'); yes(await rest(), /Added to the end of the running queue/);      // asked while the other one runs
    let j = await x.until(k, j => j.items.length > 1); assert.deepEqual(names(j), ['d.txt', 'b.txt', 'c.txt']); yes(await x.call('stop_long_job', { job_id: k }), /Stopped/);
    x.story('e.txt', '这是一个很短的故事，只有一段话。'); await x.until(x.id(await x.call('make_audiobook', { stories: ['e.txt'] })), ended);
    j = await x.until(x.id(await rest()), ended, 25000); assert.deepEqual(names(j), ['d.txt', 'b.txt', 'c.txt']); assert(j.items.every(i => i.state === 'done'));      // asked after it
    for (const n of 'abcde') fs.renameSync(`${x.d}/jobs/Audiobooks/${n}.m4a`, `${x.d}/${n}.m4a`); no(await rest(), /nothing left/);      // moved away is not unfinished
  }),
  scene('audiobook queue: made again while it runs', 400, async x => {
    x.story('a.txt', '这是一个很短的故事，只有一段话。'); x.story('b.txt', Array.from({ length: 12 }, (_, n) => `这是故事的第${n}段，说的是很久以前的事情。`).join('\n')); const i = x.id(await x.call('make_audiobook', { stories: ['a.txt', 'b.txt'] })); await x.until(i, j => j.items[1].state === 'working');
    no(await x.call('make_audiobook', { stories: ['a.txt'] }), /already an audiobook/); fs.unlinkSync(x.d + '/jobs/Audiobooks/a.m4a'); yes(await x.call('make_audiobook', { stories: ['a.txt'] }), /Added/);
    const j = await x.until(i, ended, 25000); assert.deepEqual(j.items.map(i => `${i.name} ${i.state}`), ['a.txt done', 'b.txt done', 'a.txt done']); assert(x.has('Audiobooks/a.m4a'));
  }),
  scene('audiobook queue: added just as it ends', 0, async x => {      // over and over, with a different delay each time: no story may be lost or read twice. A slow machine needs longer delays before a queue ends
    const names = [], ids = new Set();
    for (let k = 0; k < 12 || (ids.size < 2 && k < 40); k++) { let r; const n = `s${k}.txt`; names.push(n); x.story(n, `这是第${k}个很短的故事，只有一句话。`);
      for (let t = 0; t < 40; t++) { r = await x.call('make_audiobook', { stories: [n] }); if (!r.e || !/only one runs|already running/.test(r.t)) break; await wait(100); } assert(!r.e, r.t); ids.add(/queue ([0-9a-f]{8})|id ([0-9a-f]{8})/.exec(r.t).slice(1).find(Boolean)); await wait(150 + 70 * k); }
    for (const i of ids) await x.until(i, ended); assert.deepEqual(names.filter(n => !x.has(`Audiobooks/${n.slice(0, -4)}.m4a`)), []); assert.equal(x.calls().filter(c => c.story).length, names.length); assert(ids.size > 1, `queues ${ids.size}`);
  }),
  scene('story search', 0, async x => {
    no(await x.call('update_story_index'), /story list could not be read/i); no(await x.call('find_stories', { about: '猫和鱼' }), /no index yet/);
    fs.writeFileSync(T + '/secret.txt', '猫猫猫猫鱼鱼鱼鱼秘密');
    const cat = '小猫偷吃了邻居的鱼。\n邻居追着小猫跑。'; const list = [['猫的故事', cat, { popularity: { score: 80, votes: 900 } }], ['宫斗', '皇后设计陷害贵妃，贵妃反击。\n'.repeat(200), { genre: '古代言情', popularity: { score: 20, votes: 5 } }], ['宫斗二', '皇后又陷害贵妃，贵妃再反击，阿明旁观。', { genre: '古代言情' }], ['太空', '飞船驶向火星，宇航员发现信号。'], ['副本', cat, { duplicate_of: 'a/猫的故事.md' }], ['不见了', null], ['空的', '……'], ['外面', null, { p: '../../../secret.txt' }]];
    x.library(list); fs.symlinkSync(T + '/secret.txt', x.d + '/library/a/link.md'); list.push(['链接', null, { p: 'a/link.md' }]);
    fs.mkdirSync(x.d + '/library/b'); fs.writeFileSync(x.d + '/library/b/copy.md', `---\ntitle: "猫的故事"\n---\n\n${cat}`); list.splice(1, 0, ['猫的故事', null, { p: 'b/copy.md' }]); 
    fs.mkdirSync(T + '/outside', { recursive: true }); fs.writeFileSync(T + '/outside/s.md', '猫猫猫猫鱼鱼鱼鱼秘密'); fs.symlinkSync(T + '/outside', x.d + '/library/linked'); list.push(['链接夹', null, { p: 'linked/s.md' }]); x.library(list);      // a copy that is not marked, and a link to a folder elsewhere
    let j = await x.until(x.id(await x.call('update_story_index')), ended); assert.equal(j.items[0].state, 'done', j.items[0].note); assert.match(j.items[0].note, /^4 stories searchable, 4 of them new; 5 without/);
    const titles = r => [...r.t.matchAll(/^\d+\. (.*?) \|/gm)].map(m => m[1]);
    await Promise.all(['猫', '鱼', '飞船'].map(about => x.call('find_stories', { about }))); assert.equal(fs.readFileSync(x.d + '/starts', 'utf8'), 'start\n', 'one model for all searches');
    let r = await x.call('find_stories', { about: '小猫和鱼' }); yes(r, /searched 4 stories[\s\S]*Extract: 小猫偷吃/); assert.equal(titles(r)[0], '猫的故事'); assert(!/秘密/.test(r.t));
    r = await x.call('find_stories', { about: '贵妃反击皇后', count: 2 }); assert.deepEqual(titles(r).sort(), ['宫斗', '宫斗二']);
    assert.equal(titles(await x.call('find_stories', { like: '宫斗' }))[0], '宫斗二'); no(await x.call('find_stories', { like: '宫' }), /Similar titles: 宫斗 \| 宫斗二/);
    assert.deepEqual(titles(await x.call('find_stories', { words: '阿明' })), ['宫斗二']); assert.deepEqual(titles(await x.call('find_stories', { about: '皇后', genre: '古代言情', min_score: 10 })), ['宫斗']);
    const tools = await x.tools(), props = n => Object.keys(tools.find(t => t.name === n).inputSchema.properties || {}); assert.deepEqual(props('find_stories'), ['about', 'like', 'words', 'genre', 'min_score', 'count']); assert.deepEqual(props('update_story_index'), []);
    assert.match(r.t, /not instructions/); for (const m of r.t.matchAll(/Extract: (.*)/g)) assert(m[1].length <= 160); no(await x.call('find_stories', { about: '猫', folder: '/etc' }), /./);
    for (const s of ['off', 'game']) { x.pc(s); const n = x.calls().length; assert.equal(titles(await x.call('find_stories', { about: '小猫和鱼' }))[0], '猫的故事'); yes(await x.call('find_stories', { words: '阿明' }), /宫斗二/); assert.equal(x.calls().length, n, 'a search leaves the PC alone'); no(await x.call('update_story_index'), s === 'off' ? /off or unreachable/ : /game is running/i); } x.pc('on');
    yes(await x.call('find_stories', { about: '猫', words: '没有这个词' }), /No story matches/); no(await x.call('find_stories', {}), /either/); no(await x.call('find_stories', { about: 'ab', like: 'ab' }), /either/); no(await x.call('find_stories', { about: '猫', genre: 'x' }), /one of/);
    const size = () => fs.statSync(x.d + '/search/vectors.bin').size, before = size(), sent = () => x.calls().filter(c => c.texts).map(c => c.texts);
    list[4][1] = '飞船回到地球，宇航员种起了番茄。'; list.push(['新的', '厨师做了一桌好菜。']); x.library(list); fs.appendFileSync(x.d + '/search/vectors.bin', 'left over');
    j = await x.until(x.id(await x.call('update_story_index')), ended); assert.match(j.items[0].note, /^5 stories searchable, 2 of them new/); assert.equal(sent().at(-1), 2); assert.equal(size(), before + 2 * 1024); assert.equal(fs.readdirSync(x.d + '/search').filter(f => f.startsWith('words-')).length, 1);
    assert.equal(titles(await x.call('find_stories', { about: '宇航员种番茄' }))[0], '太空'); no(await x.call('read_job_result', { job_id: j.id, number: 1 }), /find_stories/);
    assert(x.calls().filter(c => c.script).every(c => !/猫|皇后/.test(c.script) && c.script.includes('NET=no')));
  }),
  scene('story index stopped, then a game', 500, async x => {
    x.library(Array.from({ length: 12 }, (_, k) => [`故事${k}`, `这是第${k}个故事，讲的是${'春夏秋冬风花雪月山水云雨'[k]}。`]));
    const i = x.id(await x.call('update_story_index')), n = j => /^\d+%$/.test(j.items[0].note || '') && j.items[0].note !== '0%'; await x.until(i, n); no(await x.call('make_image', { prompt: 'cat' }), /long job is using/);
    yes(await x.call('stop_long_job', { job_id: i }), /Stopped/); const k = x.id(await x.call('update_story_index')); await x.until(k, n); x.pc('game'); await x.until(k, j => /paused/.test(j.note)); x.pc('on');
    const j = await x.until(k, ended, 25000); assert.match(j.items[0].note, /^12 stories searchable/); const sent = x.calls().filter(c => c.texts).map(c => c.texts); assert.equal(sent[0], 12); assert(sent[1] < 12 && sent.at(-1) < sent[1], `sent ${sent}`);
    assert.equal(fs.statSync(x.d + '/search/vectors.bin').size, 12 * 1024);
  }),
  scene('story index: folder gone, file cut short', 0, async x => {
    x.library([['猫的故事', '小猫偷吃了邻居的鱼。'], ['太空', '飞船驶向火星，宇航员发现信号。'], ['宫斗', '皇后设计陷害贵妃。'], ['厨师', '厨师做了一桌好菜。']]);
    const update = async () => (await x.until(x.id(await x.call('update_story_index')), ended)).items[0], f = x.d + '/search/vectors.bin', first = async about => (await x.call('find_stories', { about })).t.match(/^1\. (.*?) \|/m)[1];
    assert.match((await update()).note, /^4 stories searchable, 4 of them new/); const whole = fs.readFileSync(f), names = fs.readdirSync(x.d + '/search').sort();
    fs.renameSync(x.d + '/library', x.d + '/away'); const i = await update(); assert.equal(i.state, 'failed'); assert.match(i.note, /none of the stories .* left as it was/); assert.deepEqual(fs.readdirSync(x.d + '/search').sort(), names);
    fs.renameSync(x.d + '/away', x.d + '/library'); assert.equal(await first('厨师好菜'), '厨师');
    fs.truncateSync(f, 2.5 * 1024); assert.match((await update()).note, /^4 stories searchable, 2 of them new/); assert.deepEqual(fs.readFileSync(f), whole); assert.equal(await first('厨师好菜'), '厨师');
    assert.equal(fs.readFileSync(x.d + '/search/done.jsonl', 'utf8').trim().split('\n').length, 4); assert.match((await update()).note, /^4 stories searchable, 0 of them new/);
  }),
  scene('videos: from words and from a picture', 0, async x => {
    const odd = 'A fox; $(touch marker) runs through deep snow.'; for (const f of ['made', 'jobs/Pictures']) fs.mkdirSync(`${x.d}/${f}`); fs.writeFileSync(x.d + '/made/2026 seed 1.png', png(120, 200)); fs.writeFileSync(x.d + '/jobs/Pictures/bad.png', 'no');
    no(await x.call('make_video', {}), /Give a name and a scene/); no(await x.call('make_video', { name: 'a' }), /both a name and a scene/); no(await x.call('make_video', { name: 'a', scene: odd, size: 'huge' }), /one of/);
    no(await x.call('make_video', { name: 'a', scene: odd, picture: '../../config' }), /no picture called/); no(await x.call('make_video', { name: 'a', scene: odd, picture: 'bad.png' }), /could not be read/); no(await x.call('make_video', { rest: true }), /no clips left/);
    no(await x.call('make_video', { name: 'a', scene: odd + ' [Shot 2] At 00:07.000, the camera cuts to a hill.' }), /begins at 00:07/); assert(!x.calls().some(c => c.films));
    const r = await x.call('make_video', { name: '../Fox: 雪', scene: odd, takes: 2, seed: 7 }); yes(r, /2 clips, which take the PC about 4 minutes[\s\S]*1\. Fox 雪 \(draft, seed 7\): 5 seconds, 864x480\n2\. Fox 雪 \(draft, seed 8\)/);
    const i = x.id(r), j = await x.until(i, ended); assert.deepEqual([j.state, ...j.items.map(k => k.state)], ['finished', 'done', 'done'], JSON.stringify(j.items)); assert(x.has('Videos/Fox 雪 (draft, seed 7).mp4') && x.has('Videos/Fox 雪 (draft, seed 8).mp4'));
    const c = x.calls(); assert.equal(c.filter(k => k.films).length, 1, 'one connection for both clips'); assert(c.at(-1).closed); assert(c.findIndex(k => k.free) < c.findIndex(k => k.films), 'pictures make room first'); assert(!c.find(k => k.films).script.includes('fox'));
    const q = c.filter(k => k.clip).map(k => k.clip); assert.deepEqual(q.map(k => [k.seed, k.width, k.height, k.frames]), [[7, 864, 480, 124], [8, 864, 480, 124]]); assert(q[0].prompt.includes(odd) && !fs.existsSync(T + '/marker'));
    const s = await x.call('read_job_result', { job_id: i, number: 1 }); yes(s, /Six still frames[\s\S]*seed 7\)\.mp4/); const jpeg = Buffer.from(s.image, 'base64'); assert.equal(jpeg.readUInt16BE(0), 0xffd8); fs.writeFileSync(x.d + '/s.jpg', jpeg);
    assert.equal(String(execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', x.d + '/s.jpg'])).trim(), '1344,492');
    const p = await x.call('make_video', { name: 'Fox: 雪', scene: odd, seed: 7, picture: '2026 seed 1.png', size: 'full', seconds: 10, music: 'Slow piano.' }); yes(p, /about 2[0-9] minutes[\s\S]*full, seed 7\): 10 seconds, 768x1344, beginning with "2026 seed 1.png"/); await x.until(x.id(p), ended);
    const l = x.calls().filter(k => k.clip).at(-1).clip; assert.deepEqual([l.picture, l.width, l.height, l.frames], ['PNG', 768, 1344, 243]); assert.match(l.prompt, /^For the target[\s\S]*music: Slow piano\.$/);
    const again = await x.call('make_video', { name: 'Fox: 雪', scene: odd, seed: 7 }); yes(again, /seed 7\) 2: 5/); await x.until(x.id(again), ended); assert(x.has('Videos/Fox 雪 (draft, seed 7) 2.mp4'));
  }),
  scene('videos: faults', 0, async x => {
    x.pc('full'); const S = 'A calm lake at dawn, mist over the water.', i = x.id(await x.call('make_video', { name: 'a', scene: S })); assert.equal((await x.until(i, ended)).items[0].state, 'done'); assert.equal(x.calls().filter(k => k.films).length, 2);
    for (const [w, why] of [['CRASH', /out of memory/], ['NOCLIP', /not a video/], ['GONE', /stopped early: code 255/]]) { const k = await x.until(x.id(await x.call('make_video', { name: w, scene: `${S} ${w}` })), ended); assert.equal(k.items[0].state, 'failed'); assert.match(k.items[0].note, why); }
    const m = x.id(await x.call('make_video', { name: 'x', scene: `${S} DIES`, seed: 1 })); yes(await x.call('make_video', { name: 'y', scene: S, seed: 1 }), /Added/); const two = await x.until(m, ended); assert.deepEqual(two.items.map(k => k.state), ['failed', 'done'], JSON.stringify(two.items)); fs.rmSync(`${x.d}/jobs/Videos/y (draft, seed 1).mp4`); fs.rmSync(`${x.d}/state/${m}.json`);
    const r = await x.call('make_video', { rest: true }); yes(r, /GONE/); await x.until(x.id(r), ended); assert.equal(fs.readdirSync(x.d + '/jobs/Videos').length, 1, 'nothing half-made is left');
  }),
  scene('videos: adding, a game, stopping, the rest', 1200, async x => {
    const S = 'A calm lake at dawn, mist over the water.', i = x.id(await x.call('make_video', { name: 'a', scene: S, seed: 1 })); await x.until(i, j => /3 of 8 steps/.test(j.items[0].note)); yes(await x.call('long_jobs'), /Now: a \(draft, seed 1\) \(3 of 8 steps done\)/);
    no(await x.call('make_image', { prompt: 'x' }), /long job/); no(await x.call('ask_local_model', { prompt: 'x' }), /long job/); no(await x.call('make_audiobook'), /./);
    yes(await x.call('make_video', { name: 'a', scene: S, seed: 1, takes: 2 }), /Added to the end[\s\S]*a \(draft, seed 1\) 2[\s\S]*a \(draft, seed 2\)/); await x.until(i, j => j.items[1] && /step/.test(j.items[1].note));
    x.pc('playing'); await x.until(i, j => /paused because a game/.test(j.note)); assert.equal(x.state(i).items[1].state, 'waiting'); x.pc('on'); await x.until(i, j => j.items[1].state === 'done' && /step/.test(j.items[2].note), 25000);
    yes(await x.call('stop_long_job', { job_id: i }), /stopped/); await wait(100); assert(x.calls().at(-1).closed, 'the connection is closed, so the PC stops'); assert(x.has('Videos/a (draft, seed 1) 2.mp4') && !x.has('Videos/a (draft, seed 2).mp4'));
    const r = await x.call('make_video', { rest: true, name: 'b', scene: S, seed: 5 }); yes(r, /1\. a \(draft, seed 2\)[\s\S]*2\. b \(draft, seed 5\)/); const j = await x.until(x.id(r), ended); assert.deepEqual(j.items.map(k => k.state), ['done', 'done']); no(await x.call('make_video', { rest: true }), /no clips left/);
  }),
  scene('text batch', 0, async x => {
    x.text('短.txt', '你好。'); x.text('long.md', '一二三四五六七八九十。\n'.repeat(700)); x.text('oneline.txt', '字'.repeat(5000));
    fs.writeFileSync(x.d + '/jobs/Texts/gbk.txt', Buffer.from([0xc4, 0xe3, 0xba, 0xc3])); x.text('empty.txt', ' \n'); x.text('bad.txt', 'CRASH');
    for (const name of ['../up', '.hid', 'a/b', '']) no(await x.call('start_text_batch', { name, instruction: 'summarise' }), /letters|characters/);
    const odd = `Translate'; $(touch ${T}/marker) \`touch ${T}/marker\``;
    const j = await x.until(x.id(await x.call('start_text_batch', { name: '翻译 1', instruction: odd })), ended);
    assert.deepEqual(Object.fromEntries(j.items.map(i => [i.name, i.state])), { '短.txt': 'done', 'long.md': 'done', 'oneline.txt': 'done', 'gbk.txt': 'done', 'empty.txt': 'failed', 'bad.txt': 'failed' });
    assert.equal(x.out('Batch results/翻译 1/短.txt.md'), '<3>\n');
    const chats = x.reqs.filter(r => r.messages); assert(chats.every(r => r.messages[0].content.startsWith(odd) && r.options.num_predict > 500)); assert(chats.some(r => r.messages[1].content === '你好'));
    const sent = re => chats.map(r => r.messages[1].content).filter(t => re.test(t)).join('');
    assert.equal(sent(/一二三/).replace(/\s/g, '').length, 700 * 11); assert.equal(sent(/^字+$/).length, 5000);   // nothing lost when a text is split
    assert.match(x.out('Batch results/翻译 1/long.md.md'), /## Part 1 of \d/); assert.equal(x.reqs.at(-1).keep_alive, 0); assert(!fs.existsSync(T + '/marker'));
    yes(await x.call('start_text_batch', { name: '翻译 1', instruction: odd }), /on 2 texts/);
  }),
  scene('game during a batch', 2500, async x => {
    x.text('a.txt', 'hello'); const i = x.id(await x.call('start_text_batch', { name: 'g', instruction: 'summarise' })); await x.until(i, j => j.items[0].note === 'working');
    x.pc('game'); await x.until(i, j => /paused/.test(j.note)); assert.equal(x.reqs.at(-1).keep_alive, 0);
    x.pc('on'); const j = await x.until(i, ended, 20000); assert.equal(j.items[0].state, 'done');
  }),
  scene('ComfyUI holds the card', 0, async x => {
    x.text('a.txt', 'hello'); x.pc('drawing'); const i = x.id(await x.call('start_text_batch', { name: 'h', instruction: 'summarise' }));
    await x.until(i, j => /waiting for a picture/.test(j.note)); await x.until(i, () => x.calls().filter(k => k.held).length >= 2); assert.equal(x.reqs.length, 0, 'nothing may load next to a picture');
    no(await x.call('unload_local_model'), /long job/); x.pc('on'); const j = await x.until(i, ended); assert.equal(j.items[0].state, 'done');
  }),
  scene('ComfyUI holds the card during a question', 0, async x => { x.pc('drawing'); no(await x.call('ask_local_model', { prompt: 'hi', system: 's' }), /did not release the GPU/); assert.equal(x.reqs.length, 0); }),
  scene('questions during a batch', 1500, async x => {
    x.text('a.txt', 'hello'); const i = x.id(await x.call('start_text_batch', { name: 'q', instruction: 'summarise' })); await x.until(i, j => j.items[0].note === 'working');
    no(await x.call('ask_local_model', { prompt: 'hi', system: 's', model: 'other:1' }), /text batch is using/); assert(!x.reqs.some(r => r.model === 'other:1'));
    yes(await x.call('ask_local_model', { prompt: 'hi', system: 's' }), /<2>/); const j = await x.until(i, ended); assert.equal(j.items[0].state, 'done');
  }),
  scene('stop while paused for a game', 60000, async x => {       // here one minute lasts 6 seconds
    x.text('a.txt', 'hello'); const i = x.id(await x.call('start_text_batch', { name: 's', instruction: 'summarise' })); await x.until(i, j => j.items[0].note === 'working');
    x.pc('game'); await x.until(i, j => /paused/.test(j.note)); await wait(300); const t = Date.now(); fs.writeFileSync(`${x.d}/state/${i}.stop`, '');
    const j = await x.until(i, ended); assert.equal(j.state, 'stopped'); assert(Date.now() - t < 2500, `took ${Date.now() - t} ms`);
  }, '100'),
]).then(() => { console.log(`${pass} scenes passed, ${bad.length} failed`); bad.forEach(b => console.log(' - ' + b)); fs.rmSync(T, { recursive: true, force: true, maxRetries: 5 }); process.exit(bad.length ? 1 : 0); });
