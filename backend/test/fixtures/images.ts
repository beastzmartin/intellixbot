/**
 * Generated test images (no real photos): a valid PNG with a text metadata chunk, a JPEG header with an EXIF
 * segment and a frame header, and a WebP with an EXIF chunk. Dimensions are whatever the caller asks for, so a
 * "decompression bomb" can be described in a few bytes without ever creating its pixels.
 */
import * as zlib from 'zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A real, decodable grey PNG; `pixels: false` writes only the header (for huge declared sizes). */
export function png(width = 32, height = 32, opts: { text?: string; seed?: number; pixels?: boolean } = {}): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (opts.text) parts.push(chunk('tEXt', Buffer.from(`Comment\0${opts.text}`, 'latin1')));
  if (opts.pixels !== false) {
    const raw = Buffer.alloc((width + 1) * height, (opts.seed ?? 128) & 0xff);
    for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0; // filter byte
    parts.push(chunk('IDAT', zlib.deflateSync(raw)));
  } else parts.push(chunk('IDAT', zlib.deflateSync(Buffer.alloc(1))));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** A JPEG header: SOI, APP0 (JFIF), APP1 (EXIF with a fake GPS string), SOF0 with the given size, SOS, EOI. */
export function jpeg(width = 64, height = 48, exif = 'GPS 12.97N 77.59E'): Buffer {
  const seg = (marker: number, data: Buffer) => {
    const h = Buffer.alloc(4);
    h[0] = 0xff;
    h[1] = marker;
    h.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([h, data]);
  };
  const sof = Buffer.alloc(15);
  sof[0] = 8;
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  sof[5] = 3;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(0xe1, Buffer.from(`Exif\0\0${exif}`, 'latin1')),
    seg(0xc0, sof),
    seg(0xda, Buffer.from([0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00])),
    Buffer.from([0x12, 0x34, 0x56, 0xff, 0xd9]),
  ]);
}

/** A WebP (VP8X) with an EXIF chunk. */
export function webp(width = 40, height = 30, exif = 'camera serial 123'): Buffer {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x08; // EXIF flag
  vp8x.writeUIntLE(width - 1, 4, 3);
  vp8x.writeUIntLE(height - 1, 7, 3);
  const c = (type: string, data: Buffer) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, 'latin1');
    h.writeUInt32LE(data.length, 4);
    return Buffer.concat([h, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const body = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    c('VP8X', vp8x),
    c('VP8L', Buffer.from([0x2f, 0, 0, 0, 0])),
    c('EXIF', Buffer.from(exif, 'latin1')),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
