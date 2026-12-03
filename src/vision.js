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
export function blobToCanvas(blob, maxDim = 3600) {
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

const detectCanvas = makeCanvas(1, 1);

// Detecta la hoja en la imagen (canvas o video). Devuelve 4 esquinas en coordenadas
// de la imagen original, o null si no encuentra una hoja clara.
// 1) Busca las orillas rectas de la hoja (funciona en fondos claros y con cuadernos).
// 2) Si no encuentra orillas claras, usa el método por brillo (hoja clara sobre fondo oscuro).
// 3) Afina cada orilla en una imagen más grande para que el recorte quede justo en la hoja.
//    En la vista en vivo se pasa refine = false (va rápido; se afina al tomar la foto).
export function detectQuad(source, srcW, srcH, refine = true) {
  const W = srcW || source.width, H = srcH || source.height;
  const q = detectByLines(source, W, H) || detectByBrightness(source, W, H);
  return q && refine ? refineQuad(source, W, H, q) : q;
}

const refineCanvas = makeCanvas(1, 1);

// La detección trabaja en una imagen de 480 px: en una foto de 4000 px cada punto vale ~8 px
// y el ángulo va de 1 en 1 grado, así que la orilla puede quedar corrida y se cuela la mesa.
// Aquí, en una imagen de hasta 1600 px, se busca en ~48 puntos de cada lado el cambio de tono
// más fuerte (papel → fondo) a lo largo de la perpendicular, y se ajusta una recta a esos
// puntos descartando los que no siguen la recta (un dedo, una sombra, un renglón).
export function refineQuad(source, W, H, quad) {
  const s = Math.min(1, 1600 / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  refineCanvas.width = w; refineCanvas.height = h;
  const g = ctx2d(refineCanvas);
  g.drawImage(source, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray0 = new Float32Array(w * h);
  for (let i = 0, j = 0; i < gray0.length; i++, j += 4) gray0[i] = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
  const gray = boxBlur(gray0, w, h, 1);
  const at = (x, y) => {
    if (x < 0 || y < 0 || x > w - 1.001 || y > h - 1.001) return NaN;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (gray[i] * (1 - fx) + gray[i + 1] * fx) * (1 - fy) + (gray[i + w] * (1 - fx) + gray[i + w + 1] * fx) * fy;
  };
  const q = quad.map(p => [p[0] * s, p[1] * s]);
  const cx = q.reduce((a, p) => a + p[0], 0) / 4, cy = q.reduce((a, p) => a + p[1], 0) / 4;
  const R = Math.max(8, Math.round(0.018 * Math.max(w, h)));
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const A = q[k], B = q[(k + 1) % 4];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const dx = (B[0] - A[0]) / len, dy = (B[1] - A[1]) / len;
    let nx = -dy, ny = dx; // normal hacia afuera de la hoja
    if (nx * ((A[0] + B[0]) / 2 - cx) + ny * ((A[1] + B[1]) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
    const pts = { 1: [], [-1]: [] }, strength = { 1: 0, [-1]: 0 };
    for (let t = 0.06; t <= 0.94; t += 0.88 / 47) {
      const px = A[0] + (B[0] - A[0]) * t, py = A[1] + (B[1] - A[1]) * t;
      // Perfil a lo largo de la normal: escalón medido entre 2 px adentro y 2 px afuera.
      const prof = [];
      for (let o = -R - 2; o <= R + 2; o++) prof.push(at(px + nx * o, py + ny * o));
      for (const sign of [1, -1]) {
        let bo = 0, bv = 0;
        for (let o = -R; o <= R; o++) {
          const i = o + R + 2;
          const v = (prof[i - 2] - prof[i + 2]) * sign; // sign 1: papel más claro que el fondo
          if (v > bv) { bv = v; bo = o; }
        }
        if (bv >= 8) {
          // Afinado a fracción de punto con una parábola sobre los vecinos.
          const i = bo + R + 2;
          const v0 = (prof[i - 3] - prof[i + 1]) * sign, v2 = (prof[i - 1] - prof[i + 3]) * sign;
          const den = v0 - 2 * bv + v2;
          const off = den < 0 && Number.isFinite(v0 + v2) ? Math.max(-0.5, Math.min(0.5, 0.5 * (v0 - v2) / den)) : 0;
          pts[sign].push([px + nx * (bo + off), py + ny * (bo + off)]);
          strength[sign] += bv;
        }
      }
    }
    const sign = strength[1] >= strength[-1] ? 1 : -1;
    lines.push(fitLine(pts[sign], [A, B], R));
  }
  const out = [];
  for (let k = 0; k < 4; k++) {
    const L1 = lines[(k + 3) % 4], L2 = lines[k];
    const p = L1 && L2 ? meetLines(L1, L2) : null;
    // Si no hay recta afinada o la esquina se fue lejos, se queda la esquina original.
    out.push(p && Math.hypot(p[0] - q[k][0], p[1] - q[k][1]) < 2.5 * R ? p : q[k]);
  }
  return out.map(p => [Math.min(W, Math.max(0, p[0] / s)), Math.min(H, Math.max(0, p[1] / s))]);
}

// Recta por mínimos cuadrados totales, descartando los puntos que se alejan (2 pasadas).
// Pide puntos en al menos el 40 % del lado; si no, la orilla no es confiable.
function fitLine(pts, [A, B], R) {
  if (pts.length < 19) return null;
  let use = pts;
  let line = null;
  for (let it = 0; it < 3; it++) {
    if (use.length < 12) return null;
    let mx = 0, my = 0;
    for (const p of use) { mx += p[0]; my += p[1]; }
    mx /= use.length; my /= use.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const p of use) { const x = p[0] - mx, y = p[1] - my; sxx += x * x; sxy += x * y; syy += y * y; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); // dirección de la recta
    const nx = -Math.sin(th), ny = Math.cos(th);
    line = { nx, ny, c: nx * mx + ny * my };
    const res = pts.map(p => Math.abs(p[0] * nx + p[1] * ny - line.c));
    const sorted = [...res].sort((a, b) => a - b);
    const tol = Math.max(1.2, 2.5 * sorted[Math.floor(sorted.length / 2)]);
    use = pts.filter((_, i) => res[i] <= tol);
  }
  if (use.length < 0.4 * 48) return null;
  // La recta nueva debe seguir cerca de la original (misma orilla, no un renglón de adentro).
  for (const P of [A, B]) if (Math.abs(P[0] * line.nx + P[1] * line.ny - line.c) > 2 * R) return null;
  return line;
}

function meetLines(a, b) {
  const det = a.nx * b.ny - a.ny * b.nx;
  if (Math.abs(det) < 1e-6) return null;
  return [(a.c * b.ny - b.c * a.ny) / det, (a.nx * b.c - b.nx * a.c) / det];
}

function grayOf(source, W, H, maxSide) {
  const s = maxSide / Math.max(W, H);
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  detectCanvas.width = w; detectCanvas.height = h;
  const g = ctx2d(detectCanvas);
  g.drawImage(source, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11);
  return { gray, w, h, s };
}

// Orillas (tipo Canny): gradiente, adelgazado y umbral con histéresis.
function edgeMap(gray, w, h) {
  const b = boxBlur(boxBlur(gray, w, h, 1), w, h, 1);
  const n = w * h;
  const mag = new Float32Array(n), ang = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = -b[i - w - 1] - 2 * b[i - 1] - b[i + w - 1] + b[i - w + 1] + 2 * b[i + 1] + b[i + w + 1];
    const gy = -b[i - w - 1] - 2 * b[i - w] - b[i - w + 1] + b[i + w - 1] + 2 * b[i + w] + b[i + w + 1];
    mag[i] = Math.hypot(gx, gy);
    let a = Math.atan2(gy, gx) * 180 / Math.PI; // dirección normal a la orilla
    if (a < 0) a += 180;
    ang[i] = Math.round(a) % 180;
  }
  // Adelgazar: solo máximos locales en la dirección del gradiente.
  const thin = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, m = mag[i];
    if (m < 4) continue;
    const a = ang[i];
    let o;
    if (a < 22.5 || a >= 157.5) o = 1; else if (a < 67.5) o = w + 1; else if (a < 112.5) o = w; else o = w - 1;
    if (m >= mag[i + o] && m >= mag[i - o]) thin[i] = m;
  }
  // Umbral adaptativo según la imagen.
  const vals = [];
  for (let i = 0; i < n; i += 3) if (thin[i] > 0) vals.push(thin[i]);
  vals.sort((a, c) => a - c);
  // Las letras dan orillas muy fuertes; el borde de una hoja sobre fondo claro es suave,
  // así que el umbral no debe subir demasiado.
  const hi = Math.max(18, Math.min(60, vals.length ? vals[Math.floor(vals.length * 0.8)] : 40));
  const lo = hi * 0.5;
  const edge = new Uint8Array(n);
  const stack = [];
  const offs = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
  for (let i = 0; i < n; i++) if (thin[i] >= hi && !edge[i]) {
    edge[i] = 1; stack.push(i);
    while (stack.length) {
      const p = stack.pop();
      for (const o of offs) {
        const q = p + o;
        if (q > 0 && q < n && !edge[q] && thin[q] >= lo) { edge[q] = 1; stack.push(q); }
      }
    }
  }
  return { edge, ang, b };
}

function detectByLines(source, W, H) {
  const { gray, w, h, s } = grayOf(source, W, H, 480);
  const { edge, ang, b: blur } = edgeMap(gray, w, h);
  const diag = Math.ceil(Math.hypot(w, h));
  const R = diag * 2 + 1, T = 180;
  const acc = new Int32Array(T * R);
  const cos = new Float32Array(T), sin = new Float32Array(T);
  for (let t = 0; t < T; t++) { cos[t] = Math.cos(t * Math.PI / 180); sin[t] = Math.sin(t * Math.PI / 180); }
  // Transformada de Hough: cada orilla vota solo en ángulos cercanos a su orientación.
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    if (!edge[i]) continue;
    const a = ang[i];
    for (let k = -8; k <= 8; k++) {
      const t = (a + k + 180) % 180;
      acc[t * R + Math.round(x * cos[t] + y * sin[t]) + diag]++;
    }
  }
  const minVotes = Math.max(14, Math.round(0.1 * Math.min(w, h)));
  const peaks = [];
  for (let t = 0; t < T; t++) for (let r = 0; r < R; r++) {
    const v = acc[t * R + r];
    if (v < minVotes) continue;
    let isMax = true;
    for (let dt = -3; dt <= 3 && isMax; dt++) {
      const tt = t + dt; if (tt < 0 || tt >= T) continue;
      for (let dr = -5; dr <= 5; dr++) {
        const rr = r + dr; if (rr < 0 || rr >= R || (!dt && !dr)) continue;
        const u = acc[tt * R + rr];
        if (u > v || (u === v && (dt < 0 || (dt === 0 && dr < 0)))) { isMax = false; break; }
      }
    }
    if (isMax) peaks.push({ t, r: r - diag, v });
  }
  peaks.sort((a, b) => b.v - a.v);
  // Se eligen por separado las mejores líneas horizontales y verticales
  // (los renglones de texto no deben acaparar todas las candidatas).
  // Una orilla de hoja separa dos tonos distintos (papel / mesa, o hoja / lomo del cuaderno).
  // Un renglón de texto o una raya del cuaderno tiene papel de los dos lados: se descarta.
  const stepLen = l => {
    const ct = cos[l.t], st = sin[l.t];
    let cnt = 0;
    for (let u = -diag; u <= diag; u += 2) {
      const x = l.r * ct - u * st, y = l.r * st + u * ct;
      const x1 = Math.round(x + 5 * ct), y1 = Math.round(y + 5 * st), x2 = Math.round(x - 5 * ct), y2 = Math.round(y - 5 * st);
      if (x1 < 0 || x2 < 0 || y1 < 0 || y2 < 0 || x1 >= w || x2 >= w || y1 >= h || y2 >= h) continue;
      if (Math.abs(blur[y1 * w + x1] - blur[y2 * w + x2]) >= 5) cnt += 2;
    }
    return cnt;
  };
  const minStep = Math.max(10, 0.08 * Math.min(w, h));
  // Dos líneas casi iguales (incluye las verticales que dan la vuelta entre 179° y 0°).
  const norm = l => (l.t >= 140 ? [l.t - 180, -l.r] : [l.t, l.r]);
  const same = (a, b, dt, dr) => { const [ta, ra] = norm(a), [tb, rb] = norm(b); return Math.abs(ta - tb) < dt && Math.abs(ra - rb) < dr; };
  const pick = (test, max) => {
    const cand = [];
    for (const p of peaks) {
      if (cand.length >= 80) break;
      if (!test(p.t)) continue;
      if (cand.some(l => same(l, p, 5, 8))) continue;
      cand.push(p);
    }
    for (const l of cand) l.step = stepLen(l);
    const out = [];
    for (const l of cand.filter(c => c.step >= minStep).sort((a, c) => c.step - a.step)) {
      if (out.length >= max) break;
      if (out.some(o => same(o, l, 6, 12))) continue; // sombras dobles de una misma orilla
      out.push(l);
    }
    return out;
  };
  const hz = pick(t => t >= 50 && t <= 130, 20);
  const vt = pick(t => t <= 40 || t >= 140, 20);

  // Orillas tenues (hoja blanca sobre tela o mesa blanca): búsqueda fina por un cambio de
  // tono pequeño pero constante a lo largo de la línea, siempre en el mismo sentido.
  // Se hace a media resolución y cada 2 grados (era lo más lento de la detección en vivo);
  // la posición exacta la da después refineQuad.
  const w2 = w >> 1, h2 = h >> 1;
  const half = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    const i = 2 * y * w + 2 * x;
    half[y * w2 + x] = (blur[i] + blur[i + 1] + blur[i + w] + blur[i + w + 1]) / 4;
  }
  const diag2 = Math.ceil(Math.hypot(w2, h2)), R2 = 2 * diag2 + 1;
  const weakScan = (angles, out) => {
    const found = [];
    for (const t of angles) {
      const ct = cos[t], st = sin[t];
      const prof = new Float32Array(R2), sgn = new Int8Array(R2);
      // Solo las posiciones y tramos de línea que caen dentro de la foto.
      const rs = [0, w2 * ct, h2 * st, w2 * ct + h2 * st];
      const r0 = Math.max(-diag2, Math.floor(Math.min(...rs))), r1 = Math.min(diag2, Math.ceil(Math.max(...rs)));
      const us = [0, -w2 * st, h2 * ct, -w2 * st + h2 * ct];
      const u0 = Math.max(-diag2, Math.floor(Math.min(...us))), u1 = Math.min(diag2, Math.ceil(Math.max(...us)));
      for (let r = r0; r <= r1; r++) {
        let pos = 0, neg = 0;
        for (let u = u0; u <= u1; u += 2) {
          const x = r * ct - u * st, y = r * st + u * ct;
          const x1 = Math.round(x + 2 * ct), y1 = Math.round(y + 2 * st), x2 = Math.round(x - 2 * ct), y2 = Math.round(y - 2 * st);
          if (x1 < 0 || x2 < 0 || y1 < 0 || y2 < 0 || x1 >= w2 || x2 >= w2 || y1 >= h2 || y2 >= h2) continue;
          const dv = half[y1 * w2 + x1] - half[y2 * w2 + x2];
          if (dv >= 3) pos++; else if (dv <= -3) neg++;
        }
        prof[r + diag2] = Math.max(pos, neg) * 4;
        sgn[r + diag2] = pos >= neg ? 1 : -1;
      }
      for (let i = 3; i < R2 - 3; i++) {
        const v = prof[i];
        if (v < minStep) continue;
        let isMax = true;
        for (let k = -3; k <= 3; k++) if (k && prof[i + k] > v) { isMax = false; break; }
        if (isMax) found.push({ t, r: 2 * (i - diag2) + 1, step: v, sign: sgn[i], weak: true });
      }
    }
    found.sort((a, c) => c.step - a.step);
    let added = 0;
    for (const l of found) {
      if (added >= 8) break;
      if (out.some(o => same(o, l, 4, 6))) continue;
      out.push(l); added++;
    }
  };
  const fam = (from, to) => { const a = []; for (let t = from; t <= to; t += 2) a.push((t + 180) % 180); return a; };
  weakScan(fam(74, 106), hz);
  weakScan(fam(-16, 16), vt);

  // Orillas del cuadro de la foto, por si la hoja se sale de la imagen (se penalizan).
  hz.push({ t: 90, r: 0, border: true }, { t: 90, r: h - 1, border: true });
  vt.push({ t: 0, r: 0, border: true }, { t: 0, r: w - 1, border: true });

  const yAt = (l, x) => (l.r - x * cos[l.t]) / sin[l.t];
  const xAt = (l, y) => (l.r - y * sin[l.t]) / cos[l.t];
  const meet = (a, b) => {
    const det = cos[a.t] * sin[b.t] - sin[a.t] * cos[b.t];
    if (Math.abs(det) < 1e-6) return null;
    return [(a.r * sin[b.t] - b.r * sin[a.t]) / det, (cos[a.t] * b.r - cos[b.t] * a.r) / det];
  };
  // Para cada línea: qué tramos están respaldados por orillas reales con la misma
  // orientación (suma acumulada a lo largo de la línea, para medir cualquier tramo rápido).
  for (const l of [...hz, ...vt]) {
    if (l.border) continue;
    const ct = cos[l.t], st = sin[l.t];
    const cum = new Int32Array(2 * diag + 2);
    for (let u = -diag; u <= diag; u++) {
      const x = Math.round(l.r * ct - u * st), y = Math.round(l.r * st + u * ct);
      let ok = 0;
      if (l.weak) {
        // Orilla tenue: cuenta donde el tono cambia en el mismo sentido.
        const x1 = Math.round(x + 4 * ct), y1 = Math.round(y + 4 * st), x2 = Math.round(x - 4 * ct), y2 = Math.round(y - 4 * st);
        if (x1 >= 0 && x2 >= 0 && y1 >= 0 && y2 >= 0 && x1 < w && x2 < w && y1 < h && y2 < h) {
          const dv = (blur[y1 * w + x1] - blur[y2 * w + x2]) * l.sign;
          if (dv >= 3) ok = 1;
        }
        cum[u + diag + 1] = cum[u + diag] + ok;
        continue;
      }
      for (let dy = -1; dy <= 1 && !ok; dy++) for (let dx = -1; dx <= 1 && !ok; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const i = yy * w + xx;
        if (edge[i]) { const d = Math.abs(ang[i] - l.t); if (Math.min(d, 180 - d) < 16) ok = 1; }
      }
      cum[u + diag + 1] = cum[u + diag] + ok;
    }
    l.cum = cum;
  }
  const support = (A, B, l) => {
    const st = sin[l.t], ct = cos[l.t];
    let ua = Math.round(-A[0] * st + A[1] * ct), ub = Math.round(-B[0] * st + B[1] * ct);
    if (ua > ub) [ua, ub] = [ub, ua];
    ua = Math.max(-diag, ua); ub = Math.min(diag, ub);
    const len = Math.max(1, ub - ua);
    return { len, hit: l.cum[ub + diag + 1] - l.cum[ua + diag] };
  };
  const cmx = w / 2, cmy = h / 2;
  let best = null, bestScore = 0;
  for (let i = 0; i < hz.length; i++) for (let j = i + 1; j < hz.length; j++) {
    let top = hz[i], bot = hz[j];
    if (yAt(top, cmx) > yAt(bot, cmx)) [top, bot] = [bot, top];
    if (yAt(bot, cmx) - yAt(top, cmx) < 0.2 * h) continue;
    for (let a = 0; a < vt.length; a++) for (let b = a + 1; b < vt.length; b++) {
      let lef = vt[a], rig = vt[b];
      if (xAt(lef, cmy) > xAt(rig, cmy)) [lef, rig] = [rig, lef];
      if (xAt(rig, cmy) - xAt(lef, cmy) < 0.2 * w) continue;
      const borders = !!top.border + !!bot.border + !!lef.border + !!rig.border;
      if (borders > 2) continue;
      const q = [meet(top, lef), meet(top, rig), meet(bot, rig), meet(bot, lef)];
      if (q.some(p => !p || p[0] < -0.04 * w || p[0] > 1.04 * w || p[1] < -0.04 * h || p[1] > 1.04 * h)) continue;
      // Convexo y de buen tamaño.
      let sign = 0, convex = true;
      for (let k = 0; k < 4; k++) {
        const p0 = q[k], p1 = q[(k + 1) % 4], p2 = q[(k + 2) % 4];
        const c = (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]);
        if (!sign) sign = Math.sign(c); else if (Math.sign(c) !== sign) { convex = false; break; }
      }
      if (!convex || polyArea(q) < 0.15 * w * h) continue;
      let score = 0, okSides = true;
      const sides = [[q[0], q[1], top], [q[1], q[2], rig], [q[2], q[3], bot], [q[3], q[0], lef]];
      for (const [A, B, l] of sides) {
        if (l.border) { score -= 0.4 * Math.hypot(B[0] - A[0], B[1] - A[1]); continue; }
        const sp = support(A, B, l);
        if (sp.hit / sp.len < 0.4) { okSides = false; break; }
        score += l.weak ? 0.75 * sp.hit : sp.hit;
      }
      if (okSides && score > bestScore) { bestScore = score; best = q; }
    }
  }
  // Diagnóstico (solo si se activa desde la consola): líneas candidatas y mejor cuadrilátero.
  if (globalThis.__n360debug) globalThis.__n360debug = { s, w, h, hz, vt, best, bestScore };
  if (!best) return null;
  return orderQuad(best.map(p => [Math.min(W, Math.max(0, p[0] / s)), Math.min(H, Math.max(0, p[1] / s))]));
}

