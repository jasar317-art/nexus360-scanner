import './style.css';
import * as db from './db.js';
import { icon } from './icons.js';
import { FILTERS, blobToCanvas, detectQuad, defaultQuad, fullQuad, makeCanvas, scaleCanvas, orderQuad } from './vision.js';
import * as P from './pages.js';
import * as ocr from './ocr.js';
import { registerSW } from 'virtual:pwa-register';

const app = document.getElementById('app');
const VERSION = '1.4.2';

// ---------- utilidades ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const fmtDate = t => new Date(t).toLocaleString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtSize = b => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

let urls = [];
const blobUrl = blob => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
const revokeAll = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

function toast(msg, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

const busyEl = document.createElement('div');
busyEl.className = 'busy';
busyEl.innerHTML = '<div class="spinner"></div><p></p>';
function busy(msg) {
  if (msg === false) { busyEl.remove(); return; }
  $('p', busyEl).textContent = msg || 'Procesando…';
  if (!busyEl.isConnected) document.body.appendChild(busyEl);
}
async function withBusy(msg, fn) {
  busy(msg);
  await nextFrame();
  try { return await fn(m => busy(m)); }
  catch (e) { console.error(e); toast('Ocurrió un error: ' + (e?.message || e), 4000); }
  finally { busy(false); }
}

// Hoja inferior (menús y diálogos).
function sheet(html, onMount) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(wrap);
    const close = val => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); resolve(val); };
    wrap.addEventListener('click', e => {
      if (e.target === wrap) close(null);
      const b = e.target.closest('[data-v]');
      if (b) close(b.dataset.v);
    });
    onMount?.(wrap, close);
  });
}

function pickFiles(accept, multiple = true, capture) {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.multiple = multiple;
    if (capture) inp.setAttribute('capture', capture);
    inp.style.display = 'none';
    inp.onchange = () => { resolve([...inp.files]); inp.remove(); };
    document.body.appendChild(inp);
    inp.click();
  });
}

async function confirmDialog(title, text, okLabel = 'Aceptar', danger = false) {
  const v = await sheet(`
    <h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>
    <div class="row end"><button class="btn ghost" data-v="no">Cancelar</button>
    <button class="btn ${danger ? 'danger' : 'primary'}" data-v="yes">${esc(okLabel)}</button></div>`);
  return v === 'yes';
}

async function promptDialog(title, value) {
  return new Promise(resolve => {
    sheet(`
      <h3>${esc(title)}</h3>
      <form class="stack"><input class="input" name="v" value="${esc(value)}" maxlength="120" autocomplete="off">
      <div class="row end"><button type="button" class="btn ghost" data-v="">Cancelar</button>
      <button class="btn primary" type="submit">Guardar</button></div></form>`, (wrap, close) => {
      const f = $('form', wrap), inp = $('input', wrap);
      setTimeout(() => { inp.focus(); inp.select(); }, 250);
      f.onsubmit = e => { e.preventDefault(); const v = inp.value.trim(); close(v); resolve(v || null); };
    }).then(v => resolve(v || null));
  });
}

// ---------- navegación ----------
let current = null;
let cleanup = null;

function go(state, replace = false) {
  if (replace) history.replaceState(state, '', '#' + state.screen);
  else history.pushState(state, '', '#' + state.screen);
  render(state);
}
window.addEventListener('popstate', e => render(e.state || { screen: 'home' }));

async function render(state) {
  if (cleanup) { const c = cleanup; cleanup = null; await c(); }
  $$('.sheet-wrap, .crop').forEach(n => n.remove());
  revokeAll();
  current = state;
  const screens = { home: Home, camera: Camera, doc: DocScreen, page: PageScreen };
  await (screens[state.screen] || Home)(state);
  app.scrollTop = 0;
}

