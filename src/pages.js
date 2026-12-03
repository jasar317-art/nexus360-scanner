// Crear, procesar, importar y exportar páginas.
import * as db from './db.js';
import { blobToCanvas, canvasToBlob, detectQuad, defaultQuad, fullQuad, warp, rotateCanvas, applyFilter, scaleCanvas, makeCanvas } from './vision.js';

// Ajustes por defecto para páginas nuevas (se recuerda el último filtro usado).
export const prefs = {
  get filter() { return localStorage.getItem('n360.filter') || 'enhance'; },
  set filter(v) { localStorage.setItem('n360.filter', v); },
  get paper() { return localStorage.getItem('n360.paper') || 'carta'; },
  set paper(v) { localStorage.setItem('n360.paper', v); },
  get fast() { return localStorage.getItem('n360.fast') === '1'; },
  set fast(v) { localStorage.setItem('n360.fast', v ? '1' : '0'); },
  // Captura automática: la foto se toma sola cuando la hoja está quieta (activada de inicio).
  get auto() { return localStorage.getItem('n360.auto') !== '0'; },
  set auto(v) { localStorage.setItem('n360.auto', v ? '1' : '0'); },
};

// Renderiza la página con su recorte, giro y filtro y guarda el resultado.
export async function renderPage(page, srcCanvas) {
  const src = srcCanvas || await blobToCanvas(await db.getBlob(page.srcId), 4000);
  let c = warp(src, page.quad);
  c = rotateCanvas(c, page.rot || 0);
  c = applyFilter(c, page.filter);
  if (page.sigs?.length) await drawSigs(c, page.sigs);
  const out = await canvasToBlob(c, page.filter === 'bw' ? 0.85 : 0.92);
  const thumb = await canvasToBlob(scaleCanvas(c, 480), 0.82);
  await db.deleteBlobs([page.outId, page.thumbId]);
  page.outId = await db.putBlob(out);
  page.thumbId = await db.putBlob(thumb);
  page.w = c.width; page.h = c.height;
  page.ocr = null; // el texto anterior ya no corresponde
  await db.putPage(page);
  return page;
}

// Firmas colocadas en la página: posición y ancho relativos a la hoja (0–1).
async function drawSigs(c, sigs) {
  const g = c.getContext('2d');
  for (const s of sigs) {
    const b = await db.getBlob(s.blobId);
    if (!b) continue;
    const img = await createImageBitmap(b);
    const w = s.w * c.width, h = w * img.height / img.width;
    g.drawImage(img, s.x * c.width, s.y * c.height, w, h);
    img.close?.();
  }
}

// Crea una página desde un canvas (foto o imagen). Si quad es null, intenta detectarlo.
export async function createPage(docId, canvas, { quad, detect = true, filter } = {}) {
  let q = quad;
  if (!q && detect) q = detectQuad(canvas);
  if (!q) q = detect ? defaultQuad(canvas.width, canvas.height) : fullQuad(canvas.width, canvas.height);
  const page = {
    id: db.uid(), docId, quad: q, rot: 0,
    filter: filter || prefs.filter,
    srcId: await db.putBlob(await canvasToBlob(canvas, 0.93)),
    srcW: canvas.width, srcH: canvas.height,
    created: Date.now(),
  };
  return renderPage(page, canvas);
}

export async function newDoc(name) {
  const now = new Date();
  const doc = {
    id: db.uid(),
    name: name || `Escaneo ${now.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/\./g, '')} ${String(now.getHours()).padStart(2, '0')}.${String(now.getMinutes()).padStart(2, '0')}`,
    created: Date.now(), updated: Date.now(), pageIds: [],
  };
  await db.putDoc(doc);
  return doc;
}

export async function addPagesToDoc(doc, pages) {
  doc.pageIds.push(...pages.map(p => p.id));
  doc.updated = Date.now();
  await db.putDoc(doc);
}

// ---------- Unir y dividir ----------

// Copia una página (con sus imágenes) a otro documento.
export async function copyPage(page, docId) {
  const dup = async id => id ? db.putBlob(await db.getBlob(id)) : id;
  const copy = { ...page, id: db.uid(), docId, created: Date.now(),
    srcId: await dup(page.srcId), outId: await dup(page.outId), thumbId: await dup(page.thumbId) };
  if (page.sigs?.length) copy.sigs = await Promise.all(page.sigs.map(async s => ({ ...s, blobId: await dup(s.blobId) })));
  await db.putPage(copy);
  return copy;
}

// Agrega al documento destino una copia de todas las páginas de los otros documentos, en orden.
export async function appendDocs(target, sources, onProgress) {
  const copies = [];
  for (const d of sources) {
    const pages = await loadPages(d);
    for (const p of pages) {
      onProgress?.(`Uniendo página ${copies.length + 1}…`);
      copies.push(await copyPage(p, target.id));
    }
  }
  await addPagesToDoc(target, copies);
  return copies.length;
}

