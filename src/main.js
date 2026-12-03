import './style.css';
import * as db from './db.js';
import { icon } from './icons.js';
import { FILTERS, blobToCanvas, detectQuad, defaultQuad, fullQuad, makeCanvas, scaleCanvas, orderQuad, sharpness } from './vision.js';
import * as P from './pages.js';
import * as ocr from './ocr.js';
import { registerSW } from 'virtual:pwa-register';

const app = document.getElementById('app');
const VERSION = '2.3.0';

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
async function Home(state = {}) {
  document.title = 'Nexus 360 Scanner';
  const docs = await db.getAllDocs();
  const selecting = !!state.selecting && docs.length > 0;
  const sel = new Set();
  app.innerHTML = `
    <header class="bar home-bar">
      ${selecting ? `<button class="icon-btn" id="selCancel" aria-label="Cancelar selección">${icon.close}</button>
        <b class="bar-title" id="selTitle">Elige documentos</b><span class="icon-btn"></span>`
      : `<div class="brand"><img src="./icon.svg" alt="" width="34" height="34"><div><b>Nexus 360</b><span>Scanner <em class="ver">v${VERSION}</em></span></div></div>
      <div class="row nowrap">${docs.length ? `<button class="icon-btn" id="selStart" aria-label="Seleccionar documentos">${icon.select}</button>` : ''}
      <button class="icon-btn" id="about" aria-label="Acerca de">${icon.info}</button></div>`}
    </header>
    <main class="content">
      <label class="search">${icon.search}<input id="q" type="search" placeholder="Buscar documentos" autocomplete="off"></label>
      ${selecting ? '<p class="muted small sel-hint">Toca los documentos en el orden en que quieres unirlos.</p>' : ''}
      <div id="list" class="doc-list ${selecting ? 'selecting' : ''}"></div>
    </main>
    ${selecting ? `<footer class="dock actions">
      <button class="act" id="mMerge" disabled>${icon.merge}<span>Unir</span></button>
      <button class="act" id="mShare" disabled>${icon.share}<span>Compartir</span></button>
      <button class="act danger" id="mDel" disabled>${icon.trash}<span>Borrar</span></button>
    </footer>` : `<footer class="dock">
      <button class="btn ghost" id="import">${icon.file}<span>Importar</span></button>
      <button class="btn primary big" id="scan">${icon.camera}<span>Escanear</span></button>
    </footer>`}`;
  const thumbs = {};
  for (const d of docs) {
    const first = d.pageIds[0] && await db.getPage(d.pageIds[0]);
    if (first?.thumbId) { const b = await db.getBlob(first.thumbId); if (b) thumbs[d.id] = blobUrl(b); }
  }
  const order = id => [...sel].indexOf(id) + 1;
  const draw = q => {
    const term = q.trim().toLowerCase();
    const list = docs.filter(d => !term || d.name.toLowerCase().includes(term) || (d.text || '').toLowerCase().includes(term));
    $('#list').innerHTML = list.length ? list.map(d => `
      <div class="doc-row">
        <button class="doc-item ${sel.has(d.id) ? 'sel' : ''}" data-id="${d.id}">
          <span class="doc-thumb">${thumbs[d.id] ? `<img src="${thumbs[d.id]}" alt="">` : icon.file}${sel.has(d.id) ? `<i class="sel-n">${order(d.id)}</i>` : ''}</span>
          <span class="doc-info"><b>${esc(d.name)}</b><small>${fmtDate(d.updated)} · ${d.pageIds.length} ${d.pageIds.length === 1 ? 'página' : 'páginas'}</small></span>
        </button>
        ${selecting || !d.pageIds.length ? '' : `<button class="icon-btn row-share" data-share="${d.id}" aria-label="Compartir ${esc(d.name)}">${icon.share}</button>`}
      </div>`).join('') : (docs.length ? `<p class="empty">No hay documentos con “${esc(q)}”.</p>` : `
      <div class="empty-state">
        <div class="empty-art">${icon.scan}</div>
        <h2>Tu biblioteca está vacía</h2>
        <p>Toca <b>Escanear</b> para fotografiar una hoja: la app encuentra los bordes, la endereza y la limpia. También puedes importar fotos o un PDF.</p>
        <p class="muted small">Todo se guarda solo en este teléfono.</p>
      </div>`);
    if (selecting) {
      $('#selTitle').textContent = sel.size ? `${sel.size} ${sel.size === 1 ? 'elegido' : 'elegidos'}` : 'Elige documentos';
      $('#mMerge').disabled = sel.size < 2;
      $('#mShare').disabled = $('#mDel').disabled = sel.size === 0;
    }
  };
  draw('');
  $('#q').addEventListener('input', e => draw(e.target.value));
  $('#list').addEventListener('click', e => {
    const sh = e.target.closest('[data-share]');
    if (sh) { const d = docs.find(x => x.id === sh.dataset.share); if (d) shareFlow([d]); return; }
    const b = e.target.closest('.doc-item');
    if (!b) return;
    if (selecting) { sel.has(b.dataset.id) ? sel.delete(b.dataset.id) : sel.add(b.dataset.id); draw($('#q').value); }
    else go({ screen: 'doc', docId: b.dataset.id });
  });
  if (!selecting) {
    $('#scan').onclick = () => go({ screen: 'camera' });
    $('#import').onclick = () => importInto(null);
    $('#about').onclick = about;
    $('#selStart') && ($('#selStart').onclick = () => go({ screen: 'home', selecting: true }));
    return;
  }
  const chosen = () => [...sel].map(id => docs.find(d => d.id === id)).filter(Boolean);
  $('#selCancel').onclick = () => history.back();
  $('#mShare').onclick = () => shareFlow(chosen());
  $('#mMerge').onclick = async () => {
    const list = chosen();
    const r = await mergeDialog(list, `${list[0].name} (unido)`);
    if (!r) return;
    const nd = await withBusy('Uniendo documentos…', async say => {
      const nd = await P.newDoc(r.name);
      await P.appendDocs(nd, list, say);
      if (r.removeOriginals) for (const d of list) await db.deleteDoc(d);
      return nd;
    });
    if (!nd) return;
    toast(`Listo: ${nd.pageIds.length} páginas en “${nd.name}”`, 3200);
    go({ screen: 'doc', docId: nd.id }, true);
  };
  $('#mDel').onclick = async () => {
    const list = chosen();
    const pages = list.reduce((s, d) => s + d.pageIds.length, 0);
    if (!await confirmDialog(`¿Borrar ${list.length} ${list.length === 1 ? 'documento' : 'documentos'}?`, `Se borrarán ${pages} páginas de este teléfono. No se puede deshacer.`, 'Borrar', true)) return;
    await withBusy('Borrando…', async () => { for (const d of list) await db.deleteDoc(d); });
    toast('Documentos borrados');
    go({ screen: 'home' }, true);
  };
}