// ---------- BIBLIOTECA ----------
async function Home() {
  document.title = 'Nexus 360 Scanner';
  app.innerHTML = `
    <header class="bar home-bar">
      <div class="brand"><img src="./icon.svg" alt="" width="34" height="34"><div><b>Nexus 360</b><span>Scanner <em class="ver">v${VERSION}</em></span></div></div>
      <button class="icon-btn" id="about" aria-label="Acerca de">${icon.info}</button>
    </header>
    <main class="content">
      <label class="search">${icon.search}<input id="q" type="search" placeholder="Buscar documentos" autocomplete="off"></label>
      <div id="list" class="doc-list"></div>
    </main>
    <footer class="dock">
      <button class="btn ghost" id="import">${icon.file}<span>Importar</span></button>
      <button class="btn primary big" id="scan">${icon.camera}<span>Escanear</span></button>
    </footer>`;
  const docs = await db.getAllDocs();
  const thumbs = {};
  for (const d of docs) {
    const first = d.pageIds[0] && await db.getPage(d.pageIds[0]);
    if (first?.thumbId) { const b = await db.getBlob(first.thumbId); if (b) thumbs[d.id] = blobUrl(b); }
  }
  const draw = q => {
    const term = q.trim().toLowerCase();
    const list = docs.filter(d => !term || d.name.toLowerCase().includes(term) || (d.text || '').toLowerCase().includes(term));
    $('#list').innerHTML = list.length ? list.map(d => `
      <button class="doc-item" data-id="${d.id}">
        <span class="doc-thumb">${thumbs[d.id] ? `<img src="${thumbs[d.id]}" alt="">` : icon.file}</span>
        <span class="doc-info"><b>${esc(d.name)}</b><small>${fmtDate(d.updated)} · ${d.pageIds.length} ${d.pageIds.length === 1 ? 'página' : 'páginas'}</small></span>
      </button>`).join('') : (docs.length ? `<p class="empty">No hay documentos con “${esc(q)}”.</p>` : `
      <div class="empty-state">
        <div class="empty-art">${icon.scan}</div>
        <h2>Tu biblioteca está vacía</h2>
        <p>Toca <b>Escanear</b> para fotografiar una hoja: la app encuentra los bordes, la endereza y la limpia. También puedes importar fotos o un PDF.</p>
        <p class="muted small">Todo se guarda solo en este teléfono.</p>
      </div>`);
  };
  draw('');
  $('#q').addEventListener('input', e => draw(e.target.value));
  $('#list').addEventListener('click', e => {
    const b = e.target.closest('.doc-item');
    if (b) go({ screen: 'doc', docId: b.dataset.id });
  });
  $('#scan').onclick = () => go({ screen: 'camera' });
  $('#import').onclick = () => importInto(null);
  $('#about').onclick = about;
}

async function importInto(doc) {
  const v = await sheet(`
    <h3>Importar</h3>
    <button class="menu-item" data-v="img">${icon.image}<span><b>Fotos de la galería</b><small>Se detectan los bordes de cada hoja</small></span></button>
    <button class="menu-item" data-v="pdf">${icon.pdf}<span><b>Archivo PDF</b><small>Cada página del PDF se vuelve una página</small></span></button>
    <button class="menu-item" data-v="cam">${icon.camera}<span><b>Cámara del teléfono</b><small>Usa la app de cámara normal</small></span></button>`);
  if (!v) return;
  const files = v === 'pdf' ? await pickFiles('application/pdf,.pdf', false)
    : v === 'cam' ? await pickFiles('image/*', false, 'environment')
      : await pickFiles('image/*', true);
  if (!files.length) return;
  const ok = await withBusy('Importando…', async say => {
    const canvases = v === 'pdf' ? await P.importPdf(files[0], say) : await P.importImages(files, say);
    const target = doc || await P.newDoc(v === 'pdf' ? files[0].name.replace(/\.pdf$/i, '') : undefined);
    const pages = [];
    for (let i = 0; i < canvases.length; i++) {
      say(`Procesando página ${i + 1} de ${canvases.length}…`);
      await nextFrame();
      pages.push(await P.createPage(target.id, canvases[i], v === 'pdf' ? { detect: false, filter: 'original' } : {}));
    }
    await P.addPagesToDoc(target, pages);
    return target;
  });
  if (!ok) return;
  if (doc) render(current);
  else go({ screen: 'doc', docId: ok.id });
  toast('Importado. Revisa el recorte de cada página si hace falta.');
}

async function about() {
  let used = '';
  try { const e = await navigator.storage.estimate(); used = fmtSize(e.usage || 0); } catch { /* sin dato */ }
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  sheet(`
    <div class="about-head"><img src="./icon.svg" alt="" width="52" height="52"><div><h3>Nexus 360 Scanner</h3><p class="muted small">Versión ${VERSION}</p></div></div>
    <ul class="facts">
      <li><b>Privacidad:</b> tus documentos se guardan solo en este teléfono. La app no tiene cuenta ni servidor y no sube archivos.</li>
      <li><b>Espacio usado:</b> ${used || 'sin dato'}</li>
      <li><b>Lectura de texto (OCR):</b> ${ocr.ocrReady() ? 'lista para usarse sin internet' : 'se descarga la primera vez que la usas con internet (unos 6 MB)'}</li>
      ${standalone ? '' : '<li><b>Instalar:</b> en Android, menú ⋮ de Chrome → <i>Instalar app</i>. En iPhone, botón Compartir de Safari → <i>Agregar a pantalla de inicio</i>.</li>'}
      <li class="muted small">Si borras los datos del navegador o desinstalas la app, se borran también los documentos. Exporta a PDF lo importante.</li>
    </ul>
    <div class="row end"><button class="btn ghost" id="checkUpd">Buscar actualización</button><button class="btn primary" data-v="ok">Cerrar</button></div>`, (wrap, close) => {
    $('#checkUpd', wrap).onclick = () => { close(null); checkUpdate(); };
  });
}