function detectByBrightness(source, W, H) {

  const { gray, w, h, s } = grayOf(source, W, H, 280);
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

// Pesos de Catmull-Rom (interpolación bicúbica) para los 4 vecinos de un punto a distancia t.
function cubicW(t, w) {
  const t2 = t * t, t3 = t2 * t;
  w[0] = -0.5 * t3 + t2 - 0.5 * t;
  w[1] = 1.5 * t3 - 2.5 * t2 + 1;
  w[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
  w[3] = 0.5 * t3 - 0.5 * t2;
}

// Endereza la hoja. Las páginas que salen chicas (foto de baja resolución, cuadro de video)
// se amplían hasta minOut con interpolación bicúbica: letras más lisas y legibles en el PDF.
// Si el recorte no es la foto completa, se quita una franja muy fina de la orilla para que
// no se cuele el fondo (mesa, tela) por un recorte de un par de pixeles.
export function warp(src, quad, maxOut = 3300, minOut = 2200) {
  const [tl, tr, br, bl] = quad;
  let ow = Math.max(dist(tl, tr), dist(bl, br));
  let oh = Math.max(dist(tl, bl), dist(tr, br));
  const nat = Math.max(ow, oh);
  const s = Math.min(maxOut / nat, Math.max(1, Math.min(2, minOut / nat)));
  ow = Math.max(1, Math.round(ow * s)); oh = Math.max(1, Math.round(oh * s));
  const sw = src.width, sh = src.height;
  const isFull = quad.every((p, i) => dist(p, fullQuad(sw, sh)[i]) < 2);
  const m = isFull ? 0 : 0.004 * Math.max(ow, oh);
  const H = homography([[-m, -m], [ow + m, -m], [ow + m, oh + m], [-m, oh + m]], quad);
  const sd = ctx2d(src).getImageData(0, 0, sw, sh).data;
  const out = makeCanvas(ow, oh);
  const og = ctx2d(out);
  const img = og.createImageData(ow, oh);
  const od = img.data;
  const bicubic = s > 1.05;
  const wx = new Float32Array(4), wy = new Float32Array(4);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const den = H[6] * X + H[7] * Y + 1;
      let u = (H[0] * X + H[1] * Y + H[2]) / den - 0.5;
      let v = (H[3] * X + H[4] * Y + H[5]) / den - 0.5;
      if (u < 0) u = 0; else if (u > sw - 1) u = sw - 1;
      if (v < 0) v = 0; else if (v > sh - 1) v = sh - 1;
      const x0 = u | 0, y0 = v | 0;
      const fx = u - x0, fy = v - y0;
      const o = (y * ow + x) * 4;
      if (bicubic) {
        cubicW(fx, wx); cubicW(fy, wy);
        let r = 0, g = 0, b = 0;
        for (let j = 0; j < 4; j++) {
          const yy = Math.min(sh - 1, Math.max(0, y0 - 1 + j)) * sw;
          for (let k = 0; k < 4; k++) {
            const i = (yy + Math.min(sw - 1, Math.max(0, x0 - 1 + k))) * 4, w = wx[k] * wy[j];
            r += sd[i] * w; g += sd[i + 1] * w; b += sd[i + 2] * w;
          }
        }
        od[o] = r; od[o + 1] = g; od[o + 2] = b; // Uint8ClampedArray recorta solo
      } else {
        const x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
        const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
        for (let c = 0; c < 3; c++) {
          const top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
          const bot = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
          od[o + c] = top + (bot - top) * fy;
        }
      }
      od[o + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  return out;
}

// Nitidez de una imagen (varianza del laplaciano en el centro): sirve para elegir,
// entre varios cuadros del video, el que no salió movido.
export function sharpness(source, W, H) {
  const side = 420;
  const k = side / Math.max(W, H);
  const w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k));
  detectCanvas.width = w; detectCanvas.height = h;
  const g = ctx2d(detectCanvas);
  // Recorte central al doble de detalle: ahí está el texto.
  g.drawImage(source, W * 0.25, H * 0.25, W * 0.5, H * 0.5, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const lap = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w];
    s += lap; s2 += lap * lap; n++;
  }
  return n ? s2 / n - (s / n) ** 2 : 0;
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
  { id: 'text', name: 'Texto' },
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
  // Mínimo local después (cierre): las orillas de sombras y recuadros vuelven a su lugar.
  const morph = (arr, r, isMax) => {
    const out = new Float32Array(arr.length);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let m = isMax ? -Infinity : Infinity;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= gh) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= gw) continue;
          const v = arr[yy * gw + xx];
          if (isMax ? v > m : v < m) m = v;
        }
      }
      out[y * gw + x] = m;
    }
    return out;
  };
  const closing = (arr, r) => morph(morph(arr, r, true), r, false);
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
  // raw: solo sin texto (orillas todavía marcadas); grid: además suavizado.
  const raw = grid.map(G => closing(G, 2));
  for (let c = 0; c < 3; c++) grid[c] = smooth(raw[c], 2);
  return { grid, raw, gw, gh, b, smooth };
}