// Nombre del documento unido y si se borran los originales.
function mergeDialog(list, defName, intoExisting = false) {
  return new Promise(resolve => {
    sheet(`
      <h3>${intoExisting ? 'Agregar documentos al final' : `Unir ${list.length} documentos`}</h3>
      <p class="muted small">${list.map((d, i) => `${i + 1}. ${esc(d.name)} (${d.pageIds.length} pág.)`).join('<br>')}</p>
      <form class="stack" id="mf">
        ${intoExisting ? '' : `<label class="small muted">Nombre del documento nuevo<input class="input" name="name" value="${esc(defName)}" maxlength="120" autocomplete="off"></label>`}
        <label class="check"><input type="checkbox" name="rm"><span>Borrar los documentos originales después de unir</span></label>
        <div class="row end"><button type="button" class="btn ghost" data-v="">Cancelar</button>
        <button class="btn primary" type="submit">${icon.merge}<span>Unir</span></button></div>
      </form>`, (wrap, close) => {
      $('#mf', wrap).onsubmit = e => {
        e.preventDefault();
        const f = new FormData(e.target);
        close('ok');
        resolve({ name: (f.get('name') || '').trim() || defName, removeOriginals: !!f.get('rm') });
      };
    }).then(v => { if (v !== 'ok') resolve(null); });
  });
}

