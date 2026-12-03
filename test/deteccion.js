// Banco de prueba (solo desarrollo): esquinas sin afinar (rojo) y afinadas (verde),
// con acercamiento a cada esquina. Abrir /test/deteccion.html con `npm run dev`.
import * as V from '/src/vision.js';

const params = new URLSearchParams(location.search);
const names = (params.get('fotos') || 'cam1.jpg,cam2.jpg,cam3.jpg,prueba1.jpeg,scan1.jpg,scan2.jpg').split(',');

function fig(row, title, canvas) {
  const f = document.createElement('figure');
  f.innerHTML = `<figcaption>${title}</figcaption>`;
  f.appendChild(canvas); row.appendChild(f);
}
function poly(g, q, color, s = 1) {
  g.beginPath(); q.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p[0] * s, p[1] * s)); g.closePath();
  g.strokeStyle = color; g.lineWidth = 1; g.stroke();
}

const out = document.getElementById('out'); out.textContent = '';
const res = {};
for (const n of names) {
  let c;
  try { c = await V.blobToCanvas(await fetch('/test/fotos/' + n).then(r => r.blob())); } catch { continue; }
  let t = performance.now();
  const a = V.detectQuad(c, c.width, c.height, false);
  const ta = performance.now() - t;
  t = performance.now();
  const b = a && V.refineQuad(c, c.width, c.height, a);
  const tb = performance.now() - t;
  res[n] = { size: [c.width, c.height], antes: a?.map(p => p.map(Math.round)), ahora: b?.map(p => p.map(Math.round)), ms: [Math.round(ta), Math.round(tb)] };
  const h = document.createElement('h3'); h.textContent = `${n} · ${c.width}×${c.height} · detectar ${Math.round(ta)} ms + afinar ${Math.round(tb)} ms`; out.appendChild(h);
  const row = document.createElement('div'); row.className = 'row'; out.appendChild(row);
  const s = 300 / Math.max(c.width, c.height);
  const o = V.makeCanvas(c.width * s, c.height * s); const g = o.getContext('2d');
  g.drawImage(c, 0, 0, o.width, o.height);
  if (a) poly(g, a, 'red', s); if (b) poly(g, b, 'lime', s);
  fig(row, 'Foto', o);
  if (!a) continue;
  const Z = Math.round(Math.max(c.width, c.height) * 0.05);
  for (let k = 0; k < 4; k++) {
    const z = V.makeCanvas(200, 200); const gz = z.getContext('2d');
    const [x, y] = b[k];
    gz.imageSmoothingEnabled = false;
    gz.drawImage(c, x - Z / 2, y - Z / 2, Z, Z, 0, 0, 200, 200);
    const k2 = 200 / Z;
    poly(gz, a.map(p => [(p[0] - x + Z / 2) * k2, (p[1] - y + Z / 2) * k2]), 'red');
    poly(gz, b.map(p => [(p[0] - x + Z / 2) * k2, (p[1] - y + Z / 2) * k2]), 'lime');
    fig(row, ['Arriba izq', 'Arriba der', 'Abajo der', 'Abajo izq'][k], z);
  }
}
window.__res = res;
