// Procesamiento de imagen: detección de la hoja, enderezado (perspectiva), giro y filtros.
// Todo corre en el teléfono, sin librerías externas.

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

const ctx2d = c => c.getContext('2d', { willReadFrequently: true });

// Carga un Blob/File de imagen en un canvas, respetando la orientación de la foto.
export function blobToCanvas(blob, maxDim = 2600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const c = makeCanvas(img.naturalWidth * s, img.naturalHeight * s);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')); };
    img.src = url;
  });
}

export function canvasToBlob(canvas, quality = 0.88, type = 'image/jpeg') {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen'))), type, quality));
}

export function scaleCanvas(src, maxDim) {
  const s = Math.min(1, maxDim / Math.max(src.width, src.height));
  if (s === 1) return src;
  const c = makeCanvas(src.width * s, src.height * s);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export const fullQuad = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];

// ---------- Detección de la hoja ----------

function otsu(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += src[y * w + xx]; n++; } }
      tmp[y * w + x] = s / n;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++; } }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

function convexHull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

const polyArea = q => {
  let a = 0;
  for (let i = 0; i < q.length; i++) { const p = q[i], n = q[(i + 1) % q.length]; a += p[0] * n[1] - n[0] * p[1]; }
  return Math.abs(a) / 2;
};

// Cuadrilátero de mayor área con vértices tomados del contorno convexo.
function maxQuad(hull) {
  let pts = hull;
  if (pts.length > 36) {
    const step = pts.length / 36;
    pts = Array.from({ length: 36 }, (_, i) => hull[Math.floor(i * step)]);
  }
  const n = pts.length;
  if (n < 4) return null;
  let best = 0, bestQ = null;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
    const q = [pts[a], pts[b], pts[c], pts[d]];
    const ar = polyArea(q);
    if (ar > best) { best = ar; bestQ = q; }
  }
  return bestQ;
}

// Ordena: arriba-izq, arriba-der, abajo-der, abajo-izq.
export function orderQuad(q) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let start = 0, min = Infinity;
  sorted.forEach((p, i) => { if (p[0] + p[1] < min) { min = p[0] + p[1]; start = i; } });
  return [0, 1, 2, 3].map(i => sorted[(start + i) % 4]);
}

// Detecta la hoja en la imagen (canvas o video). Devuelve 4 esquinas en coordenadas
// de la imagen original, o null si no encuentra una hoja clara.
const detectCanvas = makeCanvas(1, 1);
export function detectQuad(source, srcW, srcH) {
  const W = srcW || source.width, H = srcH || source.height;
  const s = 280 / Math.max(W, H);
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  detectCanvas.width = w; detectCanvas.height = h;
  const g = ctx2d(detectCanvas);
  g.drawImage(source, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11);
  const blur = boxBlur(gray, w, h, 2);
  const t = otsu(blur);

  // Componente brillante más grande (la hoja suele ser más clara que el fondo).
  const label = new Int32Array(w * h).fill(-1);
  let bestId = -1, bestSize = 0;
  const stack = [];
  let id = 0;
  for (let i = 0; i < w * h; i++) {
    if (label[i] !== -1 || blur[i] <= t) continue;
    let size = 0;
    stack.push(i); label[i] = id;
    while (stack.length) {
      const p = stack.pop(); size++;
      const x = p % w, y = (p - x) / w;
      if (x > 0 && label[p - 1] === -1 && blur[p - 1] > t) { label[p - 1] = id; stack.push(p - 1); }
      if (x < w - 1 && label[p + 1] === -1 && blur[p + 1] > t) { label[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && label[p - w] === -1 && blur[p - w] > t) { label[p - w] = id; stack.push(p - w); }
      if (y < h - 1 && label[p + w] === -1 && blur[p + w] > t) { label[p + w] = id; stack.push(p + w); }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  if (bestId < 0 || bestSize < 0.12 * w * h) return null;

  // Extremos de cada renglón del componente → contorno convexo.
  const pts = [];
  for (let y = 0; y < h; y++) {
    let minX = -1, maxX = -1;
    for (let x = 0; x < w; x++) if (label[y * w + x] === bestId) { if (minX < 0) minX = x; maxX = x; }
    if (minX >= 0) { pts.push([minX, y]); if (maxX !== minX) pts.push([maxX + 1, y]); }
  }
  const hull = convexHull(pts);
  const q = maxQuad(hull);
  if (!q) return null;
  const area = polyArea(q);
  if (area < 0.12 * w * h || area > 0.985 * w * h) return null;
  // Una hoja ocupa casi todo su contorno; si no, no es confiable.
  if (bestSize / area < 0.8) return null;
  return orderQuad(q.map(p => [Math.min(W, Math.max(0, p[0] / s)), Math.min(H, Math.max(0, p[1] / s))]));
}

export function defaultQuad(w, h) {
  const mx = w * 0.06, my = h * 0.06;
  return [[mx, my], [w - mx, my], [w - mx, h - my], [mx, h - my]];
}

// ---------- Enderezado de perspectiva ----------

function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let max = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[max][i])) max = r;
    [A[i], A[max]] = [A[max], A[i]]; [b[i], b[max]] = [b[max], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}

// Matriz que lleva puntos del rectángulo destino a la foto original.
function homography(from, to) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return solve(A, b);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function warp(src, quad, maxOut = 2400) {
  const [tl, tr, br, bl] = quad;
  let ow = Math.max(dist(tl, tr), dist(bl, br));
  let oh = Math.max(dist(tl, bl), dist(tr, br));
  const s = Math.min(1, maxOut / Math.max(ow, oh));
  ow = Math.max(1, Math.round(ow * s)); oh = Math.max(1, Math.round(oh * s));
  const H = homography([[0, 0], [ow, 0], [ow, oh], [0, oh]], quad);
  const sw = src.width, sh = src.height;
  const sd = ctx2d(src).getImageData(0, 0, sw, sh).data;
  const out = makeCanvas(ow, oh);
  const og = ctx2d(out);
  const img = og.createImageData(ow, oh);
  const od = img.data;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const den = H[6] * X + H[7] * Y + 1;
      let u = (H[0] * X + H[1] * Y + H[2]) / den - 0.5;
      let v = (H[3] * X + H[4] * Y + H[5]) / den - 0.5;
      if (u < 0) u = 0; else if (u > sw - 1) u = sw - 1;
      if (v < 0) v = 0; else if (v > sh - 1) v = sh - 1;
      const x0 = u | 0, y0 = v | 0, x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
      const fx = u - x0, fy = v - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const o = (y * ow + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const bot = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        od[o + c] = top + (bot - top) * fy;
      }
      od[o + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  return out;
}

export function rotateCanvas(src, quarterTurns) {
  const r = ((quarterTurns % 4) + 4) % 4;
  if (!r) return src;
  const swap = r % 2 === 1;
  const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.rotate(r * Math.PI / 2);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

// ---------- Filtros ----------

export const FILTERS = [
  { id: 'original', name: 'Original' },
  { id: 'enhance', name: 'Mejorado' },
  { id: 'gray', name: 'Grises' },
  { id: 'bw', name: 'Blanco y negro' },
];

// Estima el color del papel en cada zona (iluminación) para quitar sombras.
function backgroundGrid(d, W, H) {
  const b = Math.max(8, Math.round(Math.max(W, H) / 120));
  const gw = Math.ceil(W / b), gh = Math.ceil(H / b);
  const grid = [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)];
  const cnt = new Float32Array(gw * gh);
  for (let y = 0; y < H; y++) {
    const gy = (y / b) | 0;
    for (let x = 0; x < W; x++) {
      const gi = gy * gw + ((x / b) | 0), i = (y * W + x) * 4;
      grid[0][gi] += d[i]; grid[1][gi] += d[i + 1]; grid[2][gi] += d[i + 2]; cnt[gi]++;
    }
  }
  for (let c = 0; c < 3; c++) for (let i = 0; i < cnt.length; i++) grid[c][i] /= cnt[i];
  // Máximo local: borra la influencia del texto (oscuro) en el fondo.
  const dilate = (arr, r) => {
    const out = new Float32Array(arr.length);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let m = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= gh) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= gw) continue;
          const v = arr[yy * gw + xx]; if (v > m) m = v;
        }
      }
      out[y * gw + x] = m;
    }
    return out;
  };
  const smooth = (arr, r) => {
    const out = new Float32Array(arr.length);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let s = 0, n = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= gh) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= gw) continue;
          s += arr[yy * gw + xx]; n++;
        }
      }
      out[y * gw + x] = s / n;
    }
    return out;
  };
  for (let c = 0; c < 3; c++) grid[c] = smooth(dilate(grid[c], 2), 2);
  return { grid, gw, gh, b };
}

