/**
 * Pure TypeScript ISO/IEC 18004 QR Code (Byte mode, ECC Level L, Versions 1..16)
 * SVG matrix encoder with zero external runtime dependencies.
 * Capacity reaches 589 UTF-8 bytes — plenty for rotating ATMP signed QR kiosk tokens (~290-330 bytes).
 */

interface QrVersionSpec {
  version: number;
  totalCodewords: number;
  remainderBits: number;
  alignmentCenters: number[];
  ecPerBlock: number;
  blocks: Array<[count: number, dataCodewords: number]>;
}

// ISO/IEC 18004 Table 9 Error Correction Level L (Versions 1..16)
const QR_VERSIONS_L: QrVersionSpec[] = [
  { version: 1, totalCodewords: 26, remainderBits: 0, alignmentCenters: [], ecPerBlock: 7, blocks: [[1, 19]] },
  { version: 2, totalCodewords: 44, remainderBits: 7, alignmentCenters: [6, 18], ecPerBlock: 10, blocks: [[1, 34]] },
  { version: 3, totalCodewords: 70, remainderBits: 7, alignmentCenters: [6, 22], ecPerBlock: 15, blocks: [[1, 55]] },
  { version: 4, totalCodewords: 100, remainderBits: 7, alignmentCenters: [6, 26], ecPerBlock: 20, blocks: [[1, 80]] },
  { version: 5, totalCodewords: 134, remainderBits: 7, alignmentCenters: [6, 30], ecPerBlock: 26, blocks: [[1, 108]] },
  { version: 6, totalCodewords: 172, remainderBits: 7, alignmentCenters: [6, 34], ecPerBlock: 18, blocks: [[2, 68]] },
  { version: 7, totalCodewords: 196, remainderBits: 0, alignmentCenters: [6, 22, 38], ecPerBlock: 20, blocks: [[2, 78]] },
  { version: 8, totalCodewords: 242, remainderBits: 0, alignmentCenters: [6, 24, 42], ecPerBlock: 24, blocks: [[2, 97]] },
  { version: 9, totalCodewords: 292, remainderBits: 0, alignmentCenters: [6, 26, 46], ecPerBlock: 30, blocks: [[2, 116]] },
  {
    version: 10,
    totalCodewords: 346,
    remainderBits: 0,
    alignmentCenters: [6, 28, 50],
    ecPerBlock: 18,
    blocks: [
      [2, 68],
      [2, 69],
    ],
  },
  { version: 11, totalCodewords: 404, remainderBits: 0, alignmentCenters: [6, 30, 54], ecPerBlock: 20, blocks: [[4, 81]] },
  {
    version: 12,
    totalCodewords: 466,
    remainderBits: 0,
    alignmentCenters: [6, 32, 58],
    ecPerBlock: 24,
    blocks: [
      [2, 92],
      [2, 93],
    ],
  },
  { version: 13, totalCodewords: 532, remainderBits: 0, alignmentCenters: [6, 34, 62], ecPerBlock: 26, blocks: [[4, 107]] },
  {
    version: 14,
    totalCodewords: 581,
    remainderBits: 3,
    alignmentCenters: [6, 26, 46, 66],
    ecPerBlock: 30,
    blocks: [
      [3, 115],
      [1, 116],
    ],
  },
  {
    version: 15,
    totalCodewords: 655,
    remainderBits: 3,
    alignmentCenters: [6, 26, 48, 70],
    ecPerBlock: 22,
    blocks: [
      [5, 87],
      [1, 88],
    ],
  },
  {
    version: 16,
    totalCodewords: 733,
    remainderBits: 3,
    alignmentCenters: [6, 26, 50, 74],
    ecPerBlock: 24,
    blocks: [
      [5, 98],
      [1, 99],
    ],
  },
];

// GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: number[], ecCount: number): number[] {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Array(data.length + ecCount).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      res[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return res.slice(data.length);
}

function buildDataCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const totalData = spec.blocks.reduce((sum, [cnt, dc]) => sum + cnt * dc, 0);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode 0100 = Byte
  pushBits(0b0100, 4);
  const countBits = spec.version <= 9 ? 8 : 16;
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = totalData * 8;
  const rem = maxBits - bits.length;
  for (let i = 0; i < Math.min(4, rem); i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  let padToggle = true;
  while (codewords.length < totalData) {
    codewords.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }
  return codewords;
}