// ---------- actualizaciones ----------
// La app se actualiza sola desde la misma liga: al abrirla con internet descarga la versión
// nueva, la activa y se recarga. Los documentos no se pierden.
let swReg = null;
const activateWaiting = r => { if (r?.waiting) r.waiting.postMessage({ type: 'SKIP_WAITING' }); };
registerSW({
  immediate: true,
  onRegisteredSW(_url, r) {
    swReg = r || null;
    if (!r) return;
    activateWaiting(r); // por si quedó una versión descargada esperando
    r.addEventListener('updatefound', () => {
      const w = r.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed') activateWaiting(r); });
    });
    if (navigator.onLine) r.update().catch(() => {});
    setInterval(() => r.update().catch(() => {}), 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine) r.update().catch(() => {});
    });
  },
});
// Cuando la versión nueva toma el control, se recarga la app una vez.
let reloading = false;
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (reloading) return;
  reloading = true;
  location.reload();
});
// Aviso después de actualizar.
{
  const last = localStorage.getItem('n360.version');
  if (last && last !== VERSION) setTimeout(() => toast(`App actualizada a la versión ${VERSION}`, 3500), 900);
  localStorage.setItem('n360.version', VERSION);
}

async function checkUpdate() {
  if (!navigator.onLine) { toast('Necesitas internet para buscar actualizaciones'); return; }
  if (!swReg) { toast('Abre la app desde el ícono instalado para buscar actualizaciones'); return; }
  let found = false;
  await withBusy('Buscando actualización…', async () => {
    // A veces el navegador tarda en responder: no se espera más de 6 s.
    await Promise.race([swReg.update().catch(() => {}), new Promise(r => setTimeout(r, 6000))]);
    found = !!(swReg.installing || swReg.waiting);
    for (let i = 0; i < 12 && !found; i++) {
      await new Promise(r => setTimeout(r, 500));
      found = !!(swReg.installing || swReg.waiting);
    }
  });
  if (found) {
    busy('Instalando versión nueva…');
    activateWaiting(swReg);
    setTimeout(() => location.reload(), 10000);
  } else toast(`Ya tienes la versión más reciente (${VERSION})`);
}

// ---------- RECORTE (ajuste de esquinas) ----------
function cropEditor(srcCanvas, quad) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'crop';
    el.innerHTML = `
      <header class="bar dark">
        <button class="icon-btn" data-a="cancel" aria-label="Cancelar">${icon.close}</button>
        <b>Ajusta las esquinas</b>
        <button class="icon-btn accent" data-a="ok" aria-label="Listo">${icon.check}</button>
      </header>
      <div class="crop-stage"><canvas class="crop-img"></canvas><svg class="crop-svg"><polygon/></svg>
        ${[0, 1, 2, 3].map(i => `<div class="handle" data-i="${i}"><span></span></div>`).join('')}
        <canvas class="loupe" width="130" height="130"></canvas></div>
      <footer class="crop-tools">
        <button class="tool" data-a="auto">${icon.magic}<span>Detectar</span></button>
        <button class="tool" data-a="full">${icon.full}<span>Toda la foto</span></button>
        <button class="btn primary" data-a="ok">${icon.check}<span>Listo</span></button>
      </footer>`;
    document.body.appendChild(el);
    const stage = $('.crop-stage', el), view = $('.crop-img', el), poly = $('polygon', el), loupe = $('.loupe', el);
    const handles = $$('.handle', el);
    let q = quad.map(p => [...p]);
    let s = 1, ox = 0, oy = 0;

    const layout = () => {
      const r = stage.getBoundingClientRect();
      const pad = 22;
      s = Math.min((r.width - pad * 2) / srcCanvas.width, (r.height - pad * 2) / srcCanvas.height);
      const w = srcCanvas.width * s, h = srcCanvas.height * s;
      ox = (r.width - w) / 2; oy = (r.height - h) / 2;
      const dpr = Math.min(2, devicePixelRatio || 1);
      view.width = Math.round(w * dpr); view.height = Math.round(h * dpr);
      Object.assign(view.style, { width: w + 'px', height: h + 'px', left: ox + 'px', top: oy + 'px' });
      const g = view.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(srcCanvas, 0, 0, view.width, view.height);
      draw();
    };
    const draw = () => {
      q.forEach((p, i) => { handles[i].style.transform = `translate(${ox + p[0] * s}px, ${oy + p[1] * s}px)`; });
      poly.setAttribute('points', q.map(p => `${ox + p[0] * s},${oy + p[1] * s}`).join(' '));
    };
    const drawLoupe = (p, i) => {
      const g = loupe.getContext('2d');
      const z = 60 / s / 2.2; // área de la foto que se amplía
      g.fillStyle = '#000'; g.fillRect(0, 0, 130, 130);
      g.drawImage(srcCanvas, p[0] - z, p[1] - z, z * 2, z * 2, 0, 0, 130, 130);
      g.strokeStyle = '#3DDBC3'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(65, 50); g.lineTo(65, 80); g.moveTo(50, 65); g.lineTo(80, 65); g.stroke();
      loupe.style.display = 'block';
      loupe.style.left = (i === 0 || i === 3) && p[0] * s + ox < 170 ? 'auto' : '12px';
      loupe.style.right = loupe.style.left === 'auto' ? '12px' : 'auto';
    };
    handles.forEach(hd => {
      hd.addEventListener('pointerdown', e => {
        e.preventDefault();
        hd.setPointerCapture(e.pointerId);
        const i = +hd.dataset.i;
        const r = stage.getBoundingClientRect();
        const start = [e.clientX, e.clientY], p0 = [...q[i]];
        hd.classList.add('active');
        drawLoupe(q[i], i);
        const move = ev => {
          const x = p0[0] + (ev.clientX - start[0]) / s, y = p0[1] + (ev.clientY - start[1]) / s;
          q[i] = [Math.min(srcCanvas.width, Math.max(0, x)), Math.min(srcCanvas.height, Math.max(0, y))];
          draw(); drawLoupe(q[i], i);
        };
        const up = () => {
          hd.classList.remove('active'); loupe.style.display = 'none';
          hd.removeEventListener('pointermove', move); hd.removeEventListener('pointerup', up); hd.removeEventListener('pointercancel', up);
        };
        hd.addEventListener('pointermove', move); hd.addEventListener('pointerup', up); hd.addEventListener('pointercancel', up);
        void r;
      });
    });
    const onResize = () => layout();
    window.addEventListener('resize', onResize);
    const done = val => { window.removeEventListener('resize', onResize); el.remove(); resolve(val); };
    el.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'cancel') done(null);
      if (a === 'ok') {
        const o = orderQuad(q);
        const area = Math.abs((o[0][0] * o[1][1] - o[1][0] * o[0][1]) + (o[1][0] * o[2][1] - o[2][0] * o[1][1]) + (o[2][0] * o[3][1] - o[3][0] * o[2][1]) + (o[3][0] * o[0][1] - o[0][0] * o[3][1])) / 2;
        if (area < 400) { toast('El recorte es demasiado pequeño.'); return; }
        done(o);
      }
      if (a === 'auto') {
        const d = detectQuad(srcCanvas);
        if (d) { q = d; draw(); } else toast('No se encontró la hoja; ajusta las esquinas a mano.');
      }
      if (a === 'full') { q = fullQuad(srcCanvas.width, srcCanvas.height); draw(); }
    });
    requestAnimationFrame(layout);
  });
}