async function importInto(doc) {
  const v = await sheet(`
    <h3>Importar</h3>
    <button class="menu-item" data-v="img">${icon.image}<span><b>Fotos de la galería</b><small>Se detectan los bordes de cada hoja</small></span></button>
    <button class="menu-item" data-v="pdf">${icon.pdf}<span><b>Archivo PDF</b><small>Puedes elegir varios: se unen en un solo documento</small></span></button>
    <button class="menu-item" data-v="cam">${icon.camera}<span><b>Cámara del teléfono</b><small>Usa la app de cámara normal</small></span></button>`);
  if (!v) return;
  const files = v === 'pdf' ? await pickFiles('application/pdf,.pdf', true)
    : v === 'cam' ? await pickFiles('image/*', false, 'environment')
      : await pickFiles('image/*', true);
  if (!files.length) return;
  const ok = await withBusy('Importando…', async say => {
    const canvases = [];
    if (v === 'pdf') for (const f of files) canvases.push(...await P.importPdf(f, m => say(files.length > 1 ? `${f.name}: ${m}` : m)));
    else canvases.push(...await P.importImages(files, say));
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
          <button class="hd-btn auto-btn" id="auto" aria-label="Captura automática">AUTO</button>
          <button class="hd-btn" id="hd" aria-label="Foto en máxima calidad con la cámara del teléfono">HD</button>
        </span>
      </header>
      <div class="cam-res hidden"></div>
      <div class="cam-auto hidden"></div>
      <footer class="cam-bottom">
        <button class="cam-side" id="gallery" aria-label="Fotos de la galería">${icon.image}</button>
        <button class="shutter" id="shot" aria-label="Tomar foto"><span></span></button>
        <button class="cam-side done" id="done" aria-label="Terminar"><span class="count">0</span></button>
      </footer>
    </div>`;
  const video = $('video'), overlay = $('.cam-overlay'), msg = $('.cam-msg');
  let stream = null, timer = null, track = null, torchOn = false, paused = false, lastQ = null, shooting = false;
  // Captura automática: la hoja debe quedarse quieta unos cuadros; después de tomarla hay que
  // cambiar de hoja (o moverla) para que se tome la siguiente, así no se repite la misma página.
  let rawQ = null, steady = 0, missed = 0, armed = true, takenQ = null;
  const STEADY_NEEDED = 4;

  const nextVideoFrame = () => new Promise(r => {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => r());
    else setTimeout(r, 60);
  });
  // Toma `count` cuadros seguidos del video y devuelve una copia del más nítido.
  const sharpestFrame = async count => {
    let best = null, bestS = -1;
    for (let k = 0; k < count; k++) {
      if (k) await Promise.race([nextVideoFrame(), new Promise(r => setTimeout(r, 120))]);
      const w = video.videoWidth, h = video.videoHeight;
      const s = sharpness(video, w, h);
      if (s > bestS) {
        bestS = s;
        if (!best || best.width !== w || best.height !== h) best = makeCanvas(w, h);
        best.getContext('2d').drawImage(video, 0, 0, w, h);
      }
    }
    return best;
  };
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
    clearTimeout(timer); timer = null;
    stream?.getTracks().forEach(t => t.stop()); stream = null;
  };
  cleanup = stop;

  const drawQuad = (q, progress = 0) => {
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
    // Mientras la hoja se queda quieta el relleno se hace más intenso (captura automática).
    g.fillStyle = `rgba(61,219,195,${(0.18 + 0.32 * progress).toFixed(2)})`; g.fill();
    g.lineWidth = 3 + 2 * progress; g.strokeStyle = '#3DDBC3'; g.stroke();
  };

  const autoMsg = text => {
    const el = $('.cam-auto');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('hidden', !text || !P.prefs.auto);
  };
  const quadMove = (a, b) => {
    const big = Math.max(video.videoWidth, video.videoHeight) || 1;
    return Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]))) / big;
  };

  const loop = () => {
    if (paused || shooting || !video.videoWidth || video.readyState < 2) return;
    // En vivo no se afina la orilla (va más rápido); se afina en la foto tomada.
    const q = detectQuad(video, video.videoWidth, video.videoHeight, false);
    if (q && lastQ) lastQ = q.map((p, i) => [lastQ[i][0] * 0.5 + p[0] * 0.5, lastQ[i][1] * 0.5 + p[1] * 0.5]);
    else lastQ = q;
    if (!q) {
      steady = 0; rawQ = null;
      if (++missed >= 2) armed = true; // se quitó la hoja: la siguiente se toma sola
      drawQuad(null);
      autoMsg('Buscando la hoja…');
      return;
    }
    missed = 0;
    steady = rawQ && quadMove(q, rawQ) < 0.012 ? steady + 1 : 0;
    rawQ = q;
    if (!armed && takenQ && quadMove(q, takenQ) > 0.06) armed = true; // se movió o cambió la hoja
    if (!P.prefs.auto) { drawQuad(lastQ); return; }
    if (!armed) { drawQuad(lastQ); autoMsg('Lista · cambia de hoja'); return; }
    drawQuad(lastQ, Math.min(1, steady / STEADY_NEEDED));
    autoMsg(steady ? 'No te muevas…' : 'Sostén el teléfono quieto');
    if (steady >= STEADY_NEEDED) {
      armed = false; takenQ = q; steady = 0;
      navigator.vibrate?.(30);
      shoot();
    }
  };
  // Detección continua: la siguiente vuelta empieza poco después de terminar la anterior.
  const tick = () => {
    if (!stream) return;
    const t = performance.now();
    try { loop(); } catch (e) { console.warn(e); }
    timer = setTimeout(tick, Math.max(40, 180 - (performance.now() - t)));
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
    // La hoja que sigue frente a la cámara ya se tomó: la captura automática espera otra.
    armed = false; takenQ = rawQ; steady = 0;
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
  $('#shot').onclick = () => {
    // Disparo manual: la hoja que está en la cámara ya no se vuelve a tomar sola.
    armed = false; takenQ = rawQ;
    shoot();
  };
  async function shoot() {
    if (!stream || !video.videoWidth || shooting) return;
    shooting = true;
    try {
      document.querySelector('.camera').classList.add('flash');
      setTimeout(() => document.querySelector('.camera')?.classList.remove('flash'), 180);
      // En Android se toma la foto con toda la resolución del sensor.
      if (track && 'ImageCapture' in window) {
        try {
          const blob = await new window.ImageCapture(track).takePhoto();
          await handleCanvas(await blobToCanvas(blob, 3600));
          return;
        } catch { /* se usa el cuadro del video */ }
      }
      // iPhone (Safari no tiene ImageCapture): se usa el cuadro del video. Al tocar el botón el
      // teléfono se mueve, así que se revisan varios cuadros seguidos y se queda el más nítido.
      paused = true;
      await handleCanvas(scaleCanvas(await sharpestFrame(6), 3600));
    } finally { shooting = false; steady = 0; }
  }
  const showAuto = () => {
    $('#auto').classList.toggle('on', P.prefs.auto);
    if (!P.prefs.auto) autoMsg('');
  };
  showAuto();
  $('#auto').onclick = () => {
    P.prefs.auto = !P.prefs.auto;
    armed = true; steady = 0;
    showAuto();
    toast(P.prefs.auto ? 'Captura automática: la foto se toma sola cuando la hoja está quieta' : 'Captura automática apagada: toma la foto con el botón', 2400);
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
    // Enfoque continuo donde el navegador lo permite (Android).
    try { if (track.getCapabilities?.().focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* sin control de enfoque */ }
    tick();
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
  const selecting = !!state.selecting && pages.length > 0;
  if (selecting) sorting = false;
  const sel = new Set();
  const thumbs = {};
  for (const p of pages) { const b = await db.getBlob(p.thumbId); if (b) thumbs[p.id] = blobUrl(b); }

  app.innerHTML = `
    <header class="bar">
      ${selecting ? `<button class="icon-btn" id="selCancel" aria-label="Cancelar selección">${icon.close}</button>
        <b class="bar-title" id="selTitle">Elige páginas</b>
        <button class="chip" id="selAll">Todas</button>`
      : `<button class="icon-btn" id="back" aria-label="Volver">${icon.back}</button>
      <button class="title-btn" id="rename"><b>${esc(doc.name)}</b>${icon.edit}</button>
      <button class="icon-btn" id="more" aria-label="Más opciones">${icon.more}</button>`}
    </header>
    <main class="content">
      <div class="doc-meta"><span>${pages.length} ${pages.length === 1 ? 'página' : 'páginas'} · ${fmtDate(doc.updated)}</span>
        ${!selecting && pages.length > 1 ? `<span class="row nowrap">
          <button class="chip" id="selStart">${icon.select}<span>Elegir</span></button>
          <button class="chip ${sorting ? 'on' : ''}" id="sort">${icon.sort}<span>${sorting ? 'Terminar' : 'Ordenar'}</span></button></span>` : ''}</div>
      <div class="grid ${sorting ? 'sorting' : ''} ${selecting ? 'selecting' : ''}">
        ${pages.map((p, i) => `
          <div class="tile" data-id="${p.id}">
            <button class="tile-img" data-open="${p.id}">${thumbs[p.id] ? `<img src="${thumbs[p.id]}" alt="Página ${i + 1}">` : ''}</button>
            <span class="tile-n">${i + 1}</span>
            ${p.sigs?.length ? `<span class="tile-sig" title="Firmada">${icon.sign}</span>` : ''}
            ${selecting ? `<span class="tile-check">${icon.check}</span>` : ''}
            ${sorting ? `<div class="tile-move">
              <button class="mini" data-mv="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Mover antes">${icon.left}</button>
              <button class="mini" data-mv="1" data-i="${i}" ${i === pages.length - 1 ? 'disabled' : ''} aria-label="Mover después">${icon.right}</button></div>` : ''}
          </div>`).join('')}
        ${selecting ? '' : `<button class="tile add" id="addTile">${icon.plus}<span>Agregar</span></button>`}
      </div>
    </main>
    ${selecting ? `<footer class="dock actions">
      <button class="act" id="sShare" disabled>${icon.share}<span>Compartir</span></button>
      <button class="act" id="sSplit" disabled>${icon.split}<span>Separar</span></button>
      <button class="act danger" id="sDel" disabled>${icon.trash}<span>Borrar</span></button>
    </footer>` : `<footer class="dock actions">
      <button class="act share-act" id="share" ${pages.length ? '' : 'disabled'}>${icon.share}<span>Compartir</span></button>
      <button class="act" id="pdf" ${pages.length ? '' : 'disabled'}>${icon.pdf}<span>PDF</span></button>
      <button class="act" id="jpg" ${pages.length ? '' : 'disabled'}>${icon.image}<span>JPG</span></button>
      <button class="act" id="ocrAll" ${pages.length ? '' : 'disabled'}>${icon.text}<span>Texto</span></button>
      <button class="act" id="addBtn">${icon.plus}<span>Agregar</span></button>
    </footer>`}`;

  const grid = $('.grid');
  if (selecting) {
    const chosen = () => pages.filter(p => sel.has(p.id));
    const refresh = () => {
      $$('.tile', grid).forEach(t => t.classList.toggle('sel', sel.has(t.dataset.id)));
      $('#selTitle').textContent = sel.size ? `${sel.size} de ${pages.length}` : 'Elige páginas';
      $('#sShare').disabled = $('#sDel').disabled = sel.size === 0;
      $('#sSplit').disabled = sel.size === 0 || sel.size === pages.length;
      $('#selAll').textContent = sel.size === pages.length ? 'Ninguna' : 'Todas';
    };
    grid.addEventListener('click', e => {
      const t = e.target.closest('.tile');
      if (!t) return;
      sel.has(t.dataset.id) ? sel.delete(t.dataset.id) : sel.add(t.dataset.id);
      refresh();
    });
    $('#selAll').onclick = () => { if (sel.size === pages.length) sel.clear(); else pages.forEach(p => sel.add(p.id)); refresh(); };
    $('#selCancel').onclick = () => history.back();
    $('#sShare').onclick = () => shareFlow([doc], chosen(), true);
    $('#sSplit').onclick = async () => {
      const list = chosen();
      const nums = list.map(p => pages.indexOf(p) + 1);
      const name = await promptDialog(`Separar ${list.length} ${list.length === 1 ? 'página' : 'páginas'} en un documento nuevo`, `${doc.name} (pág. ${rangeText(nums)})`);
      if (!name) return;
      const nd = await withBusy('Separando…', () => P.movePagesToNewDoc(doc, list.map(p => p.id), name));
      if (!nd) return;
      toast(`Se separaron ${list.length} páginas en “${nd.name}”`, 3200);
      history.replaceState({ screen: 'doc', docId: doc.id }, '', '#doc');
      go({ screen: 'doc', docId: nd.id });
    };
    $('#sDel').onclick = async () => {
      const list = chosen();
      if (!await confirmDialog(`¿Borrar ${list.length} ${list.length === 1 ? 'página' : 'páginas'}?`, 'Se quitarán del documento. No se puede deshacer.', 'Borrar', true)) return;
      await withBusy('Borrando…', async () => {
        doc.pageIds = doc.pageIds.filter(id => !sel.has(id));
        doc.updated = Date.now();
        await db.putDoc(doc);
        for (const p of list) await db.deletePage(p);
      });
      toast('Páginas borradas');
      history.back();
    };
    return;
  }

  $('#back').onclick = () => history.back();
  $('#rename').onclick = async () => {
    const v = await promptDialog('Nombre del documento', doc.name);
    if (v) { doc.name = v; doc.updated = Date.now(); await db.putDoc(doc); render(current); }
  };
  $('#sort') && ($('#sort').onclick = () => { history.replaceState({ ...state, sorting: !sorting }, '', '#doc'); render(history.state); });
  $('#selStart') && ($('#selStart').onclick = () => go({ screen: 'doc', docId: doc.id, selecting: true }));
  grid.addEventListener('click', async e => {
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
      <button class="menu-item" data-v="imp">${icon.file}<span><b>Importar fotos o PDF</b></span></button>
      <button class="menu-item" data-v="docs">${icon.merge}<span><b>Unir con otro documento</b><small>Sus páginas se agregan al final de este</small></span></button>`);
    if (v === 'cam') go({ screen: 'camera', docId: doc.id, fromDoc: true });
    if (v === 'imp') importInto(doc);
    if (v === 'docs') mergeInto(doc);
  };
  $('#addTile').onclick = add;
  $('#addBtn').onclick = add;
  $('#share').onclick = () => shareFlow([doc], pages);
  $('#pdf').onclick = () => exportSheet(doc, pages, 'pdf');
  $('#jpg').onclick = () => exportSheet(doc, pages, 'jpg');
  $('#ocrAll').onclick = () => ocrSheet(doc, pages);
  $('#more').onclick = async () => {
    const v = await sheet(`
      <h3>${esc(doc.name)}</h3>
      <button class="menu-item" data-v="rename">${icon.edit}<span><b>Cambiar nombre</b></span></button>
      <button class="menu-item" data-v="merge">${icon.merge}<span><b>Unir con otro documento</b><small>Agrega sus páginas al final de este</small></span></button>
      ${pages.length > 1 ? `<button class="menu-item" data-v="pick">${icon.split}<span><b>Dividir: elegir páginas</b><small>Las páginas elegidas pasan a un documento nuevo</small></span></button>
      <button class="menu-item" data-v="each">${icon.split}<span><b>Dividir: una página por documento</b><small>Se hace una copia de cada página; este documento no cambia</small></span></button>` : ''}
      <button class="menu-item danger" data-v="del">${icon.trash}<span><b>Borrar documento</b></span></button>`);
    if (v === 'rename') $('#rename').click();
    if (v === 'merge') mergeInto(doc);
    if (v === 'pick') go({ screen: 'doc', docId: doc.id, selecting: true });
    if (v === 'each') {
      if (!await confirmDialog('¿Una página por documento?', `Se crearán ${pages.length} documentos nuevos, uno por página. “${doc.name}” se queda como está.`, 'Dividir')) return;
      const n = await withBusy('Dividiendo…', async say => {
        // Del último al primero, para que en la biblioteca queden en orden (pág. 1 arriba).
        for (let i = pages.length - 1; i >= 0; i--) {
          say(`Página ${pages.length - i} de ${pages.length}…`);
          const nd = await P.newDoc(`${doc.name} (pág. ${i + 1})`);
          await P.addPagesToDoc(nd, [await P.copyPage(pages[i], nd.id)]);
        }
        return pages.length;
      });
      if (n) { toast(`Se crearon ${n} documentos`, 3000); go({ screen: 'home' }); }
    }
    if (v === 'del' && await confirmDialog('¿Borrar el documento?', `Se borrarán “${doc.name}” y sus ${pages.length} páginas de este teléfono. No se puede deshacer.`, 'Borrar', true)) {
      await db.deleteDoc(doc);
      toast('Documento borrado');
      go({ screen: 'home' }, true);
    }
  };
}