// Superficie suave (polinomio cúbico) ajustada a las celdas marcadas: la luz sobre el papel.
function fitSurface(vals, mask, gw, gh) {
  const feats = (x, y) => {
    const u = (2 * x) / Math.max(1, gw - 1) - 1, v = (2 * y) / Math.max(1, gh - 1) - 1;
    return [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v];
  };
  const K = 10;
  const A = Array.from({ length: K }, () => new Array(K).fill(0)), r = new Array(K).fill(0);
  let used = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if (!mask[i]) continue;
    const f = feats(x, y);
    for (let a = 0; a < K; a++) { r[a] += f[a] * vals[i]; for (let c = 0; c < K; c++) A[a][c] += f[a] * f[c]; }
    used++;
  }
  if (used < 30) return null;
  for (let a = 0; a < K; a++) A[a][a] += 1e-6 * used; // estabilidad
  const coef = solve(A, r);
  const out = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const f = feats(x, y);
    let s = 0;
    for (let a = 0; a < K; a++) s += coef[a] * f[a];
    out[y * gw + x] = s;
  }
  return out;
}

// Para los filtros suaves: separa la luz (sombras, tono de la lámpara) de lo impreso.
// La luz cambia poco a poco y se ajusta con una superficie suave sobre el papel; lo que queda
// más oscuro que esa superficie es contenido impreso (recuadros grises, fotos) y se conserva.
function protectPrinted(bg) {
  const { grid, gw, gh, smooth } = bg;
  const n = gw * gh;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = grid[0][i] * 0.3 + grid[1][i] * 0.59 + grid[2][i] * 0.11;
  // Se parte de las celdas más claras (papel seguro, aunque un recuadro gris cubra casi toda
  // la hoja) y se van sumando las que siguen la misma luz suave (papel en sombra).
  const sorted = Array.from(L).sort((a, c) => a - c);
  const top = sorted[Math.floor(n * 0.95)];
  let mask = new Uint8Array(n), fitL = null;
  for (let i = 0; i < n; i++) mask[i] = L[i] >= top * 0.9 ? 1 : 0;
  for (let it = 0; it < 6; it++) {
    const f = fitSurface(L, mask, gw, gh);
    if (!f) break;
    // La superficie no puede inventar papel más claro que el más claro visto (extrapolación).
    for (let i = 0; i < n; i++) f[i] = Math.min(f[i], top * 1.04);
    fitL = f;
    const next = new Uint8Array(n);
    for (let i = 0; i < n; i++) next[i] = L[i] >= fitL[i] * 0.95 ? 1 : 0;
    mask = next;
  }
  if (!fitL) return;
  const fits = grid.map(G => fitSurface(G, mask, gw, gh));
  if (fits.some(f => !f)) return;
  const shadow = shadowCells(bg, fitL);
  for (let c = 0; c < 3; c++) {
    const G = grid[c], F = fits[c];
    let gmax = 0;
    for (let i = 0; i < n; i++) if (G[i] > gmax) gmax = G[i];
    // Fuera de las sombras el fondo nunca baja de la luz ajustada (con 4 % de holgura):
    // así lo impreso, y lo que rodea a un dibujo blanco dentro de un recuadro, no se blanquea.
    // Dentro de una sombra se usa el tono local del papel: la sombra desaparece.
    for (let i = 0; i < n; i++) if (!shadow[i]) G[i] = Math.max(G[i], Math.min(F[i], gmax * 1.04) * 0.96);
    grid[c] = smooth(G, 1);
  }
}