// ---------- CÁMARA ----------
async function Camera(state) {
  app.innerHTML = `
    <div class="camera">
      <video playsinline muted autoplay></video>
      <canvas class="cam-overlay"></canvas>
      <div class="cam-msg hidden"></div>
      <header class="cam-top">
        <button class="icon-btn" id="cclose" aria-label="Cerrar">${icon.close}</button>
        <button class="mode-btn" id="mode" aria-label="Cambiar modo de escaneo"></button>
        <span class="cam-tools">
          <button class="icon-btn hidden" id="torch" aria-label="Linterna">${icon.flash}</button>
          <button class="hd-btn" id="hd" aria-label="Foto en máxima calidad con la cámara del teléfono">HD</button>
        </span>
      </header>
      <div class="cam-res hidden"></div>
      <footer class="cam-bottom">
        <button class="cam-side" id="gallery" aria-label="Fotos de la galería">${icon.image}</button>
        <button class="shutter" id="shot" aria-label="Tomar foto"><span></span></button>
        <button class="cam-side done" id="done" aria-label="Terminar"><span class="count">0</span></button>
      </footer>
    </div>`;
  const video = $('video'), overlay = $('.cam-overlay'), msg = $('.cam-msg');
  let stream = null, timer = null, track = null, torchOn = false, paused = false, lastQ = null;
  let doc = state.docId ? await db.getDoc(state.docId) : null;
  let added = 0;
  const startCount = doc ? doc.pageIds.length : 0;

  const showFallback = text => {
    msg.classList.remove('hidden');
    msg.innerHTML = `<p>${esc(text)}</p><button class="btn primary" id="native">${icon.camera}<span>Usar la cámara del teléfono</span></button>`;
    $('#native').onclick = async () => {
      const files = await pickFiles('image/*', false, 'environment');
      if (files[0]) await handleCanvas(await blobToCanvas(files[0]));
    };
  };

  const stop = () => {
    clearInterval(timer); timer = null;
    stream?.getTracks().forEach(t => t.stop()); stream = null;
  };
  cleanup = stop;

  const drawQuad = q => {
    const r = overlay.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    if (overlay.width !== Math.round(r.width * dpr)) { overlay.width = Math.round(r.width * dpr); overlay.height = Math.round(r.height * dpr); }
    const g = overlay.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    if (!q || !video.videoWidth) return;
    const s = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
    const ox = (r.width - video.videoWidth * s) / 2, oy = (r.height - video.videoHeight * s) / 2;
    g.beginPath();
    q.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, ox + p[0] * s, oy + p[1] * s));
    g.closePath();
    g.fillStyle = 'rgba(61,219,195,.18)'; g.fill();
    g.lineWidth = 3; g.strokeStyle = '#3DDBC3'; g.stroke();
  };

  const loop = () => {
    if (paused || !video.videoWidth || video.readyState < 2) return;
    const q = detectQuad(video, video.videoWidth, video.videoHeight);
    if (q && lastQ) lastQ = q.map((p, i) => [lastQ[i][0] * 0.5 + p[0] * 0.5, lastQ[i][1] * 0.5 + p[1] * 0.5]);
    else lastQ = q;
    drawQuad(lastQ);
  };

  const updateCount = async () => {
    const total = startCount + added;
    $('.count').textContent = total;
    $('#done').classList.toggle('ready', added > 0);
    if (doc && doc.pageIds.length) {
      const last = await db.getPage(doc.pageIds[doc.pageIds.length - 1]);
      const b = last?.thumbId && await db.getBlob(last.thumbId);
      if (b) $('#done').style.backgroundImage = `url(${blobUrl(b)})`;
    }
  };

  async function handleCanvas(canvas) {
    paused = true; drawQuad(null);
    const auto = detectQuad(canvas);
    // Modo rápido: si se encontró la hoja, se agrega directo (se puede corregir después en el documento).
    const q = auto && P.prefs.fast ? auto : await cropEditor(canvas, auto || defaultQuad(canvas.width, canvas.height));
    if (q) {
      await withBusy('Enderezando y limpiando…', async () => {
        if (!doc) doc = await P.newDoc();
        const page = await P.createPage(doc.id, canvas, { quad: q });
        await P.addPagesToDoc(doc, [page]);
        added++;
        if (!state.docId) { state.docId = doc.id; history.replaceState({ ...state }, '', '#camera'); }
      });
      await updateCount();
      toast(`Página ${startCount + added} lista`, 1400);
    }
    paused = false;
  }

  $('#cclose').onclick = () => history.back();
  $('#done').onclick = () => {
    if (!doc) { history.back(); return; }
    if (state.fromDoc) history.back();
    else go({ screen: 'doc', docId: doc.id }, true);
  };
  $('#gallery').onclick = async () => {
    const files = await pickFiles('image/*', true);
    if (!files.length) return;
    if (files.length === 1) { await handleCanvas(await blobToCanvas(files[0])); return; }
    await withBusy('Importando…', async say => {
      if (!doc) doc = await P.newDoc();
      const canvases = await P.importImages(files, say);
      const pages = [];
      for (let i = 0; i < canvases.length; i++) { say(`Procesando ${i + 1} de ${canvases.length}…`); await nextFrame(); pages.push(await P.createPage(doc.id, canvases[i])); }
      await P.addPagesToDoc(doc, pages);
      added += pages.length;
    });
    await updateCount();
  };
  $('#shot').onclick = async () => {
    if (!stream || !video.videoWidth) return;
    const c = makeCanvas(video.videoWidth, video.videoHeight);
    c.getContext('2d').drawImage(video, 0, 0);
    document.querySelector('.camera').classList.add('flash');
    setTimeout(() => document.querySelector('.camera')?.classList.remove('flash'), 180);
    // En Android se toma la foto con toda la resolución del sensor; si no, se usa el cuadro del video.
    if (track && 'ImageCapture' in window) {
      try {
        const blob = await new window.ImageCapture(track).takePhoto();
        await handleCanvas(await blobToCanvas(blob, 3600));
        return;
      } catch { /* se usa el cuadro del video */ }
    }
    await handleCanvas(scaleCanvas(c, 3600));
  };
  const showMode = () => {
    $('#mode').innerHTML = P.prefs.fast ? '<b>Rápido</b><small>sin revisar esquinas</small>' : '<b>Revisar</b><small>ajustas cada foto</small>';
    $('#mode').classList.toggle('fast', P.prefs.fast);
  };
  showMode();
  $('#mode').onclick = () => {
    P.prefs.fast = !P.prefs.fast;
    showMode();
    toast(P.prefs.fast ? 'Modo rápido: cada foto se agrega sola si se encuentra la hoja' : 'Modo revisar: ajustas las esquinas de cada foto', 2400);
  };
  $('#hd').onclick = async () => {
    // Abre la cámara normal del teléfono: foto con toda la resolución, enfoque y HDR del sistema.
    paused = true;
    const files = await pickFiles('image/*', false, 'environment');
    if (files[0]) await withBusy('Cargando foto…', async () => { const c = await blobToCanvas(files[0], 3600); busy(false); await handleCanvas(c); });
    paused = false;
  };
  $('#torch').onclick = async () => {
    torchOn = !torchOn;
    try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); $('#torch').classList.toggle('on', torchOn); } catch { toast('La linterna no está disponible'); }
  };

  await updateCount();
  if (!navigator.mediaDevices?.getUserMedia) {
    showFallback(window.isSecureContext ? 'Este navegador no permite usar la cámara dentro de la app.' : 'La cámara solo funciona cuando la app se abre por HTTPS.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } },
    });
    if (current !== state) { stop(); return; }
    video.srcObject = stream;
    await video.play().catch(() => {});
    track = stream.getVideoTracks()[0];
    try { if (track.getCapabilities?.().torch) $('#torch').classList.remove('hidden'); } catch { /* sin linterna */ }
    timer = setInterval(loop, 280);
    // Resolución real que entrega la cámara (en algunos iPhone es menor que la de la app de Cámara).
    const showRes = () => {
      const w = video.videoWidth, h = video.videoHeight;
      if (!w) return;
      const mp = (w * h / 1e6).toFixed(1);
      const el = $('.cam-res');
      if (!el) return;
      el.textContent = Math.max(w, h) < 2500 ? `Cámara ${w}×${h} (${mp} MP) · para letra chica usa HD` : `Cámara ${w}×${h} (${mp} MP)`;
      el.classList.remove('hidden');
    };
    video.addEventListener('resize', showRes);
    showRes();
  } catch (e) {
    console.warn(e);
    showFallback(e?.name === 'NotAllowedError' ? 'No se dio permiso para usar la cámara. Puedes activarlo en los ajustes del navegador o usar la cámara del teléfono.' : 'No se pudo abrir la cámara.');
  }
}