function interleaveBlocks(dataCodewords: number[], spec: QrVersionSpec): number[] {
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const [count, dc] of spec.blocks) {
    for (let b = 0; b < count; b++) {
      const slice = dataCodewords.slice(offset, offset + dc);
      offset += dc;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
    }
  }
  const out: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  return out;
}

function bchFormatBits(ecLevelBits: number, maskId: number): number {
  const data = (ecLevelBits << 3) | maskId;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

function createEmptyMatrix(size: number): { modules: boolean[][]; reserved: boolean[][] } {
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  return { modules, reserved };
}

function placeFinder(modules: boolean[][], reserved: boolean[][], row: number, col: number) {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inSquare = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark =
        inSquare &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      modules[r][c] = dark;
      reserved[r][c] = true;
    }
  }
}

function placeAlignment(modules: boolean[][], reserved: boolean[][], cr: number, cc: number) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = cr + dr;
      const c = cc + dc;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[r][c] = dist === 2 || dist === 0;
      reserved[r][c] = true;
    }
  }
}

function writeFormatInfo(modules: boolean[][], reserved: boolean[][], formatBits: number) {
  const size = modules.length;
  for (let i = 0; i <= 5; i++) {
    const bit = ((formatBits >>> (14 - i)) & 1) === 1;
    modules[8][i] = bit;
    reserved[8][i] = true;
  }
  modules[8][7] = ((formatBits >>> 8) & 1) === 1;
  reserved[8][7] = true;
  modules[8][8] = ((formatBits >>> 7) & 1) === 1;
  reserved[8][8] = true;
  modules[7][8] = ((formatBits >>> 6) & 1) === 1;
  reserved[7][8] = true;
  for (let i = 9; i < 15; i++) {
    const bit = ((formatBits >>> (14 - i)) & 1) === 1;
    modules[14 - i][8] = bit;
    reserved[14 - i][8] = true;
  }

  for (let i = 0; i < 7; i++) {
    const bit = ((formatBits >>> (14 - i)) & 1) === 1;
    modules[size - 1 - i][8] = bit;
    reserved[size - 1 - i][8] = true;
  }
  for (let i = 7; i < 15; i++) {
    const bit = ((formatBits >>> (14 - i)) & 1) === 1;
    modules[8][size - 15 + i] = bit;
    reserved[8][size - 15 + i] = true;
  }
}

function writeVersionInfo(modules: boolean[][], reserved: boolean[][], version: number) {
  if (version < 7) return;
  const size = modules.length;
  const bits = bchVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const bit = ((bits >>> i) & 1) === 1;
    const row = Math.floor(i / 3);
    const col = size - 11 + (i % 3);
    modules[row][col] = bit;
    reserved[row][col] = true;
    modules[col][row] = bit;
    reserved[col][row] = true;
  }
}

