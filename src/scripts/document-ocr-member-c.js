import { createWorker, OEM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

const maxPdfPages = 5;
const maxImageEdge = 2800;

async function detectFileType(file) {
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const prefix = String.fromCharCode(...signature);
  if (prefix.startsWith('%PDF-')) return 'pdf';
  if (prefix.startsWith('\xff\xd8\xff') || prefix === '\x89PNG\r\n\x1a\n') return 'image';
  throw new Error('Choose a JPEG, PNG, or PDF file.');
}

async function openPdf(file) {
  const [{ getDocument, GlobalWorkerOptions }, { default: pdfWorkerPath }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  GlobalWorkerOptions.workerSrc = pdfWorkerPath;
  const task = getDocument({ data: await file.arrayBuffer(), useWasm: false, maxImageSize: 20_000_000 });
  let pdf;
  try {
    pdf = await task.promise;
  } catch {
    await task.destroy();
    throw new Error('The PDF could not be opened. Choose a readable PDF without password protection.');
  }
  if (pdf.numPages > maxPdfPages) {
    await task.destroy();
    throw new Error(`Use a PDF with ${maxPdfPages} pages or fewer.`);
  }
  return { pdf, task };
}

function startOcrWorker() {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('The OCR engine could not start. Refresh the page and try again.'));
    createWorker('ben+eng', OEM.LSTM_ONLY, {
      workerPath,
      corePath,
      langPath: '/ocr-assets-member-c',
      workerBlobURL: false,
      errorHandler: fail,
    }).then(resolve, fail);
  });
}

async function readImage(file, worker, canvas) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxImageEdge / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const { data } = await worker.recognize(canvas);
  return data.text;
}

export async function scanVehicleDocument(file, reportProgress) {
  const type = await detectFileType(file);
  const { pdf, task } = type === 'pdf' ? await openPdf(file) : {};
  const canvas = document.createElement('canvas');
  let worker;

  try {
    reportProgress('Preparing Bangla and English text recognition…');
    worker = await startOcrWorker();
    if (!pdf) {
      reportProgress('Reading document…');
      return await readImage(file, worker, canvas);
    }

    const pages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      reportProgress(`Reading page ${index} of ${pdf.numPages}…`);
      const page = await pdf.getPage(index);
      const size = page.getViewport({ scale: 1 });
      const scale = Math.min(3, maxImageEdge / Math.max(size.width, size.height));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      await page.render({ canvas, viewport }).promise;
      const { data } = await worker.recognize(canvas);
      pages.push(data.text);
      page.cleanup();
    }
    return pages.join('\n');
  } finally {
    canvas.width = canvas.height = 0;
    await Promise.all([worker?.terminate(), task?.destroy()]);
  }
}
