#!/usr/bin/env node
// Stand-in for the gpu command. MODE decides how the "PC" behaves; every call is logged.
const fs = require('fs'), png = require('./png.js'), { spawn } = require('child_process'), a = process.argv.slice(2), mode = process.env.MODE;
const [known, code] = ['make-image.sh', 'image.py'].map(f => fs.readFileSync(`${__dirname}/../server/${f}`, 'utf8'));
const SET = /\nexport (.*)\n/;      // the settings, which settings.js puts after the first line
fs.appendFileSync(process.env.CALLS, JSON.stringify(a.map(x => (x.replace(/\nexport .*\n/, '\n') === known ? '<make-image.sh>' : x.startsWith('# ComfyUI') ? `<serve-comfyui.sh> ${SET.exec(x)[1]}` : x.startsWith('# Ollama') ? '<serve-ollama.sh>' : x))) + '\n');
const line = o => process.stdout.write(JSON.stringify(o) + '\n');
if (a[0] === 'run' && a[1] === '-i') {
  let b = ''; process.stdin.on('data', d => b += d).on('end', () => {
    const cut = b.indexOf('\n'), request = b.slice(cut + 1);   // the first line must be image.py, unchanged
    if (JSON.parse(b.slice(0, cut)) !== code) { console.error('this is not image.py'); process.exit(1); }
    fs.appendFileSync(process.env.PICS, request + '\n'); const q = JSON.parse(request);
    if (mode === 'off') { console.error('gpu: the PC is off or unreachable. Try: gpu wake'); process.exit(255); }
    if (q.free) return line({ freed: mode === 'pics' });
    const t = q.prompt; line({ stage: 'loading the image model and drawing' });
    if (t.includes('NOISE')) console.log('Welcome to Ubuntu!\n{"half": \n5\nnull');
    if (t.includes('CERR')) { line({ error: 'ComfyUI could not make the image: out of memory' }); process.exit(1); }
    if (t.includes('NOSTART')) { line({ error: 'ComfyUI did not start.' }); process.exit(1); }
    if (t.includes('NOPIC')) { console.error('connection closed'); process.exit(255); }
    if (t.includes('BADPNG')) return line({ image: Buffer.from('<html>'.repeat(50)).toString('base64') });
    setTimeout(() => line({ image: png(64, 64).toString('base64'), seconds: 1 }), t.includes('SLOW') ? 1800 : 10);
  });
} else if (a[0] === 'run' && a[1].startsWith('# ComfyUI')) console.log('ComfyUI is already running or starting');
else if (a[0] === 'status') {
  if (mode === 'off') { console.log('PC: off or unreachable'); process.exit(255); }
  console.log('PC: on for 1h 2m\nGPU: 1% busy');
  if (mode === 'game') console.log('Busy with:\n  - game: SomeGame_BE, some_launcher is running\n  - gpu: busy at 42%'); else console.log('Busy with: nothing');
} else if (a[0] === 'wake') setTimeout(() => { console.log('Awake after 2 seconds.'); }, 1500);
else if (a[0] === 'run' && mode === 'start') { const p = spawn(process.execPath, [__dirname + '/fake-ollama.js'], { stdio: 'inherit' }); p.on('exit', c => process.exit(c)); }
else if (a[0] === 'run') { console.log('Ollama did not start'); process.exit(1); }