function maskPredicate(maskId: number, r: number, c: number): boolean {
  switch (maskId) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(modules: boolean[][]): number {
  const n = modules.length;
  let score = 0;

  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (modules[r][c] === modules[r][c - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (modules[r][c] === modules[r - 1][c]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }

  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const b = modules[r][c];
      if (modules[r][c + 1] === b && modules[r + 1][c] === b && modules[r + 1][c + 1] === b) {
        score += 3;
      }
    }
  }

  const checkFinderLike = (line: boolean[]) => {
    let hits = 0;
    for (let i = 0; i <= line.length - 11; i++) {
      const p1 =
        line[i] &&
        !line[i + 1] &&
        line[i + 2] &&
        line[i + 3] &&
        line[i + 4] &&
        !line[i + 5] &&
        line[i + 6] &&
        !line[i + 7] &&
        !line[i + 8] &&
        !line[i + 9] &&
        !line[i + 10];
      const p2 =
        !line[i] &&
        !line[i + 1] &&
        !line[i + 2] &&
        !line[i + 3] &&
        line[i + 4] &&
        !line[i + 5] &&
        line[i + 6] &&
        line[i + 7] &&
        line[i + 8] &&
        !line[i + 9] &&
        line[i + 10];
      if (p1 || p2) hits++;
    }
    return hits * 40;
  };
  for (let r = 0; r < n; r++) score += checkFinderLike(modules[r]);
  for (let c = 0; c < n; c++) {
    const col = new Array<boolean>(n);
    for (let r = 0; r < n; r++) col[r] = modules[r][c];
    score += checkFinderLike(col);
  }

  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (n * n);
  const k = Math.min(Math.floor(Math.abs(Math.floor(pct / 5) * 5 - 50) / 5), Math.floor(Math.abs(Math.ceil(pct / 5) * 5 - 50) / 5));
  score += k * 10;
  return score;
}

export function encodeQrMatrix(text: string): { version: number; size: number; modules: boolean[][] } {
  const bytes = new TextEncoder().encode(text);
  const spec = QR_VERSIONS_L.find((v) => {
    const dataCap = v.blocks.reduce((sum, [cnt, dc]) => sum + cnt * dc, 0);
    const headerBytes = v.version <= 9 ? 2 : 3;
    return bytes.length + headerBytes <= dataCap;
  });
  if (!spec) {
    throw new Error(`QR payload (${bytes.length} bytes) exceeds maximum supported capacity (586 bytes).`);
  }

  const dataCw = buildDataCodewords(bytes, spec);
  const finalCw = interleaveBlocks(dataCw, spec);
  const bitStream: number[] = [];
  for (const cw of finalCw) {
    for (let i = 7; i >= 0; i--) bitStream.push((cw >>> i) & 1);
  }
  for (let i = 0; i < spec.remainderBits; i++) bitStream.push(0);

  const size = 17 + 4 * spec.version;
  const { modules: base, reserved } = createEmptyMatrix(size);

  placeFinder(base, reserved, 0, 0);
  placeFinder(base, reserved, 0, size - 7);
  placeFinder(base, reserved, size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    base[6][i] = dark;
    reserved[6][i] = true;
    base[i][6] = dark;
    reserved[i][6] = true;
  }

  base[4 * spec.version + 9][8] = true;
  reserved[4 * spec.version + 9][8] = true;

  for (const cr of spec.alignmentCenters) {
    for (const cc of spec.alignmentCenters) {
      const overlapsTopLeft = cr <= 8 && cc <= 8;
      const overlapsTopRight = cr <= 8 && cc >= size - 8;
      const overlapsBotLeft = cr >= size - 8 && cc <= 8;
      if (!overlapsTopLeft && !overlapsTopRight && !overlapsBotLeft) {
        placeAlignment(base, reserved, cr, cc);
      }
    }
  }

  // Reserve format regions first so data placement skips them
  writeFormatInfo(base, reserved, 0);
  writeVersionInfo(base, reserved, spec.version);

  // Place data bits in zigzag bottom-to-top, right-to-left
  let bitIdx = 0;
  let dirUp = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const row = dirUp ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!reserved[row][c]) {
          base[row][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] === 1 : false;
        }
      }
    }
    dirUp = !dirUp;
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = base;

  for (let mask = 0; mask < 8; mask++) {
    const trial = base.map((row) => row.slice());
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskPredicate(mask, r, c)) {
          trial[r][c] = !trial[r][c];
        }
      }
    }
    // Format EC Level L = 0b01
    writeFormatInfo(trial, reserved, bchFormatBits(0b01, mask));
    const score = penaltyScore(trial);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = trial;
    }
  }
  void bestMask;

  return { version: spec.version, size, modules: bestModules };
}

export function buildQrSvgMarkup(text: string, options?: { sizePx?: number; quietZone?: number }): string {
  const { size, modules } = encodeQrMatrix(text);
  const quiet = Math.max(2, options?.quietZone ?? 4);
  const viewBoxSize = size + quiet * 2;
  const sizePx = options?.sizePx ?? 240;
  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        path += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="Attendance QR Code">`,
    `<rect width="${viewBoxSize}" height="${viewBoxSize}" fill="#ffffff"/>`,
    `<path d="${path}" fill="#09090b"/>`,
    `</svg>`,
  ].join('');
}
