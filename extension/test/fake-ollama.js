// Stand-in for Ollama. The question text decides how it behaves.
const http = require('http'), fs = require('fs'); let loaded = [], reset = false;
const M = 'hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL';
http.createServer((q, s) => {
  let b = ''; q.on('data', d => b += d).on('end', async () => {
    const j = o => s.end(JSON.stringify(o));
    if (q.url === '/api/version') return j({ version: 'fake' });
    if (q.url === '/api/tags' && reset) { reset = false; return q.socket.destroy(); }
    if (q.url === '/api/tags') return j({ models: [{ name: M }, { name: 'other:1' }] });
    if (q.url === '/api/ps') return j({ models: loaded.map(name => ({ name, size_vram: 19.6e9 })) });
    const r = JSON.parse(b); if (process.env.REQS) fs.appendFileSync(process.env.REQS, b + '\n');
    if (q.url === '/api/generate') { loaded = []; return j({ done: true }); }
    const t = r.messages.at(-1).content, w = o => s.write(JSON.stringify(o) + '\n'), part = c => ({ message: { role: 'assistant', content: c } });
    if (t.includes('HTTP500')) { s.statusCode = 500; return j({ error: 'out of memory' }); }
    if (t.includes('SLOW')) await new Promise(k => setTimeout(k, 2500));
    loaded = [r.model]; reset = t.includes('NEXTRESET');
    if (r.think) w({ message: { role: 'assistant', content: '', thinking: 'hmm' } });
    w(part('你好, ')); await new Promise(k => setTimeout(k, 30));
    if (t.includes('DROP')) return s.destroy();
    if (t.includes('MIDERR')) { w({ error: 'runner crashed' }); return s.end(); }
    const full = Buffer.from(JSON.stringify(part('世界')) + '\n'); s.write(full.subarray(0, 48)); await new Promise(k => setTimeout(k, 30)); s.write(full.subarray(48));   // split inside a character
    w({ done: true, done_reason: t.includes('LONG') ? 'length' : 'stop', eval_count: 10, eval_duration: 5e8 }); s.end();
  });
}).listen(Number(process.env.GPU_OLLAMA_PORT), '127.0.0.1');
setTimeout(() => process.exit(0), 40000);
