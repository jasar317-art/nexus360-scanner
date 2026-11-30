// Dibuja las líneas candidatas de la detección sobre una foto (solo desarrollo).
import * as V from '/src/vision.js';

export async function show(name, size = 560) {
  const c = await V.blobToCanvas(await fetch('/test/fotos/' + name).then(r => r.blob()));
  globalThis.__n360debug = 1;
  const q = V.detectQuad(c);
  const d = globalThis.__n360debug;
  globalThis.__n360debug = 0;
  const k = size / Math.max(c.width, c.height);
  const o = V.makeCanvas(c.width * k, c.height * k);
  const g = o.getContext('2d');
  g.drawImage(c, 0, 0, o.width, o.height);
  const f = k / d.s; // de escala de detección a escala del dibujo
  const drawLine = (l, color, width) => {
    const t = l.t * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
    const L = 2000;
    g.strokeStyle = color; g.lineWidth = width; g.beginPath();
    g.moveTo((l.r * ct + L * st) * f, (l.r * st - L * ct) * f);
    g.lineTo((l.r * ct - L * st) * f, (l.r * st + L * ct) * f);
    g.stroke();
  };
  for (const l of [...d.hz, ...d.vt]) if (!l.border) drawLine(l, l.weak ? 'rgba(255,170,0,.8)' : 'rgba(0,160,255,.8)', 1);
  if (q) {
    g.strokeStyle = '#ff0080'; g.lineWidth = 3; g.beginPath();
    q.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p[0] * k, p[1] * k)); g.closePath(); g.stroke();
  }
  const lines = l => l.filter(x => !x.border).map(x => `${x.weak ? 'w' : 's'}${x.t}°/${Math.round(x.r / d.s)}/${x.step}`);
  return { canvas: o, q, hz: lines(d.hz), vt: lines(d.vt), score: Math.round(d.bestScore) };
}
