/**
 * Port of web-frontend/src/lib/auth/qr.ts (byte mode, error correction M,
 * versions 1-10) so the authenticator secret is drawn on this device and never
 * sent to an image service. Keep the two in step; tests compare their output.
 */
/* eslint-disable no-bitwise */
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGN: number[][] = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

function rawModules(v: number): number {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (v >= 7) {r -= 36;}
  }
  return r;
}

function mul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree: number): number[] {
  const r = Array<number>(degree).fill(0);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      r[j] = mul(r[j] as number, root);
      if (j + 1 < degree) {r[j] = (r[j] as number) ^ (r[j + 1] as number);}
    }
    root = mul(root, 2);
  }
  return r;
}

function rsRemainder(data: number[], div: number[]): number[] {
  const r = div.map(() => 0);
  for (const b of data) {
    const f = b ^ (r.shift() as number);
    r.push(0);
    div.forEach((c, i) => (r[i] = (r[i] as number) ^ mul(c, f)));
  }
  return r;
}

export function qrMatrix(text: string): boolean[][] {
  // otpauth URLs are ASCII (encodeURIComponent), so no TextEncoder is needed on Hermes.
  const bytes = Array.from(text, c => c.charCodeAt(0) & 0xff);
  let v = 1;
  const capacity = (ver: number) => Math.floor(rawModules(ver) / 8) - (ECC_PER_BLOCK[ver] as number) * (BLOCKS[ver] as number);
  for (; v <= 10; v++) {
    const bits = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
    if (bits <= capacity(v) * 8) {break;}
  }
  if (v > 10) {throw new Error('Text too long for QR');}

  // Data codewords
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {bits.push((val >>> i) & 1);}
  };
  push(4, 4);
  push(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach((b) => push(b, 8));
  const cap = capacity(v) * 8;
  push(0, Math.min(4, cap - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) {push(pad, 8);}
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {data.push(parseInt(bits.slice(i, i + 8).join(''), 2));}

  // Error correction & interleaving
  const numBlocks = BLOCKS[v] as number;
  const ecc = ECC_PER_BLOCK[v] as number;
  const rawCw = Math.floor(rawModules(v) / 8);
  const shortCount = numBlocks - (rawCw % numBlocks);
  const shortLen = Math.floor(rawCw / numBlocks);
  const div = rsDivisor(ecc);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - ecc + (i < shortCount ? 0 : 1));
    k += dat.length;
    const rem = rsRemainder(dat, div);
    if (i < shortCount) {dat.push(0);}
    blocks.push(dat.concat(rem));
  }
  const out: number[] = [];
  for (let i = 0; i < (blocks[0] as number[]).length; i++) {
    blocks.forEach((b, j) => {
      if (i !== shortLen - ecc || j >= shortCount) {out.push(b[i] as number);}
    });
  }

  // Matrix
  const size = v * 4 + 17;
  const m = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fn = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) {return;}
    (m[y] as boolean[])[x] = dark;
    (fn[y] as boolean[])[x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as Array<[number, number]>) {
    for (let dy = -4; dy <= 4; dy++)
      {for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }}
  }
  const al: number[] = ALIGN[v] as number[];
  al.forEach((ax, i) =>
    al.forEach((ay, j) => {
      const corner = (i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0);
      if (corner) {return;}
      for (let dy = -2; dy <= 2; dy++)
        {for (let dx = -2; dx <= 2; dx++) {set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);}}
    }),
  );
  const format = (mask: number) => {
    const d = (0 << 3) | mask; // level M = 0b00
    let rem = d;
    for (let i = 0; i < 10; i++) {rem = (rem << 1) ^ ((rem >>> 9) * 0x537);}
    const f = ((d << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((f >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) {set(8, i, bit(i));}
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) {set(14 - i, 8, bit(i));}
    for (let i = 0; i < 8; i++) {set(size - 1 - i, 8, bit(i));}
    for (let i = 8; i < 15; i++) {set(8, size - 15 + i, bit(i));}
    set(8, size - 8, true);
  };
  format(0);
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) {rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);}
    const b = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((b >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const c = Math.floor(i / 3);
      set(a, c, dark);
      set(c, a, dark);
    }
  }
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {right = 5;}
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!(fn[y] as boolean[])[x] && i < out.length * 8) {
          (m[y] as boolean[])[x] = (((out[i >>> 3] as number) >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
  // Mask 0 is always valid; scanners read any mask, so penalty optimisation is unnecessary here.
  for (let y = 0; y < size; y++)
    {for (let x = 0; x < size; x++) {if (!(fn[y] as boolean[])[x] && (x + y) % 2 === 0) {(m[y] as boolean[])[x] = !(m[y] as boolean[])[x];}}}
  return m;
}