export function applyFilter(src, filter) {
  if (!filter || filter === 'original') return src;
  const W = src.width, H = src.height;
  const out = makeCanvas(W, H);
  const og = ctx2d(out);
  og.drawImage(src, 0, 0);
  const img = og.getImageData(0, 0, W, H);
  const d = img.data;

  if (filter === 'gray') {
    // Escala de grises con niveles automáticos.
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) | 0;
      d[i] = l; hist[l]++;
    }
    const total = W * H;
    let lo = 0, hi = 255, acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > total * 0.01) { lo = i; break; } }
    acc = 0;
    for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > total * 0.01) { hi = i; break; } }
    const k = 255 / Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i] - lo) * k;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    og.putImageData(img, 0, 0);
    return out;
  }

  const { grid, gw, gh, b } = backgroundGrid(d, W, H);
  const bw = filter === 'bw';
  for (let y = 0; y < H; y++) {
    let gyf = (y + 0.5) / b - 0.5; if (gyf < 0) gyf = 0; if (gyf > gh - 1) gyf = gh - 1;
    const gy0 = gyf | 0, gy1 = Math.min(gy0 + 1, gh - 1), fy = gyf - gy0;
    for (let x = 0; x < W; x++) {
      let gxf = (x + 0.5) / b - 0.5; if (gxf < 0) gxf = 0; if (gxf > gw - 1) gxf = gw - 1;
      const gx0 = gxf | 0, gx1 = Math.min(gx0 + 1, gw - 1), fx = gxf - gx0;
      const i = (y * W + x) * 4;
      const a = gy0 * gw + gx0, bb = gy0 * gw + gx1, c = gy1 * gw + gx0, e = gy1 * gw + gx1;
      const n = [0, 0, 0];
      for (let ch = 0; ch < 3; ch++) {
        const G = grid[ch];
        const bg = (G[a] * (1 - fx) + G[bb] * fx) * (1 - fy) + (G[c] * (1 - fx) + G[e] * fx) * fy;
        let v = d[i + ch] / Math.max(bg, 20);
        if (v > 1) v = 1;
        n[ch] = v;
      }
      if (bw) {
        const l = n[0] * 0.3 + n[1] * 0.59 + n[2] * 0.11;
        const v = l < 0.74 ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = v;
      } else {
        for (let ch = 0; ch < 3; ch++) {
          let v = (n[ch] - 0.12) / 0.8;
          if (v < 0) v = 0; else if (v > 1) v = 1;
          d[i + ch] = Math.pow(v, 1.7) * 255;
        }
      }
    }
  }
  og.putImageData(img, 0, 0);
  return out;
}