// ---------- DOCUMENTO ----------
async function DocScreen(state) {
  const doc = await db.getDoc(state.docId);
  if (!doc) { go({ screen: 'home' }, true); return; }
  document.title = doc.name;
  const pages = await P.loadPages(doc);
  let sorting = !!state.sorting;
  const thumbs = {};
  for (const p of pages) { const b = await db.getBlob(p.thumbId); if (b) thumbs[p.id] = blobUrl(b); }

  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" id="back" aria-label="Volver">${icon.back}</button>
      <button class="title-btn" id="rename"><b>${esc(doc.name)}</b>${icon.edit}</button>
      <button class="icon-btn" id="more" aria-label="Más opciones">${icon.more}</button>
    </header>
    <main class="content">
      <div class="doc-meta"><span>${pages.length} ${pages.length === 1 ? 'página' : 'páginas'} · ${fmtDate(doc.updated)}</span>
        ${pages.length > 1 ? `<button class="chip ${sorting ? 'on' : ''}" id="sort">${icon.sort}<span>${sorting ? 'Terminar' : 'Ordenar'}</span></button>` : ''}</div>
      <div class="grid ${sorting ? 'sorting' : ''}">
        ${pages.map((p, i) => `
          <div class="tile" data-id="${p.id}">
            <button class="tile-img" data-open="${p.id}">${thumbs[p.id] ? `<img src="${thumbs[p.id]}" alt="Página ${i + 1}">` : ''}</button>
            <span class="tile-n">${i + 1}</span>
            ${sorting ? `<div class="tile-move">
              <button class="mini" data-mv="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Mover antes">${icon.left}</button>
              <button class="mini" data-mv="1" data-i="${i}" ${i === pages.length - 1 ? 'disabled' : ''} aria-label="Mover después">${icon.right}</button></div>` : ''}
          </div>`).join('')}
        <button class="tile add" id="addTile">${icon.plus}<span>Agregar</span></button>
      </div>
    </main>
    <footer class="dock actions">
      <button class="act" id="pdf" ${pages.length ? '' : 'disabled'}>${icon.pdf}<span>PDF</span></button>
      <button class="act" id="jpg" ${pages.length ? '' : 'disabled'}>${icon.image}<span>JPG</span></button>
      <button class="act" id="ocrAll" ${pages.length ? '' : 'disabled'}>${icon.text}<span>Texto</span></button>
      <button class="act" id="addBtn">${icon.plus}<span>Agregar</span></button>
    </footer>`;

  $('#back').onclick = () => history.back();
  $('#rename').onclick = async () => {
    const v = await promptDialog('Nombre del documento', doc.name);
    if (v) { doc.name = v; doc.updated = Date.now(); await db.putDoc(doc); render(current); }
  };
  $('#sort') && ($('#sort').onclick = () => { history.replaceState({ ...state, sorting: !sorting }, '', '#doc'); render(history.state); });
  $('.grid').addEventListener('click', async e => {
    const mv = e.target.closest('[data-mv]');
    if (mv) {
      const i = +mv.dataset.i, j = i + +mv.dataset.mv;
      [doc.pageIds[i], doc.pageIds[j]] = [doc.pageIds[j], doc.pageIds[i]];
      doc.updated = Date.now();
      await db.putDoc(doc);
      render(current);
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open && !sorting) go({ screen: 'page', docId: doc.id, pageId: open.dataset.open });
  });
  const add = async () => {
    const v = await sheet(`
      <h3>Agregar páginas</h3>
      <button class="menu-item" data-v="cam">${icon.camera}<span><b>Escanear con la cámara</b></span></button>
      <button class="menu-item" data-v="imp">${icon.file}<span><b>Importar fotos o PDF</b></span></button>`);
    if (v === 'cam') go({ screen: 'camera', docId: doc.id, fromDoc: true });
    if (v === 'imp') importInto(doc);
  };
  $('#addTile').onclick = add;
  $('#addBtn').onclick = add;
  $('#pdf').onclick = () => exportSheet(doc, pages, 'pdf');
  $('#jpg').onclick = () => exportSheet(doc, pages, 'jpg');
  $('#ocrAll').onclick = () => ocrSheet(doc, pages);
  $('#more').onclick = async () => {
    const v = await sheet(`
      <h3>${esc(doc.name)}</h3>
      <button class="menu-item" data-v="rename">${icon.edit}<span><b>Cambiar nombre</b></span></button>
      <button class="menu-item danger" data-v="del">${icon.trash}<span><b>Borrar documento</b></span></button>`);
    if (v === 'rename') $('#rename').click();
    if (v === 'del' && await confirmDialog('¿Borrar el documento?', `Se borrarán “${doc.name}” y sus ${pages.length} páginas de este teléfono. No se puede deshacer.`, 'Borrar', true)) {
      await db.deleteDoc(doc);
      toast('Documento borrado');
      go({ screen: 'home' }, true);
    }
  };
}

async function exportSheet(doc, pages, kind) {
  const paper = P.prefs.paper;
  const v = await sheet(`
    <h3>${kind === 'pdf' ? 'Exportar PDF' : 'Exportar imágenes JPG'}</h3>
    <form class="stack" id="ex">
      ${kind === 'pdf' ? `<fieldset class="seg"><legend>Tamaño de hoja</legend>
        <label><input type="radio" name="paper" value="carta" ${paper === 'carta' ? 'checked' : ''}><span>Carta</span></label>
        <label><input type="radio" name="paper" value="oficio" ${paper === 'oficio' ? 'checked' : ''}><span>Oficio</span></label></fieldset>` : ''}
      <fieldset class="seg"><legend>Calidad</legend>
        <label><input type="radio" name="q" value="high" checked><span>Alta</span></label>
        <label><input type="radio" name="q" value="light"><span>Ligera (WhatsApp)</span></label></fieldset>
      <div class="row end"><button type="button" class="btn ghost" data-v="">Cancelar</button>
      <button class="btn primary" type="submit">Preparar</button></div>
    </form>`, (wrap, close) => {
    $('#ex', wrap).onsubmit = e => {
      e.preventDefault();
      const f = new FormData(e.target);
      close(JSON.stringify({ paper: f.get('paper') || 'carta', light: f.get('q') === 'light' }));
    };
  });
  if (!v) return;
  const opts = JSON.parse(v);
  if (kind === 'pdf') P.prefs.paper = opts.paper;
  const files = await withBusy('Preparando…', say => kind === 'pdf' ? P.exportPdf(doc, pages, opts, say).then(f => [f]) : P.exportJpgs(doc, pages, opts));
  if (!files) return;
  const total = files.reduce((s, f) => s + f.size, 0);
  const share = P.canShareFiles(files);
  const a = await sheet(`
    <h3>Listo</h3>
    <p class="muted">${files.length === 1 ? esc(files[0].name) : `${files.length} imágenes`} · ${fmtSize(total)}</p>
    <div class="stack">
      ${share ? `<button class="btn primary" data-v="share">${icon.share}<span>Compartir (WhatsApp, correo, Drive…)</span></button>` : ''}
      <button class="btn ${share ? 'ghost' : 'primary'}" data-v="save">${icon.download}<span>Guardar en el teléfono</span></button>
    </div>`);
  if (a === 'share') {
    try { await P.shareFiles(files, doc.name); } catch (e) { toast('No se pudo compartir; se guardará en el teléfono.'); P.downloadFiles(files); }
  }
  if (a === 'save') P.downloadFiles(files);
}

async function runOcr(page, say) {
  if (page.ocr != null) return page.ocr;
  const blob = await db.getBlob(page.outId);
  if (!navigator.onLine && !ocr.ocrReady()) throw new Error('La primera lectura de texto necesita internet para descargar el idioma español.');
  const text = await ocr.recognize(blob, say);
  page.ocr = text;
  await db.putPage(page);
  return text;
}

async function ocrSheet(doc, pages) {
  const text = await withBusy('Preparando lectura de texto…', async say => {
    const parts = [];
    for (let i = 0; i < pages.length; i++) {
      const t = await runOcr(pages[i], m => say(pages.length > 1 ? `Página ${i + 1} de ${pages.length}: ${m}` : m));
      parts.push(pages.length > 1 ? `— Página ${i + 1} —\n${t}` : t);
    }
    const all = parts.join('\n\n');
    if (doc) {
      // El texto de todas las páginas leídas sirve para buscar en la biblioteca.
      const fresh = await db.getDoc(doc.id);
      const allPages = await P.loadPages(fresh);
      fresh.text = allPages.map(p => p.ocr || '').join(' ').slice(0, 30000);
      await db.putDoc(fresh);
    }
    return all;
  });
  if (text == null) return;
  sheet(`
    <h3>Texto reconocido</h3>
    <textarea class="input ocr-text" rows="12">${esc(text || '(No se encontró texto)')}</textarea>
    <p class="muted small">Revisa el texto: el reconocimiento puede tener errores, sobre todo con letra a mano.</p>
    <div class="row end">
      <button class="btn ghost" data-v="">Cerrar</button>
      ${navigator.share ? `<button class="btn ghost" id="shareTxt">${icon.share}<span>Compartir</span></button>` : ''}
      <button class="btn primary" id="copyTxt">${icon.copy}<span>Copiar</span></button>
    </div>`, wrap => {
    const ta = $('textarea', wrap);
    $('#copyTxt', wrap).onclick = async () => {
      try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
      toast('Texto copiado');
    };
    const sh = $('#shareTxt', wrap);
    if (sh) sh.onclick = () => navigator.share({ text: ta.value }).catch(() => {});
  });
}

// ---------- PÁGINA ----------
async function PageScreen(state) {
  const doc = await db.getDoc(state.docId);
  const page = doc && await db.getPage(state.pageId);
  if (!page) { history.back(); return; }
  const idx = doc.pageIds.indexOf(page.id);
  let srcCanvas = null;
  const getSrc = async () => (srcCanvas ||= await blobToCanvas(await db.getBlob(page.srcId), 4000));

  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" id="back" aria-label="Volver">${icon.back}</button>
      <b class="bar-title">Página ${idx + 1} de ${doc.pageIds.length}</b>
      <button class="icon-btn danger" id="del" aria-label="Borrar página">${icon.trash}</button>
    </header>
    <main class="page-view">
      <button class="nav prev" ${idx === 0 ? 'disabled' : ''} aria-label="Página anterior">${icon.left}</button>
      <img id="pimg" alt="Página ${idx + 1}">
      <button class="nav next" ${idx === doc.pageIds.length - 1 ? 'disabled' : ''} aria-label="Página siguiente">${icon.right}</button>
    </main>
    <div class="filters">${FILTERS.map(f => `<button class="chip ${page.filter === f.id ? 'on' : ''}" data-f="${f.id}">${f.name}</button>`).join('')}</div>
    <footer class="dock actions">
      <button class="act" id="rl">${icon.rotL}<span>Girar</span></button>
      <button class="act" id="rr">${icon.rotR}<span>Girar</span></button>
      <button class="act" id="crop">${icon.crop}<span>Recortar</span></button>
      <button class="act" id="txt">${icon.text}<span>Texto</span></button>
    </footer>`;

  const show = async () => {
    revokeAll();
    const b = await db.getBlob(page.outId);
    $('#pimg').src = blobUrl(b);
  };
  await show();
  const touch = async () => { doc.updated = Date.now(); await db.putDoc(doc); };
  const rerender = msg => withBusy(msg, async () => { await P.renderPage(page, await getSrc()); await touch(); await show(); });

  $('#back').onclick = () => history.back();
  $('.prev').onclick = () => go({ screen: 'page', docId: doc.id, pageId: doc.pageIds[idx - 1] }, true);
  $('.next').onclick = () => go({ screen: 'page', docId: doc.id, pageId: doc.pageIds[idx + 1] }, true);
  $('.filters').onclick = async e => {
    const f = e.target.closest('[data-f]')?.dataset.f;
    if (!f || f === page.filter) return;
    page.filter = f; P.prefs.filter = f;
    $$('.filters .chip').forEach(c => c.classList.toggle('on', c.dataset.f === f));
    await rerender('Aplicando filtro…');
  };
  $('#rl').onclick = () => { page.rot = ((page.rot || 0) + 3) % 4; rerender('Girando…'); };
  $('#rr').onclick = () => { page.rot = ((page.rot || 0) + 1) % 4; rerender('Girando…'); };
  $('#crop').onclick = async () => {
    const src = await withBusy('Abriendo…', getSrc);
    if (!src) return;
    const q = await cropEditor(src, page.quad);
    if (q) { page.quad = q; await rerender('Enderezando…'); }
  };
  $('#txt').onclick = () => ocrSheet(doc, [page]);
  $('#del').onclick = async () => {
    if (!await confirmDialog('¿Borrar esta página?', 'Se quitará del documento. No se puede deshacer.', 'Borrar', true)) return;
    doc.pageIds.splice(idx, 1);
    doc.updated = Date.now();
    await db.putDoc(doc);
    await db.deletePage(page);
    toast('Página borrada');
    history.back();
  };
  // Deslizar a los lados para cambiar de página.
  let sx = null;
  const view = $('.page-view');
  view.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  view.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (dx > 70 && idx > 0) $('.prev').click();
    if (dx < -70 && idx < doc.pageIds.length - 1) $('.next').click();
  });
}

// ---------- inicio ----------
db.askPersist();
ocr.warmUp();
history.replaceState({ screen: 'home' }, '', location.pathname + location.search + '#home');
render({ screen: 'home' });
