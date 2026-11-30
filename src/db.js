// Almacenamiento local en el teléfono (IndexedDB). Nada sale del dispositivo.
const DB_NAME = 'nexus360-scanner';
const VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(stores, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function getAllDocs() {
  const docs = await tx('docs', 'readonly', t => req2p(t.objectStore('docs').getAll()));
  return docs.sort((a, b) => b.updated - a.updated);
}
export const getDoc = id => tx('docs', 'readonly', t => req2p(t.objectStore('docs').get(id)));
export const putDoc = doc => tx('docs', 'readwrite', t => { t.objectStore('docs').put(doc); });
export const getPage = id => tx('pages', 'readonly', t => req2p(t.objectStore('pages').get(id)));
export const putPage = page => tx('pages', 'readwrite', t => { t.objectStore('pages').put(page); });
export const getBlob = id => tx('blobs', 'readonly', t => req2p(t.objectStore('blobs').get(id)));

export async function putBlob(blob, id = uid()) {
  await tx('blobs', 'readwrite', t => { t.objectStore('blobs').put(blob, id); });
  return id;
}
export const deleteBlobs = ids => tx('blobs', 'readwrite', t => {
  const s = t.objectStore('blobs');
  ids.filter(Boolean).forEach(id => s.delete(id));
});

export async function deletePage(page) {
  await deleteBlobs([page.srcId, page.outId, page.thumbId, ...(page.sigs || []).map(s => s.blobId)]);
  await tx('pages', 'readwrite', t => { t.objectStore('pages').delete(page.id); });
}

export async function deleteDoc(doc) {
  for (const pid of doc.pageIds) {
    const p = await getPage(pid);
    if (p) await deletePage(p);
  }
  await tx('docs', 'readwrite', t => { t.objectStore('docs').delete(doc.id); });
}

// Pide al navegador que no borre los datos si el teléfono se queda sin espacio.
export async function askPersist() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch { /* sin soporte */ }
}
