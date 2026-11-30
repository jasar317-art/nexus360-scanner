// Reconocimiento de texto (OCR) en español, dentro del teléfono.
// Los archivos del OCR viven en /ocr y quedan guardados para usarse sin internet.
let workerPromise;

function base() { return new URL('./ocr/', document.baseURI).href; }

async function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('spa', 1, {
        workerPath: base() + 'worker.min.js',
        corePath: base(),
        langPath: base().replace(/\/$/, ''),
        logger: m => workerLogger?.(m),
      });
    })().catch(e => { workerPromise = null; throw e; });
  }
  workerLogger = onProgress;
  return workerPromise;
}
let workerLogger;

const STATUS = {
  'loading tesseract core': 'Cargando motor de lectura',
  'initializing tesseract': 'Preparando',
  'loading language traineddata': 'Cargando idioma español',
  'initializing api': 'Preparando',
  'recognizing text': 'Leyendo texto',
};

export async function recognize(blob, onProgress) {
  const report = m => onProgress?.(`${STATUS[m.status] || 'Procesando'}… ${m.progress ? Math.round(m.progress * 100) + '%' : ''}`);
  const worker = await getWorker(report);
  workerLogger = report;
  const { data } = await worker.recognize(blob);
  localStorage.setItem('n360.ocrReady', '1');
  return (data.text || '').replace(/\n{3,}/g, '\n\n').trim();
}

// Descarga el OCR en segundo plano la primera vez para que funcione sin internet.
export function warmUp() {
  if (localStorage.getItem('n360.ocrReady') || !navigator.onLine) return;
  if (navigator.connection?.saveData) return;
  setTimeout(async () => {
    try {
      await getWorker();
      localStorage.setItem('n360.ocrReady', '1');
    } catch { /* se reintenta en la próxima visita */ }
  }, 6000);
}

export const ocrReady = () => !!localStorage.getItem('n360.ocrReady');
