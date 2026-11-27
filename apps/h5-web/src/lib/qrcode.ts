/**
 * 轻量纯 TypeScript 二维码生成器（ISO/IEC 18004 Byte 模式，ECC-L，Version 1–10，最多支持 271 UTF-8 字节）。
 * 零外部依赖，在离线会场内网亦可实时生成可被手机相机识别的标准分享二维码 SVG。
 */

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

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      res[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return res.slice(data.length);
}

/**
 * Version 1–10 (ECC-L) 参数表：[总数据码字数, 块数, 每块纠错码字数, 对齐图形中心列表]
 * 若超过单块最大纠错支持，Version 6–10 按标准分块交织。
 */
type VersionSpec = Readonly<{
  version: number;
  totalCodewords: number;
  ecPerBlock: number;
  blocks: readonly [number, number][]; // [groupCount, dataCodewordsPerBlock]
  alignments: readonly number[];
}>;

const VERSIONS: readonly VersionSpec[] = [
  { version: 1, totalCodewords: 19, ecPerBlock: 7, blocks: [[1, 19]], alignments: [] },
  { version: 2, totalCodewords: 34, ecPerBlock: 10, blocks: [[1, 34]], alignments: [6, 18] },
  { version: 3, totalCodewords: 55, ecPerBlock: 15, blocks: [[1, 55]], alignments: [6, 22] },
  { version: 4, totalCodewords: 80, ecPerBlock: 20, blocks: [[1, 80]], alignments: [6, 26] },
  { version: 5, totalCodewords: 108, ecPerBlock: 26, blocks: [[1, 108]], alignments: [6, 30] },
  { version: 6, totalCodewords: 136, ecPerBlock: 18, blocks: [[2, 68]], alignments: [6, 34] },
  { version: 7, totalCodewords: 156, ecPerBlock: 20, blocks: [[2, 78]], alignments: [6, 22, 38] },
  { version: 8, totalCodewords: 194, ecPerBlock: 24, blocks: [[2, 97]], alignments: [6, 24, 42] },
  { version: 9, totalCodewords: 232, ecPerBlock: 30, blocks: [[2, 116]], alignments: [6, 26, 46] },
  { version: 10, totalCodewords: 274, ecPerBlock: 18, blocks: [[2, 68], [2, 69]], alignments: [6, 28, 50] },
];

function selectVersion(byteLen: number): VersionSpec {
  for (const spec of VERSIONS) {
    const countBits = spec.version >= 10 ? 16 : 8;
    const capacityBits = spec.totalCodewords * 8;
    if (4 + countBits + byteLen * 8 <= capacityBits) {
      return spec;
    }
  }
  return VERSIONS[VERSIONS.length - 1];
}

function encodeCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  const countBits = spec.version >= 10 ? 16 : 8;
  const maxBytes = Math.floor((spec.totalCodewords * 8 - 4 - countBits) / 8);
  const payload = bytes.slice(0, maxBytes);

  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, countBits);
  for (const b of payload) pushBits(b, 8);

  const totalBits = spec.totalCodewords * 8;
  pushBits(0, Math.min(4, totalBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.totalCodewords);
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    data[i / 8] = val;
  }
  let padToggle = 0;
  for (let i = bits.length / 8; i < spec.totalCodewords; i++) {
    data[i] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }

  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [groupCount, blockLen] of spec.blocks) {
    for (let g = 0; g < groupCount; g++) {
      const slice = data.slice(offset, offset + blockLen);
      offset += blockLen;
      dataBlocks.push(slice);
      eccBlocks.push(rsComputeEcc(slice, spec.ecPerBlock));
    }
  }

  const out: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map(b => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) if (i < block.length) out.push(block[i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of eccBlocks) out.push(block[i]);
  }
  return Uint8Array.from(out);
}

function buildMatrix(spec: VersionSpec, allBytes: Uint8Array): Uint8Array[] {
  const size = spec.version * 4 + 17;
  const mod: Uint8Array[] = Array.from({ length: size }, () => new Uint8Array(size));
  const reserved: Uint8Array[] = Array.from({ length: size }, () => new Uint8Array(size));

  const setFixed = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    mod[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };

  const drawFinder = (tr: number, tc: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark =
          inBox &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFixed(tr + r, tc + c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }

  for (const r of spec.alignments) {
    for (const c of spec.alignments) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFixed(r + dr, c + dc, dark);
        }
      }
    }
  }

  // 格式保留位 & 固定暗点
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }
  setFixed(4 * spec.version + 9, 8, true);

  if (spec.version >= 7) {
    let bits = spec.version;
    for (let i = 0; i < 12; i++) bits = (bits << 1) ^ ((bits >>> 11) * 0x1f25);
    const vInfo = (spec.version << 12) | (bits & 0xfff);
    for (let i = 0; i < 18; i++) {
      const dark = ((vInfo >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFixed(a, b, dark);
      setFixed(b, a, dark);
    }
  }

  // 之字形填充数据流 + Mask 0 (r + c) % 2 === 0（同时评估 8 种掩模取最低惩罚）
  const bits: number[] = [];
  for (const b of allBytes) {
    for (let i = 7; i >= 0; i--) bits.push((b >>> i) & 1);
  }

  const dataCoords: [number, number][] = [];
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let d = 0; d < 2; d++) {
        const c = right - d;
        if (!reserved[r][c]) {
          mod[r][c] = bitIdx < bits.length ? bits[bitIdx++] : 0;
          dataCoords.push([r, c]);
        }
      }
    }
    upward = !upward;
  }

  const maskFn = (maskId: number, r: number, c: number): boolean => {
    switch (maskId) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };

  const applyFormat = (grid: Uint8Array[], maskId: number) => {
    const data5 = (0b01 << 3) | maskId; // ECC Level L (01)
    let rem = data5;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fmt = ((data5 << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) grid[8][i] = (fmt >>> i) & 1;
    grid[8][7] = (fmt >>> 6) & 1;
    grid[8][8] = (fmt >>> 7) & 1;
    grid[7][8] = (fmt >>> 8) & 1;
    for (let i = 9; i < 15; i++) grid[14 - i][8] = (fmt >>> i) & 1;
    for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (fmt >>> i) & 1;
    for (let i = 8; i < 15; i++) grid[size - 15 + i][8] = (fmt >>> i) & 1;
  };

  const penalty = (grid: Uint8Array[]): number => {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
      }
    }
    return score;
  };

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid = mod;
  for (let m = 0; m < 8; m++) {
    const candidate = mod.map(row => row.slice());
    for (const [r, c] of dataCoords) {
      if (maskFn(m, r, c)) candidate[r][c] ^= 1;
    }
    applyFormat(candidate, m);
    const p = penalty(candidate);
    if (p < bestScore) {
      bestScore = p;
      bestMask = m;
      bestGrid = candidate;
    }
  }
  void bestMask;
  return bestGrid;
}

export function renderQrSvg(text: string, pixelSize = 156): { size: number; svg: string } {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const codewords = encodeCodewords(bytes, spec);
  const matrix = buildMatrix(spec, codewords);
  const cells = matrix.length;
  const quiet = 2;
  const view = cells + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      if (matrix[r][c] === 1) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges"><rect width="${view}" height="${view}" fill="#ffffff"/><path d="${paths.join("")}" fill="#0f172a"/></svg>`;
  return { size: cells, svg };
}
