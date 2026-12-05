// Usage: node harness/make-test-art.cjs <out dir>
// Makes the animated token art tests' pictures, no tools needed: `walk.gif` (an animated GIF) and `pulse.png` (an animated
// PNG, APNG), each of three 48 by 48 frames on a transparent ground: a disc that is red, green, then blue and moves a little
// each frame; GIF frames last 100 ms, APNG frames 200 ms. And `flat.png`, one frame of the same, a still PNG.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const out = process.argv[2];
const SIZE = 48;
const COLORS = [[220, 40, 40], [40, 190, 60], [50, 90, 230]];

/** The pixels of frame `n`: RGBA, a disc of the frame's colour on a transparent ground. */
function frame(n) {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  const cx = 14 + n * 10, cy = 24;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if ((x - cx) ** 2 + (y - cy) ** 2 > 12 * 12) continue;
    const at = (y * SIZE + x) * 4;
    pixels[at] = COLORS[n][0]; pixels[at + 1] = COLORS[n][1]; pixels[at + 2] = COLORS[n][2]; pixels[at + 3] = 255;
  }
  return pixels;
}

// ── PNG / APNG ────────────────────────────────────────────────────────────────────────────────────────────────
const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};
const u32 = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
const u16 = (...values) => { const b = Buffer.alloc(values.length * 2); values.forEach((v, i) => b.writeUInt16BE(v, i * 2)); return b; };
/** The scanlines of a frame, each led by filter type 0, deflated. */
const idat = (pixels) => {
  const rows = [];
  for (let y = 0; y < SIZE; y++) rows.push(Buffer.from([0]), pixels.subarray(y * SIZE * 4, (y + 1) * SIZE * 4));
  return zlib.deflateSync(Buffer.concat(rows));
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IHDR = chunk('IHDR', Buffer.concat([u32(SIZE, SIZE), Buffer.from([8, 6, 0, 0, 0])]));

function apng() {
  const parts = [SIGNATURE, IHDR, chunk('acTL', u32(3, 0))];
  let sequence = 0;
  for (let n = 0; n < 3; n++) {
    // fcTL: sequence, width, height, x, y, delay 200/1000 s, dispose none, blend source.
    parts.push(chunk('fcTL', Buffer.concat([u32(sequence++, SIZE, SIZE, 0, 0), u16(200, 1000), Buffer.from([0, 0])])));
    const data = idat(frame(n));
    parts.push(n === 0 ? chunk('IDAT', data) : chunk('fdAT', Buffer.concat([u32(sequence++), data])));
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

function still() {
  return Buffer.concat([SIGNATURE, IHDR, chunk('IDAT', idat(frame(0))), chunk('IEND', Buffer.alloc(0))]);
}

// ── GIF ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** The LZW codes of `indices` (the GIF flavour, minimum code size 2), packed into bytes. */
function lzw(indices) {
  const minimum = 2, clear = 1 << minimum, end = clear + 1;
  const bytes = [];
  let bits = 0, count = 0;
  const put = (code, size) => { bits |= code << count; count += size; while (count >= 8) { bytes.push(bits & 0xff); bits >>>= 8; count -= 8; } };
  let size = minimum + 1, next = end + 1;
  let dictionary = new Map();
  put(clear, size);
  let prefix = String(indices[0]);
  const codeOf = (key) => (key.includes(',') ? dictionary.get(key) : Number(key));
  for (let i = 1; i < indices.length; i++) {
    const key = `${prefix},${indices[i]}`;
    if (dictionary.has(key)) { prefix = key; continue; }
    put(codeOf(prefix), size);
    dictionary.set(key, next++);
    if (next > (1 << size) && size < 12) size++;
    if (next >= 4095) { put(clear, size); dictionary = new Map(); size = minimum + 1; next = end + 1; }
    prefix = String(indices[i]);
  }
  put(codeOf(prefix), size);
  put(end, size);
  if (count > 0) bytes.push(bits & 0xff);
  return Buffer.from(bytes);
}

function gif() {
  // The colour table: 0 transparent, then the frames' colours.
  const table4 = Buffer.from([0, 0, 0, ...COLORS[0], ...COLORS[1], ...COLORS[2]]);
  const parts = [Buffer.from('GIF89a', 'ascii'), Buffer.from([SIZE, 0, SIZE, 0, 0x81, 0, 0]), table4,
    // Looping for ever.
    Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'ascii'), Buffer.from([3, 1, 0, 0, 0])];
  for (let n = 0; n < 3; n++) {
    const pixels = frame(n);
    const indices = [];
    for (let i = 0; i < SIZE * SIZE; i++) indices.push(pixels[i * 4 + 3] === 0 ? 0 : n + 1);
    const data = lzw(indices);
    parts.push(Buffer.from([0x21, 0xf9, 4, 0x09, 10, 0, 0, 0]));
    parts.push(Buffer.from([0x2c, 0, 0, 0, 0, SIZE, 0, SIZE, 0, 0, 2]));
    for (let at = 0; at < data.length; at += 255) { const part = data.subarray(at, at + 255); parts.push(Buffer.from([part.length]), part); }
    parts.push(Buffer.from([0]));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'pulse.png'), apng());
fs.writeFileSync(path.join(out, 'flat.png'), still());
fs.writeFileSync(path.join(out, 'walk.gif'), gif());
