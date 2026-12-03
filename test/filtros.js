// Banco de prueba (solo desarrollo): simula una foto de teléfono de un documento y
// compara el filtro anterior con el actual. Abrir /test/filtros.html con `npm run dev`.
// "Antes" usa test/vision-old.js (copia local de una versión anterior de src/vision.js, no se
// sube al repositorio); si no existe, las dos columnas muestran la versión actual.
// El recibo se lee de test/privado/recibo.pdf (tampoco se sube).
import * as V from '/src/vision.js';
const OLD = await import('./vision-old.js').catch(() => V);

const params = new URLSearchParams(location.search);
const filter = params.get('f') || 'enhance';

async function renderPdf(url) {
  const lib = await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const pdf = await lib.getDocument({ data: new Uint8Array(await fetch(url).then(r => r.arrayBuffer())) }).promise;
  const page = await pdf.getPage(1);
  const vp = page.getViewport({ scale: 2.2 });
  const c = V.makeCanvas(vp.width, vp.height);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp }).promise;
  return c;
}

// Foto de teléfono simulada: luz cálida/rosada, sombra en una esquina, desenfoque,
// resolución de cuadro de video y ruido del sensor.
function degrade(src, longSide, shadow = false) {
  const s = longSide / Math.max(src.width, src.height);
  const c = V.makeCanvas(src.width * s, src.height * s);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.filter = `blur(${(0.9).toFixed(2)}px)`;
  g.drawImage(src, 0, 0, c.width, c.height);
  g.filter = 'none';
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  const W = c.width, H = c.height;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    // luz: más oscura abajo a la izquierda, ligeramente rosada
    let light = 0.62 + 0.3 * (x / W) * 0.5 + 0.3 * (1 - y / H) * 0.6 - 0.12 * Math.exp(-((x - W * 0.2) ** 2 + (y - H * 0.85) ** 2) / (2 * (W * 0.25) ** 2));
    const tint = [1.0, 0.86, 0.84];
    if (shadow) {
      // Sombra del teléfono / la mano: mancha café con orilla difusa en la parte de abajo.
      const dx = (x - W * 0.55) / (W * 0.28), dy = (y - H * 0.8) / (H * 0.16);
      const r = Math.hypot(dx, dy);
      const k = r < 0.75 ? 1 : r > 1.15 ? 0 : (1.15 - r) / 0.4;
      light *= 1 - 0.42 * k;
      tint[2] = 0.84 - 0.12 * k; tint[1] = 0.86 - 0.05 * k;
    }
    if (shadow === 'dedos') {
      // Sombra de los dedos que entra desde la orilla de abajo: franjas verticales.
      const fy = (y - H * 0.8) / (H * 0.06);
      const ky = fy > 1 ? 1 : fy < 0 ? 0 : fy;
      const fx = 0.5 + 0.5 * Math.cos(((x - W * 0.45) / (W * 0.07)) * Math.PI);
      const inX = Math.abs(x - W * 0.45) < W * 0.25 ? 1 : Math.max(0, 1 - (Math.abs(x - W * 0.45) - W * 0.25) / (W * 0.05));
      const k = ky * inX * (0.55 + 0.45 * fx);
      light *= 1 - 0.5 * k;
      tint[2] = 0.84 - 0.14 * k; tint[1] = 0.86 - 0.06 * k;
    }
    for (let ch = 0; ch < 3; ch++) {
      // tinta deslavada (el negro de una foto no es negro)
      const v = 40 + d[i + ch] * 0.84;
      d[i + ch] = v * light * tint[ch] + rnd() * 14;
    }
    if (shadow === 'dedos' && x > W - 6) { d[i] = 120; d[i + 1] = 30; d[i + 2] = 35; } // fondo rojo colado

  }
  g.putImageData(img, 0, 0);
  return c;
}

function fig(row, title, canvas) {
  const f = document.createElement('figure');
  f.innerHTML = `<figcaption>${title} · ${canvas.width}×${canvas.height}</figcaption>`;
  f.appendChild(canvas);
  row.appendChild(f);
}

function crop(c, x, y, w, h, scale = 2) {
  const o = V.makeCanvas(w * scale, h * scale);
  const g = o.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(c, x * c.width, y * c.height, w, h, 0, 0, o.width, o.height);
  return o;
}

async function main() {
  const out = document.getElementById('out');
  out.textContent = '';
  const sources = [];
  try {
    const pdf = await renderPdf('/test/privado/recibo.pdf');
    sources.push(['Recibo con dedos', degrade(pdf, 1500, 'dedos')]);
    sources.push(['Recibo con sombra', degrade(pdf, 1500, true)]);
    sources.push(['Recibo (simulado 1920)', degrade(pdf, 1500)]);
  } catch (e) { console.warn(e); }
  for (const n of (params.get('fotos') || 'cam1.jpg,prueba1.jpeg').split(',')) {
    try {
      const c = await V.blobToCanvas(await fetch('/test/fotos/' + n).then(r => r.blob()));
      const q = V.detectQuad(c) || V.defaultQuad(c.width, c.height);
      sources.push([n, V.warp(c, q)]);
    } catch (e) { console.warn(e); }
  }
  const times = {};
  for (const [name, src] of sources) {
    const h = document.createElement('h3'); h.textContent = name; out.appendChild(h);
    const row = document.createElement('div'); row.className = 'row'; out.appendChild(row);
    let t = performance.now();
    const a = OLD.applyFilter(src, filter); const ta = performance.now() - t;
    t = performance.now();
    const b = V.applyFilter(V.warp(src, V.fullQuad(src.width, src.height)), filter); const tb = performance.now() - t;
    times[name] = { antes: Math.round(ta), ahora: Math.round(tb) };
    fig(row, 'Foto', src);
    fig(row, `Antes (${filter})`, a);
    fig(row, `Ahora (${filter})`, b);
    const z = document.createElement('div'); z.className = 'row zoom'; out.appendChild(z);
    const zx = +(params.get('zx') || 0.05), zy = +(params.get('zy') || 0.08), zw = Math.round(src.width * 0.3), zh = Math.round(src.height * 0.12);
    fig(z, 'Foto (zoom)', crop(src, zx, zy, zw, zh));
    fig(z, 'Antes (zoom)', crop(a, zx, zy, zw, zh));
    fig(z, 'Ahora (zoom)', crop(b, zx, zy, zw, zh));
  }
  window.__times = times;
}
main();
