// Stand-in for the search model, used on both sides in test-jobs.js: texts that share characters get similar vectors.
const http = require('http');
function vector(t) { const v = new Array(1024).fill(0); for (const c of t.replace(/^Instruct:.*\nQuery:/, '').replace(/[^\p{L}]/gu, '')) v[c.codePointAt(0) % 1024]++; return v; }
module.exports = { bytes: t => { const v = vector(t), top = Math.max(1, ...v); return Buffer.from(Int8Array.from(v.map(x => Math.round(x * 127 / top))).buffer); } };
if (require.main === module) {
  const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
  http.createServer((q, s) => { let b = ''; q.on('data', d => b += d).on('end', () => {
    if (q.url === '/health') return s.end('{}');
    if (q.headers.authorization !== `Bearer ${process.env.LLAMA_API_KEY}` || !process.env.LLAMA_API_KEY) { s.statusCode = 401; return s.end('{}'); }
    s.end(JSON.stringify({ data: [{ embedding: vector(JSON.parse(b).input[0]) }] }));
  }); }).listen(port, '127.0.0.1');
}
