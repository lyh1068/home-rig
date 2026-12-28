// A real picture for the tests, without files or packages: png(width, height).
const z = require('zlib'), be = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c; };
const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); return Buffer.concat([be(d.length), b, be(crc(b))]); };
module.exports = (w, h) => {
  const row = 1 + w * 3, rows = Buffer.alloc(h * row, 120); for (let i = 0; i < h; i++) rows[i * row] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', Buffer.concat([be(w), be(h), Buffer.from([8, 2, 0, 0, 0])])), part('IDAT', z.deflateSync(rows)), part('IEND', Buffer.alloc(0))]);
};