// Zonas más oscuras que la luz ajustada: ¿sombra o gris impreso?
// Un recuadro o una foto impresa tienen la orilla recta y marcada: de una celda a la siguiente
// se pasa del papel al gris completo. La sombra del teléfono o de la mano tiene la orilla
// difusa: el tono baja poco a poco. Se mide el salto en la orilla de cada zona contra su profundidad.
function shadowCells(bg, fitL) {
  const { raw, gw, gh } = bg;
  const n = gw * gh;
  const L = new Float32Array(n), dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = (raw[0][i] * 0.3 + raw[1][i] * 0.59 + raw[2][i] * 0.11) / Math.max(1, fitL[i]);
    dark[i] = L[i] < 0.94 ? 1 : 0;
  }
  const label = new Int32Array(n).fill(-1), shadow = new Uint8Array(n);
  const stack = [], cells = [];
  for (let s = 0; s < n; s++) {
    if (!dark[s] || label[s] >= 0) continue;
    cells.length = 0;
    let depth = 0, step = 0, edges = 0, border = false;
    label[s] = s; stack.push(s);
    while (stack.length) {
      const p = stack.pop();
      cells.push(p);
      depth += 1 - L[p];
      const x = p % gw, y = (p - x) / gw;
      if (x === 0 || y === 0 || x === gw - 1 || y === gh - 1) border = true;
      const nb = [x > 0 ? p - 1 : -1, x < gw - 1 ? p + 1 : -1, y > 0 ? p - gw : -1, y < gh - 1 ? p + gw : -1];
      for (const q of nb) {
        if (q < 0) continue;
        if (dark[q]) { if (label[q] < 0) { label[q] = s; stack.push(q); } }
        else { step += L[q] - L[p]; edges++; }
      }
    }
    depth /= cells.length;
    // Orilla difusa: el salto medio en la orilla es menos de la mitad de la profundidad.
    // Lo que entra desde la orilla de la hoja (dedos, mano, teléfono) también es sombra,
    // aunque sus franjas tengan orilla marcada: lo impreso no llega hasta el corte.
    const soft = border || !edges || step / edges < 0.5 * depth;
    if (soft) for (const p of cells) shadow[p] = 1;
  }
  // La orilla de la sombra (penumbra) también es sombra.
  const grown = new Uint8Array(shadow);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!shadow[y * gw + x]) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) grown[yy * gw + xx] = 1;
    }
  }
  if (globalThis.__n360shadow) globalThis.__n360shadow = { L, dark, shadow: grown, gw, gh };
  return grown;
}

