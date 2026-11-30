// Escenas sintéticas para probar la detección de bordes (solo desarrollo: npm run dev,
// luego en la consola: const t = await import('/test/scenes.js'); await t.run()).
import * as V from '/src/vision.js';

const noise = (g, W, H, base, amp, n = 6000) => {
  for (let i = 0; i < n; i++) {
    const k = base + (Math.random() - 0.5) * amp;
    g.fillStyle = `rgb(${k},${k * 0.97},${k * 0.93})`;
    g.fillRect(Math.random() * W, Math.random() * H, 5, 5);
  }
};
function paper(g, quad, fill, lines, shadow) {
  g.save();
  if (shadow) { g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 30; g.shadowOffsetY = 10; }
  g.beginPath(); quad.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath();
  g.fillStyle = fill; g.fill();
  g.restore();
  if (lines) { g.save(); g.beginPath(); quad.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.clip(); lines(g); g.restore(); }
}
const textLines = (x0, y0, x1, n, col = '#333') => g => {
  g.fillStyle = col;
  for (let i = 0; i < n; i++) g.fillRect(x0, y0 + i * 55, (x1 - x0) * (0.6 + 0.4 * ((i * 37) % 10) / 10), 12);
};

export function scenes() {
  const out = {};
  const W = 1500, H = 2000;
  { // A: hoja sobre mesa gris clara
    const c = V.makeCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = '#c9c6c0'; g.fillRect(0, 0, W, H); noise(g, W, H, 200, 30);
    const q = [[260, 240], [1250, 300], [1300, 1720], [200, 1680]];
    paper(g, q, '#f7f6f2', textLines(320, 420, 1180, 20), true); out.A = { c, q };
  }
  { // B: hoja blanca sobre mesa blanca
    const c = V.makeCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = '#e6e6e3'; g.fillRect(0, 0, W, H); noise(g, W, H, 228, 14);
    const q = [[180, 200], [1290, 170], [1330, 1800], [150, 1830]];
    paper(g, q, '#fbfbfa', textLines(260, 380, 1220, 22), true); out.B = { c, q };
  }
  { // C: cuaderno abierto, hoja derecha completa y parte de la izquierda
    const c = V.makeCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = '#8a6a4a'; g.fillRect(0, 0, W, H); noise(g, W, H, 120, 40);
    const sT = [330, 150], sB = [300, 1880];
    const left = [[-400, 170], sT, sB, [-420, 1860]];
    const right = [sT, [1380, 190], [1400, 1840], sB];
    const ruled = (x0, x1) => g2 => {
      g2.strokeStyle = '#9cc3e6'; g2.lineWidth = 3;
      for (let y = 330; y < 1840; y += 62) { g2.beginPath(); g2.moveTo(x0, y); g2.lineTo(x1, y + 15); g2.stroke(); }
      g2.strokeStyle = '#e88'; g2.beginPath(); g2.moveTo(440, 170); g2.lineTo(420, 1870); g2.stroke();
      g2.fillStyle = '#234';
      for (let i = 0; i < 14; i++) g2.fillRect(470, 360 + i * 124, 600 * (0.5 + ((i * 7) % 5) / 10), 10);
    };
    paper(g, left, '#f2efe6', ruled(-400, 320), false);
    paper(g, right, '#f4f1e8', ruled(300, 1400), true);
    const grd = g.createLinearGradient(260, 0, 400, 0);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.45, 'rgba(0,0,0,.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(250, 150, 170, 1740);
    out.C = { c, q: right };
  }
  { // D: hoja clara sobre fondo oscuro
    const c = V.makeCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = '#333'; g.fillRect(0, 0, W, H); noise(g, W, H, 50, 30);
    const q = [[300, 260], [1200, 200], [1290, 1750], [230, 1790]];
    paper(g, q, '#eee', textLines(360, 420, 1150, 20), false); out.D = { c, q };
  }
  { // E: hoja carta con poco margen sobre escritorio de madera clara, con sombra de la mano
    const c = V.makeCanvas(W, H), g = c.getContext('2d');
    g.fillStyle = '#d9c3a0'; g.fillRect(0, 0, W, H); noise(g, W, H, 205, 40, 9000);
    const q = [[110, 140], [1400, 120], [1420, 1880], [80, 1900]];
    paper(g, q, '#fdfcf8', textLines(200, 300, 1300, 26), true);
    const sh = g.createRadialGradient(1200, 1700, 50, 1200, 1700, 700);
    sh.addColorStop(0, 'rgba(0,0,0,.25)'); sh.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = sh; g.fillRect(0, 0, W, H);
    out.E = { c, q };
  }
  return out;
}

export async function run() {
  const sc = scenes();
  const res = {};
  for (const [k, { c, q }] of Object.entries(sc)) {
    const t0 = performance.now();
    const d = V.detectQuad(c);
    const ms = Math.round(performance.now() - t0);
    const err = d ? Math.round(Math.max(...d.map((p, i) => Math.hypot(p[0] - Math.max(0, q[i][0]), p[1] - q[i][1])))) : null;
    res[k] = `${err == null ? 'NO DETECTA' : 'error ' + err + ' px'} · ${ms} ms`;
  }
  globalThis.__sc = sc;
  return res;
}
