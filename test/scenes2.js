// Escena difícil: manual blanco sobre tela blanca, orilla superior casi invisible,
// recuadro gris impreso dentro de la portada (como la foto prueba1 del usuario).
import * as V from '/src/vision.js';

export function whiteOnWhite(topContrast = 6) {
  const W = 1500, H = 2000;
  const c = V.makeCanvas(W, H), g = c.getContext('2d');
  // tela blanca con pliegues suaves
  g.fillStyle = 'rgb(236,236,234)'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 6; i++) {
    const gr = g.createLinearGradient(0, i * 330, W, i * 330 + 400);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(0,0,0,.035)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  const q = [[170, 300], [1240, 320], [1230, 1850], [160, 1760]];
  // sombra fuerte abajo e izquierda, nada arriba
  g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 18; g.shadowOffsetX = -6; g.shadowOffsetY = 14;
  g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath();
  const v = 236 + topContrast;
  g.fillStyle = `rgb(${v},${v},${v - 2})`; g.fill(); g.restore();
  // grosor del manual a la derecha
  g.fillStyle = 'rgb(190,190,188)'; g.beginPath(); g.moveTo(1240, 320); g.lineTo(1262, 330); g.lineTo(1252, 1860); g.lineTo(1230, 1850); g.fill();
  // recuadro gris impreso
  g.fillStyle = 'rgb(200,200,200)';
  g.beginPath(); g.moveTo(230, 460); g.lineTo(1180, 476); g.lineTo(1172, 1400); g.lineTo(222, 1390); g.fill();
  g.fillStyle = '#fff'; g.fillRect(780, 420, 330, 220);
  g.fillStyle = '#222'; g.font = 'bold 70px Arial'; g.fillText('MANUAL DE USO', 560, 1560);
  return { c, q };
}

export function run() {
  const res = {};
  for (const k of [12, 8, 6, 4]) {
    const { c, q } = whiteOnWhite(k);
    const t0 = performance.now();
    const d = V.detectQuad(c);
    const ms = Math.round(performance.now() - t0);
    const err = d ? Math.round(Math.max(...d.map((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1])))) : null;
    res['contraste arriba ' + k] = `${err == null ? 'NO DETECTA' : 'error ' + err + ' px'} · ${ms} ms`;
  }
  return res;
}