// "1-3, 5" a partir de números de página.
function rangeText(nums) {
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}-${nums[j]}` : `${nums[i]}`);
    i = j;
  }
  return out.join(', ');
}

// Elegir otros documentos y agregar sus páginas al final de este.
async function mergeInto(doc) {
  const others = (await db.getAllDocs()).filter(d => d.id !== doc.id && d.pageIds.length);
  if (!others.length) { toast('No hay otros documentos para unir'); return; }
  const picked = await new Promise(resolve => {
    const order = [];
    sheet(`
      <h3>Unir con “${esc(doc.name)}”</h3>
      <p class="muted small">Toca los documentos en el orden en que quieres agregarlos al final.</p>
      <div class="pick-list">${others.map(d => `<button type="button" class="pick" data-id="${d.id}"><i></i><span><b>${esc(d.name)}</b><small>${d.pageIds.length} ${d.pageIds.length === 1 ? 'página' : 'páginas'} · ${fmtDate(d.updated)}</small></span></button>`).join('')}</div>
      <div class="row end"><button class="btn ghost" data-v="">Cancelar</button><button class="btn primary" id="pickOk" disabled>Siguiente</button></div>`, (wrap, close) => {
      $('.pick-list', wrap).onclick = e => {
        const b = e.target.closest('.pick');
        if (!b) return;
        const k = order.indexOf(b.dataset.id);
        k >= 0 ? order.splice(k, 1) : order.push(b.dataset.id);
        $$('.pick', wrap).forEach(x => { const n = order.indexOf(x.dataset.id); x.classList.toggle('on', n >= 0); $('i', x).textContent = n >= 0 ? n + 1 : ''; });
        $('#pickOk', wrap).disabled = !order.length;
      };
      $('#pickOk', wrap).onclick = () => { close('ok'); resolve(order.map(id => others.find(d => d.id === id))); };
    }).then(v => { if (v !== 'ok') resolve(null); });
  });
  if (!picked) return;
  const r = await mergeDialog(picked, doc.name, true);
  if (!r) return;
  const n = await withBusy('Uniendo…', async say => {
    const n = await P.appendDocs(doc, picked, say);
    if (r.removeOriginals) for (const d of picked) await db.deleteDoc(d);
    return n;
  });
  if (n == null) return;
  toast(`Se agregaron ${n} páginas`, 3000);
  render(current);
}

// ---------- COMPARTIR ----------
// Un toque: arma el PDF y abre el menú del teléfono (WhatsApp, Correo, Drive…).
async function shareFlow(docs, pagesOfSingle, alreadyPicked = false) {
  const single = docs.length === 1;
  const v = await sheet(`
    <h3>Compartir ${single ? `“${esc(docs[0].name)}”` : `${docs.length} documentos`}</h3>
    <button class="menu-item" data-v="wa">${icon.share}<span><b>WhatsApp o mensajes</b><small>PDF ligero, se envía rápido</small></span></button>
    <button class="menu-item" data-v="mail">${icon.pdf}<span><b>Correo o Drive</b><small>PDF en alta calidad</small></span></button>
    ${single ? `<button class="menu-item" data-v="jpg">${icon.image}<span><b>Como imágenes JPG</b><small>Una imagen por página</small></span></button>` : ''}
    <p class="muted small">Después eliges la app (WhatsApp, Correo, Drive…) en el menú del teléfono.</p>`);
  if (!v) return;
  // Con varias páginas, elegir cuáles se envían (todas marcadas de inicio).
  if (single && !alreadyPicked) {
    const all = pagesOfSingle || await P.loadPages(docs[0]);
    if (all.length > 1) {
      pagesOfSingle = await pickPages(all, v === 'jpg' ? 'imágenes' : 'páginas del PDF');
      if (!pagesOfSingle) return;
    } else pagesOfSingle = all;
  }
  const light = v === 'wa';
  const files = await withBusy('Preparando…', async say => {
    const out = [];
    for (const d of docs) {
      const pages = single && pagesOfSingle ? pagesOfSingle : await P.loadPages(d);
      if (!pages.length) continue;
      const nums = single ? pages.map(p => d.pageIds.indexOf(p.id) + 1) : undefined;
      if (v === 'jpg') out.push(...await P.exportJpgs(d, pages, { light: false, nums: nums?.every(n => n > 0) ? nums : undefined }));
      else out.push(await P.exportPdf(d, pages, { paper: P.prefs.paper, light }, say));
    }
    return out;
  });
  if (files?.length) deliver(files, single ? docs[0].name : 'Documentos');
}

// Cuadrícula de miniaturas para elegir qué páginas enviar.
async function pickPages(pages, what) {
  const urlsP = [];
  for (const p of pages) { const b = await db.getBlob(p.thumbId); urlsP.push(b ? blobUrl(b) : ''); }
  const sel = new Set(pages.map(p => p.id));
  return new Promise(resolve => {
    sheet(`
      <div class="pick-head"><h3>¿Qué ${what} envías?</h3><button type="button" class="chip" id="ppAll">Ninguna</button></div>
      <p class="muted small">Toca una página para quitarla o ponerla.</p>
      <div class="grid pick-grid selecting">${pages.map((p, i) => `
        <div class="tile sel" data-id="${p.id}">
          <span class="tile-img">${urlsP[i] ? `<img src="${urlsP[i]}" alt="Página ${i + 1}">` : ''}</span>
          <span class="tile-n">${i + 1}</span><span class="tile-check">${icon.check}</span>
        </div>`).join('')}</div>
      <div class="row end"><button class="btn ghost" data-v="">Cancelar</button>
      <button class="btn primary" id="ppOk">${icon.share}<span>Enviar ${pages.length}</span></button></div>`, (wrap, close) => {
      const refresh = () => {
        $$('.tile', wrap).forEach(t => t.classList.toggle('sel', sel.has(t.dataset.id)));
        const ok = $('#ppOk', wrap);
        ok.disabled = !sel.size;
        $('span', ok).textContent = sel.size ? `Enviar ${sel.size}` : 'Elige páginas';
        $('#ppAll', wrap).textContent = sel.size === pages.length ? 'Ninguna' : 'Todas';
      };
      $('.pick-grid', wrap).onclick = e => {
        const t = e.target.closest('.tile');
        if (!t) return;
        sel.has(t.dataset.id) ? sel.delete(t.dataset.id) : sel.add(t.dataset.id);
        refresh();
      };
      $('#ppAll', wrap).onclick = () => { if (sel.size === pages.length) sel.clear(); else pages.forEach(p => sel.add(p.id)); refresh(); };
      $('#ppOk', wrap).onclick = () => { close('ok'); resolve(pages.filter(p => sel.has(p.id))); };
    }).then(v => { if (v !== 'ok') resolve(null); });
  });
}

async function deliver(files, title) {
  if (!P.canShareFiles(files)) { P.downloadFiles(files); toast('Este navegador no permite compartir; se guardó en el teléfono.', 3500); return; }
  try { await P.shareFiles(files, title); return; }
  catch (e) {
    if (e?.name !== 'NotAllowedError') { toast('No se pudo compartir; se guardará en el teléfono.'); P.downloadFiles(files); return; }
  }
  // El teléfono pide un toque nuevo cuando el archivo tardó en prepararse.
  const total = files.reduce((s, f) => s + f.size, 0);
  const a = await sheet(`
    <h3>Listo para compartir</h3>
    <p class="muted">${files.length === 1 ? esc(files[0].name) : `${files.length} archivos`} · ${fmtSize(total)}</p>
    <div class="stack"><button class="btn primary" data-v="share">${icon.share}<span>Compartir</span></button>
    <button class="btn ghost" data-v="save">${icon.download}<span>Guardar en el teléfono</span></button></div>`);
  if (a === 'share') { try { await P.shareFiles(files, title); } catch { P.downloadFiles(files); } }
  if (a === 'save') P.downloadFiles(files);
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

// ---------- FIRMA (opcional) ----------
// Las firmas dibujadas se guardan en el teléfono para volver a usarlas.
const sigStore = {
  get ids() { try { return JSON.parse(localStorage.getItem('n360.sigs') || '[]'); } catch { return []; } },
  set ids(v) { localStorage.setItem('n360.sigs', JSON.stringify(v.slice(0, 4))); },
};

async function signFlow(page, rerender) {
  if (page.sigs?.length) {
    const v = await sheet(`
      <h3>Firma</h3>
      <button class="menu-item" data-v="add">${icon.sign}<span><b>Agregar otra firma</b></span></button>
      <button class="menu-item" data-v="undo">${icon.rotL}<span><b>Quitar la última firma</b></span></button>
      <button class="menu-item danger" data-v="clear">${icon.trash}<span><b>Quitar todas las firmas de esta página</b></span></button>`);
    if (!v) return;
    if (v !== 'add') {
      const gone = v === 'undo' ? [page.sigs.pop()] : page.sigs.splice(0);
      await db.deleteBlobs(gone.map(s => s.blobId));
      await rerender('Quitando firma…');
      return;
    }
  }
  const sigBlob = await chooseSignature();
  if (!sigBlob) return;
  const pageBlob = await db.getBlob(page.outId);
  const pos = await placeSignature(pageBlob, sigBlob);
  if (!pos) return;
  page.sigs = [...(page.sigs || []), { ...pos, blobId: await db.putBlob(sigBlob) }];
  await rerender('Firmando…');
  toast('Firma colocada. Se incluye al compartir o exportar.', 3000);
}

async function chooseSignature() {
  const ids = sigStore.ids;
  const saved = [];
  for (const id of ids) { const b = await db.getBlob(id); if (b) saved.push({ id, b }); }
  if (saved.length !== ids.length) sigStore.ids = saved.map(s => s.id);
  if (!saved.length) return drawNewSignature();
  const v = await sheet(`
    <h3>Elige la firma</h3>
    <div class="sig-list">${saved.map(s => `<div class="sig-item"><button class="sig-pick" data-v="use:${s.id}"><img src="${blobUrl(s.b)}" alt="Firma guardada"></button>
      <button class="icon-btn danger" data-v="del:${s.id}" aria-label="Borrar esta firma">${icon.trash}</button></div>`).join('')}</div>
    <button class="menu-item" data-v="new">${icon.plus}<span><b>Dibujar una firma nueva</b></span></button>`);
  if (!v) return null;
  if (v === 'new') return drawNewSignature();
  const [act, id] = v.split(':');
  if (act === 'del') {
    if (await confirmDialog('¿Borrar esta firma guardada?', 'Las páginas que ya firmaste no cambian.', 'Borrar', true)) {
      sigStore.ids = sigStore.ids.filter(x => x !== id);
      await db.deleteBlobs([id]);
    }
    return chooseSignature();
  }
  return saved.find(s => s.id === id)?.b || null;
}

async function drawNewSignature() {
  const blob = await signaturePad();
  if (!blob) return null;
  const id = await db.putBlob(blob);
  sigStore.ids = [id, ...sigStore.ids];
  return blob;
}

// Recuadro para dibujar la firma con el dedo.
function signaturePad() {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'sigpad';
    el.innerHTML = `
      <header class="bar dark"><button class="icon-btn" id="spX" aria-label="Cancelar">${icon.close}</button>
        <b class="bar-title">Dibuja tu firma</b><span class="icon-btn"></span></header>
      <div class="sigpad-stage"><canvas></canvas><div class="sig-line"></div><p class="sig-ph">Firma aquí con el dedo</p></div>
      <div class="sigpad-tools">
        <div class="row nowrap"><button class="ink on" data-ink="#111827" aria-label="Tinta negra"><span style="background:#111827"></span></button>
          <button class="ink" data-ink="#1d3fa8" aria-label="Tinta azul"><span style="background:#1d3fa8"></span></button></div>
        <button class="btn ghost" id="spClear">Borrar</button>
        <button class="btn primary" id="spOk">${icon.check}<span>Guardar</span></button>
      </div>`;
    document.body.appendChild(el);
    const stage = $('.sigpad-stage', el), cv = $('canvas', el);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const r = stage.getBoundingClientRect();
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const g = cv.getContext('2d');
    g.lineCap = g.lineJoin = 'round';
    let ink = '#111827', drawn = false, last = null, lastMid = null;
    const pt = e => { const b = cv.getBoundingClientRect(); return { x: (e.clientX - b.left) * dpr, y: (e.clientY - b.top) * dpr, t: e.timeStamp }; };
    const seg = p => {
      // Trazo más delgado cuando el dedo va rápido, como una pluma.
      const d = Math.hypot(p.x - last.x, p.y - last.y), dt = Math.max(1, p.t - last.t);
      const w = Math.max(1.6, Math.min(4.2, 4.6 - (d / dt) * 0.9)) * dpr;
      const mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
      g.strokeStyle = ink; g.lineWidth = w;
      g.beginPath(); g.moveTo(lastMid.x, lastMid.y); g.quadraticCurveTo(last.x, last.y, mid.x, mid.y); g.stroke();
      last = p; lastMid = mid;
    };
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId);
      last = pt(e); lastMid = last;
      g.fillStyle = ink; g.beginPath(); g.arc(last.x, last.y, 1.6 * dpr, 0, Math.PI * 2); g.fill();
      drawn = true; $('.sig-ph', el).classList.add('hidden');
    });
    cv.addEventListener('pointermove', e => {
      if (!last) return;
      const co = e.getCoalescedEvents?.();
      for (const ce of (co && co.length ? co : [e])) seg(pt(ce));
    });
    const up = () => { last = null; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    const done = v => { el.remove(); resolve(v); };
    $('#spX', el).onclick = () => done(null);
    $('#spClear', el).onclick = () => { g.clearRect(0, 0, cv.width, cv.height); drawn = false; $('.sig-ph', el).classList.remove('hidden'); };
    $$('.ink', el).forEach(b => b.onclick = () => { ink = b.dataset.ink; $$('.ink', el).forEach(x => x.classList.toggle('on', x === b)); });
    $('#spOk', el).onclick = async () => {
      if (!drawn) { toast('Primero dibuja tu firma'); return; }
      // Recorta al tamaño de la firma (fondo transparente).
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      let x0 = cv.width, y0 = cv.height, x1 = -1, y1 = -1;
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
        if (d[(y * cv.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { toast('Primero dibuja tu firma'); return; }
      const pad = Math.round(6 * dpr);
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(cv.width - 1, x1 + pad); y1 = Math.min(cv.height - 1, y1 + pad);
      const out = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
      out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
      out.toBlob(b => done(b), 'image/png');
    };
  });
}

// Colocar la firma sobre la página: arrastrar para mover, barra para el tamaño.
function placeSignature(pageBlob, sigBlob) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'crop place';
    const pu = URL.createObjectURL(pageBlob), su = URL.createObjectURL(sigBlob);
    el.innerHTML = `
      <header class="bar dark"><button class="icon-btn" id="plX" aria-label="Cancelar">${icon.close}</button>
        <b class="bar-title">Arrastra la firma a su lugar</b><span class="icon-btn"></span></header>
      <div class="crop-stage"><img class="crop-img" src="${pu}" alt="Página"><img class="sig-ov" src="${su}" alt="Firma"></div>
      <div class="place-tools">
        <label class="size-row"><span>Tamaño</span><input type="range" id="plSize" min="8" max="70" value="30"></label>
        <button class="btn primary" id="plOk">${icon.check}<span>Colocar</span></button>
      </div>`;
    document.body.appendChild(el);
    const stage = $('.crop-stage', el), img = $('.crop-img', el), sig = $('.sig-ov', el), size = $('#plSize', el);
    let box = null, pos = { x: 0.55, y: 0.78 }, w = 0.3, aspect = 0.4;
    const layout = () => {
      if (!img.naturalWidth) return;
      const sr = stage.getBoundingClientRect(), pad = 14;
      const s = Math.min((sr.width - pad * 2) / img.naturalWidth, (sr.height - pad * 2) / img.naturalHeight);
      const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
      box = { l: (sr.width - iw) / 2, t: (sr.height - ih) / 2, w: iw, h: ih };
      Object.assign(img.style, { left: box.l + 'px', top: box.t + 'px', width: iw + 'px', height: ih + 'px' });
      place();
    };
    const place = () => {
      if (!box) return;
      const sw = w * box.w, sh = sw * aspect;
      pos.x = Math.min(Math.max(pos.x, 0), 1 - w);
      pos.y = Math.min(Math.max(pos.y, 0), Math.max(0, 1 - sh / box.h));
      Object.assign(sig.style, { left: box.l + pos.x * box.w + 'px', top: box.t + pos.y * box.h + 'px', width: sw + 'px' });
    };
    img.onload = layout;
    sig.onload = () => { aspect = sig.naturalHeight / sig.naturalWidth; place(); };
    if (img.complete) layout();
    const ro = new ResizeObserver(layout); ro.observe(stage);
    size.oninput = () => { const cx = pos.x + w / 2; w = size.value / 100; pos.x = cx - w / 2; place(); };
    let drag = null;
    sig.addEventListener('pointerdown', e => { sig.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, p: { ...pos } }; sig.classList.add('active'); });
    sig.addEventListener('pointermove', e => {
      if (!drag || !box) return;
      pos = { x: drag.p.x + (e.clientX - drag.x) / box.w, y: drag.p.y + (e.clientY - drag.y) / box.h };
      place();
    });
    const up = () => { drag = null; sig.classList.remove('active'); };
    sig.addEventListener('pointerup', up); sig.addEventListener('pointercancel', up);
    const done = v => { ro.disconnect(); el.remove(); URL.revokeObjectURL(pu); URL.revokeObjectURL(su); resolve(v); };
    $('#plX', el).onclick = () => done(null);
    $('#plOk', el).onclick = () => done({ x: pos.x, y: pos.y, w });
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
      <button class="act" id="sign">${icon.sign}<span>Firmar</span></button>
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
  $('#sign').onclick = () => signFlow(page, rerender);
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
