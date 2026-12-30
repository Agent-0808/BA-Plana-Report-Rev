// 浏览器端 tesseract.js 垫片：把 main 里 getWorker 的调用换成页面内的本地 OCR 资源（由 tesseract.min.js 暴露的全局 Tesseract）。
export const PSM = new Proxy(
  {},
  {
    get: (_target, key) => globalThis.Tesseract?.PSM?.[key] ?? key,
  },
);

export async function createWorker(lang, oem, options = {}) {
  const T = globalThis.Tesseract;
  if (!T) throw new Error("Tesseract.js를 불러오지 못했어요.");
  const root = globalThis.__BA_ROOT_BASE__ ?? new URL("./", document.baseURI).href;
  return T.createWorker(lang, oem, {
    workerPath: new URL("tesseract/worker.min.js", root).href,
    corePath: new URL("tesseract", root).href,
    langPath: options.langPath || new URL("ocr", root).href,
    cacheMethod: options.cacheMethod ?? "none",
    gzip: options.gzip ?? true,
  });
}

export default { PSM, createWorker };