// Máscara de enfoque sobre la luminosidad: letras más definidas.
// El radio crece con el tamaño de la página; los cambios muy pequeños (ruido) no se enfocan.
function sharpen(d, W, H, amount, radius = 1, threshold = 0) {
  const n = W * H;
  const L = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
  let B = L;
  // Dos pasadas de caja ≈ desenfoque gaussiano.
  for (let pass = 0; pass < 2; pass++) {
    const t = new Float32Array(n), o2 = new Float32Array(n), r = radius, k = 2 * r + 1;
    for (let y = 0; y < H; y++) {
      const o = y * W;
      let s = 0;
      for (let x = -r - 1; x < r; x++) s += B[o + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) {
        s += B[o + Math.min(W - 1, x + r)] - B[o + Math.max(0, x - r - 1)];
        t[o + x] = s / k;
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = -r - 1; y < r; y++) s += t[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) {
        s += t[Math.min(H - 1, y + r) * W + x] - t[Math.max(0, y - r - 1) * W + x];
        o2[y * W + x] = s / k;
      }
    }
    B = o2;
  }
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const diff = L[i] - B[i];
    if (Math.abs(diff) <= threshold) continue;
    const delta = amount * (diff - Math.sign(diff) * threshold);
    d[j] += delta; d[j + 1] += delta; d[j + 2] += delta; // Uint8ClampedArray recorta solo
  }
}

