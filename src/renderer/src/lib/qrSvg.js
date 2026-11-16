/**
 * Minimal zero-dependency QR Code generator (Version 5-M, SVG renderer).
 * Capacity: up to 84 bytes in Byte mode. Ideal for Invoix sync keys (~60 chars).
 */

const GF256 = new Uint8Array(512);
const GF256_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF256[i] = x;
    GF256[i + 255] = x;
    GF256_LOG[x] = i;
    x = (x << 1) ^ (x >= 128 ? 0x11d : 0);
  }
})();

function gfMul(x, y) {
  if (x === 0 || y === 0) return 0;
  return GF256[GF256_LOG[x] + GF256_LOG[y]];
}

function rsGeneratorPoly(numEcc) {
  let poly = [1];
  for (let i = 0; i < numEcc; i++) {
    const root = GF256[i];
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], root);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, numEcc) {
  const gen = rsGeneratorPoly(numEcc);
  const rem = new Array(numEcc).fill(0);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < numEcc - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[numEcc - 1] = gfMul(gen[numEcc], factor);
  }
  return rem;
}

const V5_SIZE = 37;
const V5_DATA_CODEWORDS = 86;
const V5_ECC_PER_BLOCK = 24;

export function generateQrMatrix(text) {
  const encoder = new TextEncoder();
  const utf8 = encoder.encode(text);
  if (utf8.length > 84) throw new Error('Text exceeds QR capacity (max 84 bytes)');

  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(utf8.length, 8); // Character count
  for (let i = 0; i < utf8.length; i++) pushBits(utf8[i], 8);

  const remBits = V5_DATA_CODEWORDS * 8 - bits.length;
  pushBits(0, Math.min(4, remBits));
  while (bits.length % 8 !== 0) bits.push(0);

  const pad = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < V5_DATA_CODEWORDS * 8) {
    pushBits(pad[padIdx % 2], 8);
    padIdx++;
  }

  const dataBytes = new Uint8Array(V5_DATA_CODEWORDS);
  for (let i = 0; i < V5_DATA_CODEWORDS; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    dataBytes[i] = b;
  }

  const b1Data = dataBytes.slice(0, 43);
  const b2Data = dataBytes.slice(43, 86);
  const b1Ecc = rsComputeEcc(b1Data, V5_ECC_PER_BLOCK);
  const b2Ecc = rsComputeEcc(b2Data, V5_ECC_PER_BLOCK);

  const finalCodewords = [];
  for (let i = 0; i < 43; i++) {
    finalCodewords.push(b1Data[i]);
    finalCodewords.push(b2Data[i]);
  }
  for (let i = 0; i < V5_ECC_PER_BLOCK; i++) {
    finalCodewords.push(b1Ecc[i]);
    finalCodewords.push(b2Ecc[i]);
  }

  const finalBits = [];
  for (const b of finalCodewords) {
    for (let i = 7; i >= 0; i--) finalBits.push((b >> i) & 1);
  }
  for (let i = 0; i < 7; i++) finalBits.push(0); // Version 5 remainder bits

  const size = V5_SIZE;
  const matrix = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, val, func = true) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      matrix[r][c] = val ? 1 : 0;
      if (func) isFunction[r][c] = 1;
    }
  };

  const drawFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const isCore = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const isBlack = isCore && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setModule(r0 + r, c0 + c, isBlack ? 1 : 0);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  const drawAlignment = (r0, c0) => {
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const isBlack = Math.max(Math.abs(r), Math.abs(c)) !== 1;
        setModule(r0 + r, c0 + c, isBlack ? 1 : 0);
      }
    }
  };
  drawAlignment(30, 30);

  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0 ? 1 : 0);
    setModule(i, 6, i % 2 === 0 ? 1 : 0);
  }

  setModule(size - 8, 8, 1);

  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { isFunction[8][i] = 1; isFunction[i][8] = 1; }
  }
  for (let i = 0; i < 8; i++) {
    isFunction[8][size - 1 - i] = 1;
    isFunction[size - 1 - i][8] = 1;
  }

  let bitIdx = 0;
  let dir = -1;
  let col = size - 1;
  while (col > 0) {
    if (col === 6) col--;
    const rowStart = dir === -1 ? size - 1 : 0;
    const rowEnd = dir === -1 ? -1 : size;
    for (let row = rowStart; row !== rowEnd; row += (dir === -1 ? -1 : 1)) {
      for (let c = 0; c < 2; c++) {
        const currCol = col - c;
        if (!isFunction[row][currCol]) {
          const bit = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
          matrix[row][currCol] = bit;
        }
      }
    }
    col -= 2;
    dir = -dir;
  }

  // Mask Pattern 0: (row + col) % 2 === 0
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunction[r][c]) {
        if ((r + c) % 2 === 0) matrix[r][c] ^= 1;
      }
    }
  }

  // Format bits for ECC M + Mask 0
  const formatBits = 0x5412;
  for (let i = 0; i < 15; i++) {
    const bit = (formatBits >> i) & 1;
    if (i < 6) setModule(8, i, bit);
    else if (i === 6) setModule(8, 7, bit);
    else if (i === 7) setModule(8, 8, bit);
    else if (i === 8) setModule(7, 8, bit);
    else setModule(14 - i, 8, bit);

    if (i < 8) setModule(size - 1 - i, 8, bit);
    else setModule(8, size - 15 + i, bit);
  }

  return matrix;
}

export function generateQrSvgPath(matrix, margin = 4, sizePx = 200) {
  const modCount = matrix.length + margin * 2;
  const cellSize = sizePx / modCount;
  let d = '';
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r][c] === 1) {
        const x = (c + margin) * cellSize;
        const y = (r + margin) * cellSize;
        d += `M${x.toFixed(2)},${y.toFixed(2)}h${cellSize.toFixed(2)}v${cellSize.toFixed(2)}h-${cellSize.toFixed(2)}z `;
      }
    }
  }
  return { d, sizePx, modCount, cellSize };
}
