// Offline tests: node test/test.js   (on its own: it allows one second per answer)
const { spawn, spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), png = require('./png.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-connector-test-')); let port = 20000 + (process.pid % 400) * 25, pass = 0; const bad = [];
fs.writeFileSync(T + '/config', 'GPU_USER=x\nGPU_HOSTS="127.0.0.2 127.0.0.1"\nGPU_COMFYUI=\'D:\\My ComfyUI\'\nGPU_VIDEO_COMFYUI=\'D:\\ComfyUI video\'\nGPU_WORK=\'E:\\Work\'\n'); fs.chmodSync(__dirname + '/fake-gpu.js', 0o755);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function scene(mode, ollama, fn, config = T + '/config') {
  const n = port++, env = { ...process.env, MODE: mode, CALLS: `${T}/calls${n}`, REQS: `${T}/reqs${n}`, PICS: `${T}/pics${n}`, GPU_IMAGE_DIR: `${T}/out${n}`, GPU_COMMAND: __dirname + '/fake-gpu.js', GPU_CONFIG: config, GPU_OLLAMA_PORT: String(n), GPU_WAIT_MS: '1000', GPU_JOBS_DIR: `${T}/jobs`, GPU_JOBS_STATE: `${T}/jobstate` };      // never the user's own jobs
  fs.writeFileSync(env.CALLS, ''); fs.writeFileSync(env.REQS, ''); fs.writeFileSync(env.PICS, '');
  // the connector gives the command a short PATH, so the stand-in needs node by its full path
  const g = `${T}/gpu${n}`; fs.writeFileSync(g, `#!/bin/bash\nexec "${process.execPath}" "${__dirname}/fake-gpu.js" "$@"\n`, { mode: 0o755 }); env.GPU_COMMAND = g;
  const o = ollama && spawn(process.execPath, [__dirname + '/fake-ollama.js'], { env, stdio: 'inherit' }); if (o) await wait(500);
  const s = spawn(process.execPath, [__dirname + '/../server/index.js'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '', id = 0; const open = new Map(), stray = [];
  s.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); open.has(m.id) ? open.get(m.id)(m) : stray.push(m); } });
  const rpc = (method, params) => new Promise(r => { open.set(++id, r); s.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, args) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return { t: r.content.at(-1).text, e: !!r.isError, c: r.content }; };
  const read = f => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const x = { rpc, call, stray, raw: l => s.stdin.write(l + '\n'), calls: () => read(env.CALLS), reqs: () => read(env.REQS), pics: () => read(env.PICS).filter(q => !q.free), frees: () => read(env.PICS).filter(q => q.free).length, dir: env.GPU_IMAGE_DIR, s, port: n };
  const t = async (name, f) => { try { await f(); pass++; } catch (e) { bad.push(`${name}: ${e.message.split('\n').slice(0, 6).join(' ')}`); } };
  try { await rpc('initialize', { protocolVersion: '2025-06-18' }); await fn(x, t); } finally { s.kill(); if (o) o.kill(); }
}
const has = (r, re, e = false) => { assert.match(r.t, re); assert.equal(r.e, e, 'isError should be ' + e + ': ' + r.t); };
Promise.all([
  scene('on', true, async (x, t) => {
    await t('handshake', async () => { const r = (await x.rpc('initialize', { protocolVersion: '1999-01-01' })).result; assert.equal(r.protocolVersion, '2025-06-18');
      const m = JSON.parse(fs.readFileSync(__dirname + '/../manifest.json')); assert.deepEqual(r.serverInfo, { name: m.name, title: m.display_name, version: m.version }); assert(fs.existsSync(`${__dirname}/../${m.icon}`)); });
    await t('tool list', async () => { const l = (await x.rpc('tools/list')).result.tools; assert.deepEqual(l.map(k => k.name), ['gpu_status', 'gpu_wake', 'ask_local_model', 'make_image', 'edit_image', 'get_local_answer', 'unload_local_model', 'long_jobs', 'make_transcripts', 'make_audiobook', 'summarize_stories', 'make_video', 'find_stories', 'update_story_index', 'start_text_batch', 'read_job_result', 'stop_long_job']); assert(l.every(k => k.inputSchema.type === 'object' && k.description && !('run' in k)));
      assert.deepEqual(JSON.parse(fs.readFileSync(__dirname + '/../manifest.json')).tools.map(k => k.name), l.map(k => k.name)); });
    await t('status', async () => has(await x.call('gpu_status', {}), /on for 1h 2m[\s\S]*Ollama: running\. Models: .*Loaded now: none/));
    await t('answer', async () => { has(await x.call('ask_local_model', { prompt: 'hi', system: 'be kind' }), /^你好, 世界\n[\s\S]*10 tokens at 20 tokens\/s/); const r = x.reqs().at(-1); assert.equal(r.messages[0].content, 'be kind'); assert.equal(r.options.num_predict, 2000); assert.equal(r.think, false); });
    await t('thinking, limit, cut off', async () => { has(await x.call('ask_local_model', { prompt: 'LONG', think: true, max_tokens: 5 }), /cut off/); assert.equal(x.reqs().at(-1).options.num_predict, 5); });
    await t('hostile text stays text', async () => { const p = `'; shutdown /s; $(touch ${T}/owned) \`touch ${T}/owned\` "`; has(await x.call('ask_local_model', { prompt: p }), /世界/); assert.equal(x.reqs().at(-1).messages[0].content, p); assert(!fs.existsSync(T + '/owned')); });
    await t('wrong model', async () => has(await x.call('ask_local_model', { prompt: 'x', model: 'nope; ls' }), /does not have the model[\s\S]*other:1/, true));
    await t('server error', async () => has(await x.call('ask_local_model', { prompt: 'HTTP500' }), /out of memory/, true));
    await t('dropped line', async () => has(await x.call('ask_local_model', { prompt: 'DROP' }), /could not be reached|ended before[\s\S]*/, true));
    await t('error half way', async () => has(await x.call('ask_local_model', { prompt: 'MIDERR' }), /runner crashed[\s\S]*Partial answer:\n你好/, true));
    for (const [a, re] of [[{}, /required/], [{ prompt: '  ' }, /characters/], [{ prompt: 5 }, /must be a string/], [{ prompt: 'x', max_tokens: 1e9 }, /from 1 to 8000/], [{ prompt: 'x', max_tokens: 1.5 }, /integer/], [{ prompt: 'x', command: 'ls' }, /not a known/], [{ prompt: 'x'.repeat(120001) }, /characters/], [[], /object/], [null, /object/], [{ prompt: 'x', think: 'yes' }, /boolean/]])
      await t('bad input ' + JSON.stringify(a).slice(0, 40), async () => has(await x.call('ask_local_model', a), re, true));
    await t('__proto__ input', async () => { x.raw('{"jsonrpc":"2.0","id":"p","method":"tools/call","params":{"name":"ask_local_model","arguments":{"prompt":"x","__proto__":{"a":1}}}}'); await wait(200); assert.match(x.stray.find(m => m.id === 'p').result.content[0].text, /not a known/); });
    await t('unknown tools', async () => { for (const n of ['gpu_off', 'gpu_run', '__proto__', 'constructor']) assert.equal((await x.rpc('tools/call', { name: n, arguments: {} })).error.code, -32602); });
    await t('unknown job', async () => { has(await x.call('get_local_answer', { job_id: '00000000' }), /no request/, true); has(await x.call('get_local_answer', { job_id: '../etc' }), /right form/, true); });
    await t('unload', async () => { has(await x.call('unload_local_model', {}), /Unloaded: hf\.co/); assert.equal(x.reqs().at(-1).keep_alive, 0); has(await x.call('unload_local_model', {}), /No model/); });
    await t('protocol errors', async () => { assert.equal((await x.rpc('nope')).error.code, -32601); x.raw('{bad'); x.raw('{"jsonrpc":"2.0","method":"notifications/initialized"}'); x.raw('5'); await wait(200); assert.equal(x.stray.filter(m => m.error && m.error.code === -32700).length, 1); assert.deepEqual((await x.rpc('ping')).result, {}); });
    await t('only fixed commands ran', () => assert(x.calls().every(c => ['["status"]', '["run","-i","<make-image.sh>"]'].includes(JSON.stringify(c))), JSON.stringify(x.calls())));
    await t('closes with the app', async () => { const e = new Promise(r => x.s.on('exit', r)); x.s.stdin.end(); assert.equal(await Promise.race([e, wait(2000).then(() => 'still running')]), 0); });
  }),
  scene('off', false, async (x, t) => {
    await t('off: status', async () => has(await x.call('gpu_status', {}), /off or unreachable/));
    await t('off: ask', async () => { has(await x.call('ask_local_model', { prompt: 'x' }), /gpu_wake first/, true); });
    await t('off: picture and unload', async () => { has(await x.call('make_image', { prompt: 'x' }), /gpu_wake first/, true); has(await x.call('unload_local_model', {}), /could not be checked/, true); assert.equal(x.pics().length, 0); });
    await t('wake in two calls', async () => { has(await x.call('gpu_wake', {}), /Still waking/); has(await x.call('gpu_wake', {}), /Awake after/); assert.equal(x.calls().filter(c => c[0] === 'wake').length, 1); });
  }),
  scene('game', true, async (x, t) => { await t('game running', async () => { has(await x.call('ask_local_model', { prompt: 'x' }), /game is running.*SomeGame_BE/, true); has(await x.call('make_image', { prompt: 'x' }), /game is running/, true); has(await x.call('edit_image', { picture: 'x', change: 'x' }), /no picture called/, true); assert.equal(x.pics().length, 0); assert.equal(x.reqs().length, 0); }); }),
  scene('on', true, async (x, t) => {
    await t('slow answer', async () => { const r = await x.call('ask_local_model', { prompt: 'SLOW' }); has(r, /Not finished yet[\s\S]*loading the model/); const job_id = /job_id "(\w+)"/.exec(r.t)[1]; has(await x.call('get_local_answer', { job_id }), /Not finished/); let g; for (let i = 0; i < 30; i++) { g = await x.call('get_local_answer', { job_id }); if (!/Not finished/.test(g.t)) break; } has(g, /世界/); has(await x.call('get_local_answer', { job_id }), /世界/); });
    await t('three at a time', async () => { const r = await Promise.all([1, 2, 3, 4].map(() => x.call('ask_local_model', { prompt: 'SLOW' }))); assert.equal(r.filter(k => /Three requests/.test(k.t)).length, 1); has(await x.call('unload_local_model', {}), /still in progress/, true); });
  }),
  scene('pics', true, async (x, t) => {
    const files = () => (fs.existsSync(x.dir) ? fs.readdirSync(x.dir) : []);
    await t('picture', async () => {
      const r = await x.call('make_image', { prompt: 'a crab', shape: 'landscape', seed: 7 }); has(r, /Saved on the Mac: .*seed 7\.png\n1344x768, seed 7/);
      assert.equal(r.c[0].type, 'image'); assert.equal(r.c[0].mimeType, 'image/jpeg'); assert.equal(Buffer.from(r.c[0].data, 'base64').readUInt16BE(0), 0xffd8);
      assert.deepEqual(x.pics()[0], { prompt: 'a crab', width: 1344, height: 768, seed: 7 }); assert.equal(files().length, 1); assert(fs.readFileSync(`${x.dir}/${files()[0]}`).subarray(1, 4).equals(Buffer.from('PNG'))); });
    await t('random seed, never overwrites', async () => { await Promise.all([1, 2].map(() => x.call('make_image', { prompt: 'a crab', seed: 7 }))); await x.call('make_image', { prompt: 'x' }); assert.equal(files().length, 4); assert(Number.isInteger(x.pics().at(-1).seed)); });
    await t('hostile description stays data', async () => { const p = `'; shutdown /s; $(touch ${T}/owned2) \`touch ${T}/owned2\` "}\n{"free":true}`; has(await x.call('make_image', { prompt: p }), /Saved/); assert.equal(x.pics().at(-1).prompt, p); assert(!fs.existsSync(T + '/owned2'));
      assert(x.calls().every(c => ['["status"]', '["run","-i","<make-image.sh>"]'].includes(JSON.stringify(c)) || (c.length === 2 && c[1].startsWith('<serve-comfyui.sh> '))), JSON.stringify(x.calls())); });
    await t('folders from the settings', async () => assert(x.calls().some(c => c[1] === String.raw`<serve-comfyui.sh> COMFY='/mnt/d/My ComfyUI' MODELS_WIN='D:\My ComfyUI\ComfyUI\models' WORK='/mnt/e/Work' WORK_WIN='E:\Work'`), JSON.stringify(x.calls().map(c => c[1]))));
    await t('noise around the answer', async () => has(await x.call('make_image', { prompt: 'NOISE' }), /Saved/));
    const before = files().length;
    for (const [w, re] of [['CERR', /out of memory/], ['NOSTART', /did not start[\s\S]*already running or starting/], ['NOPIC', /did not send a picture back[\s\S]*connection closed/], ['BADPNG', /did not send a picture back/]]) await t('picture ' + w, async () => has(await x.call('make_image', { prompt: w }), re, true));
    await t('failures save nothing', () => assert.equal(files().length, before));
    for (const [a, re] of [[{}, /required/], [{ prompt: 'x', shape: '../x' }, /one of/], [{ prompt: 'x', seed: -1 }, /from 0/], [{ prompt: 'x', width: 9000 }, /not a known/], [{ prompt: 'x', model: 'other' }, /not a known/], [{ prompt: 'x'.repeat(4001) }, /characters/]]) await t('picture input ' + JSON.stringify(a).slice(0, 30), async () => has(await x.call('make_image', a), re, true));
    await t('one kind at a time, and frees the GPU between', async () => {
      const r = await x.call('make_image', { prompt: 'SLOW' }); has(r, /Not finished yet/); has(await x.call('ask_local_model', { prompt: 'x' }), /busy with a picture/, true); has(await x.call('unload_local_model', {}), /still in progress/, true);
      const job_id = /job_id "(\w+)"/.exec(r.t)[1]; let g = await x.call('get_local_answer', { job_id }); if (/Not finished/.test(g.t)) g = await x.call('get_local_answer', { job_id }); assert.equal(g.c[0].type, 'image');
      const n = x.frees(); has(await x.call('ask_local_model', { prompt: 'x' }), /世界/); assert.equal(x.frees(), n + 1); has(await x.call('ask_local_model', { prompt: 'y' }), /世界/); assert.equal(x.frees(), n + 1);
      const q = x.call('ask_local_model', { prompt: 'SLOW' }); await wait(200); has(await x.call('make_image', { prompt: 'x' }), /busy with a question/, true); await q; });
  }),
  scene('pics', true, async (x, t) => {
    const own = `${T}/jobs/Pictures`, size = b => [b.readUInt32BE(16), b.readUInt32BE(20)], sent = () => Buffer.from(x.pics().at(-1).picture, 'base64');
    const edit = async a => { let r = await x.call('edit_image', { change: 'make it blue', ...a }); for (let m, i = 0; i < 20 && (m = /Not finished yet[\s\S]*job_id "(\w+)"/.exec(r.t)); i++) r = await x.call('get_local_answer', { job_id: m[1] }); return r; };
    fs.mkdirSync(own + '/folder.png', { recursive: true }); fs.writeFileSync(own + '/wide.png', png(400, 200)); fs.writeFileSync(T + '/elsewhere.png', png(64, 64)); fs.symlinkSync(T + '/elsewhere.png', own + '/link.png');
    fs.writeFileSync(own + '/broken.png', '<html>not a picture</html>'); fs.writeFileSync(own + '/thin.png', png(500, 100)); fs.writeFileSync(own + '/.hidden.png', png(64, 64)); fs.writeFileSync(own + '/notes.txt', 'x');
    await t('edit: a copy goes out, the original stays', async () => { const before = fs.readFileSync(own + '/wide.png'), r = await edit({ picture: 'wide.png', seed: 5 });
      has(r, /Saved on the Mac: .*seed 5 edited\.png\n1456x720, seed 5\. Edited from "wide\.png", which has not changed/); assert.equal(r.c[0].type, 'image'); assert(before.equals(fs.readFileSync(own + '/wide.png')));
      const q = x.pics().at(-1); assert.deepEqual([q.prompt, q.width, q.height, q.seed, Object.keys(q).sort().join()], ['make it blue', 1456, 720, 5, 'height,picture,prompt,seed,width']); assert.deepEqual(size(sent()), [1456, 720]); });
    await t('edit: an earlier picture, by name or full path, and not shown', async () => { const name = fs.readdirSync(x.dir)[0];
      for (const picture of [name, `${x.dir}/${name}`]) { const r = await edit({ picture, preview: false }); has(r, /1024x1024[\s\S]*not sent to this chat/); assert.deepEqual(r.c.map(c => c.type), ['text']); } });
    await t('edit: a phone photo stored on its side, without its details', async () => {
      const tiff = Buffer.from('4d4d002a00000008000201120003000000010006000001 0e0002000000100000002600000000'.replace(' ', ''), 'hex'), exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff, Buffer.from('SECRETPLACE1234\0')]), len = Buffer.alloc(2); len.writeUInt16BE(exif.length + 2);
      require('child_process').execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', own + '/wide.png', '--out', T + '/side.jpg'], { stdio: 'ignore' }); const j = fs.readFileSync(T + '/side.jpg');
      fs.writeFileSync(own + '/照片 é.jpg', Buffer.concat([j.subarray(0, 2), Buffer.from('ffe1', 'hex'), len, exif, j.subarray(2)])); has(await edit({ picture: '照片 é.jpg'.normalize('NFD') }), /720x1456/); assert.deepEqual(size(sent()), [720, 1456]); assert(!sent().includes('SECRET')); });
    const n = x.pics().length;
    for (const picture of ['../elsewhere.png', T + '/elsewhere.png', own + '/../../elsewhere.png', 'link.png', '.hidden.png', 'notes.txt', 'folder.png', 'none.png', '/etc/hosts']) await t('edit refuses ' + picture, async () => has(await edit({ picture }), /There is no picture called/, true));
    await t('edit: not a picture, or too narrow', async () => { has(await edit({ picture: 'broken.png' }), /could not be read as a picture/, true); has(await edit({ picture: 'thin.png' }), /too long and narrow/, true); });
    for (const a of [{ picture: 'wide.png', change: '' }, { picture: 7 }, { picture: 'wide.png', shape: 'square' }]) await t('edit input ' + JSON.stringify(a), async () => assert((await edit(a)).e));
    await t('edit: nothing was sent for those', () => assert.equal(x.pics().length, n));
    await t('waiting pictures are listed', async () => has(await x.call('long_jobs', {}), /Pictures \(4\): .*wide\.png/));
  }),
  scene('pics', true, async (x, t) => { await t('unload both kinds', async () => { await x.call('ask_local_model', { prompt: 'x' }); has(await x.call('unload_local_model', {}), /Unloaded: hf\.co\S+, the picture model/); }); }),
  scene('pics', true, async (x, t) => { await t('status while Ollama drops out', async () => { await x.call('ask_local_model', { prompt: 'NEXTRESET' }); has(await x.call('gpu_status', {}), /PC: on[\s\S]*starting or stopping/); has(await x.call('gpu_status', {}), /Ollama: running/); }); }),
  scene('on', true, async (x, t) => {
    fs.writeFileSync(T + '/bare', 'GPU_HOSTS="127.0.0.1"\n');
    await t('no ComfyUI in the settings', async () => { has(await x.call('make_image', { prompt: 'a crab' }), /GPU_COMFYUI is not set/, true); has(await x.call('make_video', { name: 'a', scene: 'A crab walks along the beach.' }), /GPU_VIDEO_COMFYUI is not set/, true); has(await x.call('ask_local_model', { prompt: 'x' }), /世界/); assert.equal(x.pics().length, 0); });
  }, T + '/bare'),
  scene('start', false, async (x, t) => {
    await t('starts Ollama', async () => { let r = await Promise.all([x.call('ask_local_model', { prompt: 'x' }), x.call('ask_local_model', { prompt: 'y' })]); has(r[0], /Not finished yet.*(checking the PC|starting Ollama)/); const id = /job_id "(\w+)"/.exec(r[0].t)[1]; for (let i = 0; i < 8 && /Not finished/.test((r = await x.call('get_local_answer', { job_id: id })).t); i++); has(r, /世界/); const runs = x.calls().filter(c => c[0] === 'run' && c[1] !== '-i'); assert.deepEqual(runs, [['run', '<serve-ollama.sh>']]); });
    await t('Ollama outlives the app', async () => { x.s.stdin.end(); await wait(700); assert.equal((await fetch(`http://127.0.0.1:${x.port}/api/version`)).status, 200); });
  }),
  scene('on', false, async (x, t) => { await t('Ollama fails to start', async () => { let r = await x.call('ask_local_model', { prompt: 'x' }); const id = /job_id "(\w+)"/.exec(r.t)[1]; for (let i = 0; i < 8 && /Not finished/.test(r.t); i++) r = await x.call('get_local_answer', { job_id: id }); has(r, /did not start on the PC[\s\S]*Ollama did not start/, true); }); }),
  (async () => {      // the settings file by itself
    const read = text => { const f = `${T}/set${port++}`; if (text !== null) fs.writeFileSync(f, text); return kind => spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(__dirname + '/../server/settings.js')}).forPC('# first\\nlast', '${kind}'))`], { env: { ...process.env, GPU_CONFIG: f }, encoding: 'utf8' }); };
    const cases = [['no settings file', null, 'pictures', /settings file is missing/], ['folder not set', 'GPU_COMFYUI=\n', 'pictures', /GPU_COMFYUI is not set/], ['only for pictures', "GPU_COMFYUI='D:\\a'", 'videos', /GPU_VIDEO_COMFYUI is not set/],
      ...["'/mnt/d/ComfyUI'", "'D:'", `"D:\\a'; touch ${T}/owned3; '"`, "'D:\\a*'", "'D:/a'"].map(v => [`odd folder ${v}`, `GPU_COMFYUI=${v}`, 'pictures', /should be a place on the PC/])];
    for (const [name, text, kind, re] of cases) { try { const r = read(text)(kind); assert.equal(r.status, 1, r.stdout); assert.match(r.stderr, re); pass++; } catch (e) { bad.push(`${name}: ${e.message}`); } }
    const shell = (text, kind, show) => { const r = read(text)(kind); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^# first\nexport .*\nlast$/); return spawnSync('/bin/bash', ['-c', r.stdout.replace('last', show)], { encoding: 'utf8' }).stdout; };
    try { assert.equal(shell("# GPU_COMFYUI='X:\\no'\nGPU_COMFYUI='D:\\A $HOME `b` (1)\\'  # mine\nGPU_MODELS=\"G:\\models\"\n", 'pictures', 'printf "%s|" "$COMFY" "$MODELS_WIN" "$WORK" "$WORK_WIN"'), '/mnt/d/A $HOME `b` (1)|G:\\models|/mnt/c/HomeRig|C:\\HomeRig|'); pass++; } catch (e) { bad.push('folders reach the script: ' + e.message); }
    try { assert.equal(shell('GPU_HOSTS="a"\n', 'ollama', 'echo "[$OLLAMA]"'), '[]\n'); assert.equal(shell("GPU_OLLAMA='E:\\Ollama\\ollama.exe'", 'ollama', 'echo "[$OLLAMA]"'), '[/mnt/e/Ollama/ollama.exe]\n'); pass++; } catch (e) { bad.push('Ollama from the settings: ' + e.message); }
  })(),
]).catch(e => bad.push('crashed: ' + e.stack)).then(() => { fs.rmSync(T, { recursive: true, force: true }); console.log(`${pass} passed, ${bad.length} failed`); bad.forEach(b => console.log('FAIL ' + b)); process.exit(bad.length ? 1 : 0); });