// Busca, desde dentro hacia la orilla, la primera fila o columna (en el 2 % de la orilla)
// que es oscura en más del 60 % de su largo: eso no es texto sino fondo. De ahí a la orilla, blanco.
function clearEdgeStrips(d, W, H) {
  const band = Math.max(3, Math.round(Math.min(W, H) * 0.02));
  const darkFrac = (x0, y0, dx, dy, len) => {
    let k = 0;
    for (let t = 0, x = x0, y = y0; t < len; t++, x += dx, y += dy) {
      const i = (y * W + x) * 4;
      if (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 < 170) k++;
    }
    return k / len;
  };
  const white = (x0, y0, w, h) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255;
    }
  };
  // [línea k desde la orilla] → dark? ; lados: arriba, abajo, izquierda, derecha
  const sides = [
    [k => darkFrac(0, k, 1, 0, W) , k => white(0, 0, W, k + 1)],
    [k => darkFrac(0, H - 1 - k, 1, 0, W), k => white(0, H - 1 - k, W, k + 1)],
    [k => darkFrac(k, 0, 0, 1, H), k => white(0, 0, k + 1, H)],
    [k => darkFrac(W - 1 - k, 0, 0, 1, H), k => white(W - 1 - k, 0, k + 1, H)],
  ];
  for (const [frac, clear] of sides) {
    for (let k = band - 1; k >= 0; k--) if (frac(k) > 0.6) { clear(k); break; }
  }
}

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