// Pasa las páginas elegidas a un documento nuevo (se quitan del original).
export async function movePagesToNewDoc(doc, pageIds, name) {
  const nd = await newDoc(name);
  for (const id of pageIds) {
    const p = await db.getPage(id);
    if (!p) continue;
    p.docId = nd.id;
    await db.putPage(p);
    nd.pageIds.push(id);
  }
  doc.pageIds = doc.pageIds.filter(id => !pageIds.includes(id));
  doc.updated = nd.updated = Date.now();
  await db.putDoc(nd);
  await db.putDoc(doc);
  return nd;
}

// ---------- Importar ----------

export async function importImages(files, onProgress) {
  const canvases = [];
  let i = 0;
  for (const f of files) {
    onProgress?.(`Leyendo imagen ${++i} de ${files.length}…`);
    canvases.push(await blobToCanvas(f));
  }
  return canvases;
}

let pdfjsPromise;
async function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
  }
  return pdfjsPromise;
}

export async function importPdf(file, onProgress) {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const canvases = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    onProgress?.(`Leyendo página ${n} de ${pdf.numPages} del PDF…`);
    const page = await pdf.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 2200 / Math.max(v1.width, v1.height));
    const vp = page.getViewport({ scale });
    const c = makeCanvas(vp.width, vp.height);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, canvas: c, viewport: vp }).promise;
    canvases.push(c);
  }
  await task.destroy();
  return canvases;
}

// ---------- Exportar ----------

export const PAPERS = {
  carta: { name: 'Carta', w: 215.9, h: 279.4 },
  oficio: { name: 'Oficio', w: 216, h: 340 },
};

const safeName = s => (s || 'documento').replace(/[\\/:*?"<>|]+/g, '-').replace(/[.\s]+$/, '').trim().slice(0, 80) || 'documento';

async function pageJpeg(page, light) {
  const blob = await db.getBlob(page.outId);
  if (!light) return { blob, w: page.w, h: page.h };
  const c = scaleCanvas(await blobToCanvas(blob, 4000), 1600);
  return { blob: await canvasToBlob(c, 0.72), w: c.width, h: c.height };
}

export async function exportPdf(doc, pages, { paper = 'carta', light = false, margin = 0 } = {}, onProgress) {
  const { jsPDF } = await import('jspdf');
  const P = PAPERS[paper] || PAPERS.carta;
  let pdf;
  for (let i = 0; i < pages.length; i++) {
    onProgress?.(`Armando página ${i + 1} de ${pages.length}…`);
    const { blob, w, h } = await pageJpeg(pages[i], light);
    const landscape = w > h;
    const pw = landscape ? P.h : P.w, ph = landscape ? P.w : P.h;
    if (!pdf) pdf = new jsPDF({ unit: 'mm', format: [P.w, P.h], orientation: landscape ? 'l' : 'p', compress: true });
    else pdf.addPage([P.w, P.h], landscape ? 'l' : 'p');
    const aw = pw - margin * 2, ah = ph - margin * 2;
    const s = Math.min(aw / w, ah / h);
    const iw = w * s, ih = h * s;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    pdf.addImage(bytes, 'JPEG', (pw - iw) / 2, (ph - ih) / 2, iw, ih, undefined, 'NONE');
  }
  pdf.setProperties({ title: doc.name, creator: 'Nexus 360 Scanner' });
  const out = pdf.output('blob');
  return new File([out], `${safeName(doc.name)}.pdf`, { type: 'application/pdf' });
}

export async function exportJpgs(doc, pages, { light = false, nums } = {}) {
  const files = [];
  for (let i = 0; i < pages.length; i++) {
    const { blob } = await pageJpeg(pages[i], light);
    const n = nums?.[i] ?? i + 1;
    const suffix = pages.length > 1 || nums ? `-${String(n).padStart(2, '0')}` : '';
    files.push(new File([blob], `${safeName(doc.name)}${suffix}.jpg`, { type: 'image/jpeg' }));
  }
  return files;
}

export function canShareFiles(files) {
  try { return !!navigator.canShare && navigator.canShare({ files }); } catch { return false; }
}

export async function shareFiles(files, title) {
  try {
    await navigator.share({ files, title });
    return true;
  } catch (e) {
    if (e?.name === 'AbortError') return true; // el usuario cerró el menú
    throw e;
  }
}

export function downloadFiles(files) {
  files.forEach((f, i) => setTimeout(() => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, i * 400));
}

export async function loadPages(doc) {
  const pages = [];
  for (const id of doc.pageIds) {
    const p = await db.getPage(id);
    if (p) pages.push(p);
  }
  return pages;
}
