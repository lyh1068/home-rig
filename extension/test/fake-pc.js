// Stand-in for the gpu command in test-jobs.js. The file $PC says what the "PC" is doing: on, off, game or full, and for videos also playing: a game that only the PC has seen.
const fs = require('fs'), a = process.argv.slice(2), now = () => fs.readFileSync(process.env.PC, 'utf8').trim();
const log = o => fs.appendFileSync(process.env.CALLS, JSON.stringify(o) + '\n'), line = o => process.stdout.write(JSON.stringify(o) + '\n');
if (a[0] === 'status') {
  if (now() === 'off') { console.log('PC: off or unreachable'); process.exit(255); }
  console.log('PC: on for 1h 2m\nBusy with:' + ({ game: '\n  - game: SomeGame_BE is running', picture: "\n  - job: # Image request from the Mac's chat connector (running 1 min)" }[now()] || ' nothing'));
} else if (a[0] === 'run' && a[1] === '-i' && a[2].includes('JOB=gpu-transcripts')) {
  let b = Buffer.alloc(0), head = null, done = false; log({ listen: true, script: a[2] });
  process.stdin.on('data', d => {
    b = Buffer.concat([b, d]);
    if (!head && b.includes(10)) { const i = b.indexOf(10); head = JSON.parse(b.subarray(0, i)); b = b.subarray(i + 1); }
    if (head && b.length === head.bytes && !done) { done = true; go(); }
  });
  process.stdin.on('end', () => { log({ closed: true }); process.exit(9); });
  const go = async () => {
    log({ got: b.length, language: head.language });
    if (now() === 'full') { fs.writeFileSync(process.env.PC, 'on'); line({ busy: 2000 }); process.exit(3); }
    line({ stage: 'loading the speech model' }); line({ seconds: 3725.5, language: 'zh', sure: 1 }); line({ start: 0, end: 2.5, text: '天色微亮，晨雾未散。' });
    if (process.env.SLOW) await new Promise(r => setTimeout(r, Number(process.env.SLOW)));
    line({ start: 3661.25, end: 3725, text: '告辞。' }); line({ done: true, took: 1 }); process.exit(0);
  };
} else if (a[0] === 'run' && a[1] === '-i' && a[2].includes('JOB=gpu-audiobooks')) {      // 0.1 s of sound for every passage
  let b = Buffer.alloc(0), head = null, done = false; log({ reads: true, script: a[2] });
  process.stdin.on('data', d => {
    b = Buffer.concat([b, d]);
    if (!head && b.includes(10)) { const i = b.indexOf(10); head = JSON.parse(b.subarray(0, i)); b = b.subarray(i + 1); }
    if (head && b.length === head.bytes && !done) { done = true; go(); }
  });
  process.stdin.on('end', () => { log({ closed: true }); process.exit(9); });
  const go = async () => {
    const story = JSON.parse(b); log({ story, voice: head.voice });
    if (now() === 'full') { fs.writeFileSync(process.env.PC, 'on'); line({ busy: 2000 }); process.exit(3); }
    console.log('a library says hello'); line({ stage: 'loading the voice' });
    for (const [n, t] of story.reverse()) {
      if (t.includes('CRASH')) { line({ error: 'RuntimeError: the listening software stopped' }); process.exit(1); }
      line({ piece: n, sound: Buffer.alloc(t.includes('ODDSOUND') ? 4801 : 4800, n + 1).toString('base64'), ok: !t.includes('SKIP'), gap: 'x' });
      if (process.env.SLOW) await new Promise(r => setTimeout(r, Number(process.env.SLOW)));
    }
    line({ done: true, took: 1, again: 0 }); process.exit(0);
  };
} else if (a[0] === 'run' && a[1] === '-i' && a[2].startsWith('# Video job')) {      // each clip takes $SLOW ms
  let code = null, busy = Promise.resolve(); log({ films: true, script: a[2] });
  require('readline').createInterface({ input: process.stdin }).on('line', l => {
    if (code === null) { code = JSON.parse(l); log({ code: code.length }); return; }
    const q = JSON.parse(l); log({ clip: { ...q, picture: q.picture && Buffer.from(q.picture, 'base64').subarray(1, 4).toString() } });
    busy = busy.then(async () => {
      if (now() === 'full') { fs.writeFileSync(process.env.PC, 'on'); line({ busy: 9000, over: true }); process.exit(3); }
      line({ stage: 'loading the video model' }); line({ step: 3, of: 8 });
      for (const end = Date.now() + Number(process.env.SLOW || 0); Date.now() < end;) { await new Promise(r => setTimeout(r, 20)); if (now() === 'playing') { fs.writeFileSync(process.env.PC, 'game'); line({ game: 'SomeGame_BE', over: true }); process.exit(3); } }
      if (q.prompt.includes('GONE')) process.exit(255);
      if (q.prompt.includes('DIES')) { line({ error: 'ComfyUI stopped by itself: device lost', over: true }); setTimeout(() => process.exit(1), 300); return new Promise(() => {}); }      // takes a moment to end, and answers nothing more
      line(q.prompt.includes('CRASH') ? { error: 'ComfyUI could not make the clip: out of memory' } : { video: q.prompt.includes('NOCLIP') ? Buffer.alloc(5000).toString('base64') : fs.readFileSync(process.env.CLIP).toString('base64'), seconds: 1 });
    });
  }).on('close', () => { log({ closed: true }); process.exit(0); });
} else if (a[0] === 'run' && a[1] === '-i' && a[2].includes('JOB=gpu-search')) {      // three texts at a time
  let b = Buffer.alloc(0), head = null, done = false; log({ embeds: true, script: a[2] });
  process.stdin.on('data', d => {
    b = Buffer.concat([b, d]);
    if (!head && b.includes(10)) { const i = b.indexOf(10); head = JSON.parse(b.subarray(0, i)); b = b.subarray(i + 1); }
    if (head && b.length === head.bytes && !done) { done = true; go(); }
  });
  process.stdin.on('end', () => { log({ closed: true }); process.exit(9); });
  const go = async () => {
    const texts = JSON.parse(b); log({ texts: texts.length });
    if (now() === 'full') { fs.writeFileSync(process.env.PC, 'on'); line({ busy: 2000 }); process.exit(3); }
    line({ stage: 'indexing' });
    for (let i = 0; i < texts.length; i += 3) {
      const t = texts.slice(i, i + 3); line({ from: i, count: t.length, vectors: Buffer.concat(t.map(require('./fake-search.js').bytes)).toString('base64') });
      if (process.env.SLOW) await new Promise(r => setTimeout(r, Number(process.env.SLOW)));
    }
    line({ done: true, took: 1 }); process.exit(0);
  };
} else if (a[0] === 'run' && a[1] === '-i' && now() === 'drawing') { log({ held: true }); process.stdin.resume().on('end', () => { line({ error: 'ComfyUI did not release the GPU.' }); process.exit(1); }); }
else if (a[0] === 'run' && a[1] === '-i') { log({ free: true }); process.stdin.resume().on('end', () => line({ freed: false })); }
else { log({ other: a }); process.exit(1); }