// Curva de los filtros suaves: el papel (≥ 92 % del blanco) queda blanco, la tinta de una foto
// (que nunca es negra: 30–55 % del papel) baja a casi negro, los grises claros se conservan.
const tone = l => Math.pow(clamp01((l - 0.08) / 0.84), 1.45);

export function applyFilter(src, filter) {
  if (!filter || filter === 'original') return src;
  const W = src.width, H = src.height;
  const out = makeCanvas(W, H);
  const og = ctx2d(out);
  og.drawImage(src, 0, 0);
  const img = og.getImageData(0, 0, W, H);
  const d = img.data;

  // 1) Quitar sombras e iluminación dispareja: cada pixel se divide entre el color del papel en esa zona.
  const bgInfo = backgroundGrid(d, W, H);
  const { grid, gw, gh, b } = bgInfo;
  // Mejorado y Grises quitan sombras y el tono de la luz, pero conservan los grises impresos
  // (recuadros, fotos). Texto y Blanco y negro blanquean todo el fondo.
  const gentle = filter === 'enhance' || filter === 'gray';
  if (gentle) protectPrinted(bgInfo);
  const n = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    let gyf = (y + 0.5) / b - 0.5; if (gyf < 0) gyf = 0; if (gyf > gh - 1) gyf = gh - 1;
    const gy0 = gyf | 0, gy1 = Math.min(gy0 + 1, gh - 1), fy = gyf - gy0;
    for (let x = 0; x < W; x++) {
      let gxf = (x + 0.5) / b - 0.5; if (gxf < 0) gxf = 0; if (gxf > gw - 1) gxf = gw - 1;
      const gx0 = gxf | 0, gx1 = Math.min(gx0 + 1, gw - 1), fx = gxf - gx0;
      const i = (y * W + x) * 4;
      const a = gy0 * gw + gx0, bb = gy0 * gw + gx1, c = gy1 * gw + gx0, e = gy1 * gw + gx1;
      for (let ch = 0; ch < 3; ch++) {
        const G = grid[ch];
        const bg = (G[a] * (1 - fx) + G[bb] * fx) * (1 - fy) + (G[c] * (1 - fx) + G[e] * fx) * fy;
        n[ch] = Math.min(1, d[i + ch] / Math.max(bg, 20));
      }
      const l = n[0] * 0.3 + n[1] * 0.59 + n[2] * 0.11;
      if (filter === 'bw') {
        const v = Math.pow(clamp01((l - 0.3) / 0.6), 1.2) * 255;
        d[i] = d[i + 1] = d[i + 2] = v;
      } else if (filter === 'gray') {
        const v = tone(l) * 255;
        d[i] = d[i + 1] = d[i + 2] = v;
      } else if (filter === 'enhance') {
        // Mejorado: papel blanco, tinta casi negra, grises impresos y colores (sellos, firmas) conservados.
        const lv = tone(l);
        for (let ch = 0; ch < 3; ch++) {
          // El color se mide respecto a la luminosidad y se aplica sobre la tinta ya oscurecida.
          const v = lv + (n[ch] - l) * 1.3 * (0.35 + 0.65 * lv);
          d[i + ch] = clamp01(v) * 255;
        }
      } else {
        // Texto: fondo totalmente blanco, tinta oscura (ideal para documentos de solo texto).
        const lv = Math.pow(clamp01((l - 0.3) / 0.58), 1.4);
        for (let ch = 0; ch < 3; ch++) {
          let v = Math.pow(clamp01((n[ch] - 0.3) / 0.58), 1.4);
          v = lv + (v - lv) * 1.5; // saturación
          d[i + ch] = clamp01(v) * 255;
        }
      }
    }
  }
  // 2) Enfoque (radio según el tamaño de la página; umbral para no enfocar el ruido del papel).
  const rad = Math.max(1, Math.round(Math.max(W, H) / 1400));
  sharpen(d, W, H, filter === 'bw' ? 1.2 : filter === 'text' ? 1.0 : 0.9, rad, 3);
  // 3) Blanco y negro: umbral después de enfocar.
  if (filter === 'bw') for (let i = 0; i < d.length; i += 4) { const v = d[i] < 150 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  // 4) Franja de fondo (mesa, tela) que se coló en la orilla del recorte: se blanquea.
  clearEdgeStrips(d, W, H);
  og.putImageData(img, 0, 0);
  return out;
}
