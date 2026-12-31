// OCR（Web）：在浏览器里运行与 Electron 相同的 tesseract.js。
// 识别语言组来自设置（shared/ocr.ts）：每组一个懒加载 worker，组间并发识别，结果按置信度降序去重合并。
// 工作线程、引擎（WASM）与语言包都只用本站同源文件；读取的文字不发送到任何地方。

import type Tesseract from 'tesseract.js'
import type { OcrRead } from '../../../preload/api'
import { normalizeOcrGroups } from '../../../shared/ocr'

/** vite.web.config.ts 复制 tesseract 文件的位置（版本与语言集合都在路径里，可长期缓存） */
const base = new URL(`${import.meta.env.BASE_URL}${__TESSERACT_DIR__}/`, location.origin).href

/** 按语言组字符串（如 'chi_sim+chi_tra+eng'）缓存 worker，只加载用户选中的模型 */
const workers = new Map<string, Promise<Tesseract.Worker>>()

function getWorker(group: string): Promise<Tesseract.Worker> {
  let w = workers.get(group)
  if (!w) {
    w = (async () => {
      const { default: T } = await import('tesseract.js/dist/tesseract.esm.min.js')
      const worker = await T.createWorker(group, T.OEM.LSTM_ONLY, {
        workerPath: `${base}worker.min.js`,
        // 使用同源文件而不是 blob worker（CSP worker-src 'self'，响应头 CSP 同样生效）
        workerBlobURL: false,
        corePath: `${base}core`,
        langPath: `${base}lang`,
        gzip: true,
        // 语言模型交给浏览器 HTTP 缓存（不再单独存到 IndexedDB）
        cacheMethod: 'none',
      })
      await worker.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_LINE })
      return worker
    })()
    w.catch(() => workers.delete(group))
    workers.set(group, w)
  }
  return w
}

async function readGroup(group: string, png: Uint8Array): Promise<OcrRead | null> {
  try {
    const w = await getWorker(group)
    const { data } = await w.recognize(new Blob([png as BlobPart], { type: 'image/png' }))
    const text = data.text.replace(/\s+/g, ' ').trim()
    return text ? { text, confidence: data.confidence } : null
  } catch {
    return null
  }
}

/** 相同文本只留置信度最高的，并按置信度降序 */
function dedupeReads(reads: OcrRead[]): OcrRead[] {
  const map = new Map<string, OcrRead>()
  for (const r of reads) {
    const prev = map.get(r.text)
    if (!prev || r.confidence > prev.confidence) map.set(r.text, r)
  }
  return [...map.values()].sort((a, b) => b.confidence - a.confidence)
}

async function readAll(groups: string[], png: Uint8Array): Promise<OcrRead[]> {
  const list = normalizeOcrGroups(groups)
  // 各组并发；单组失败只丢该组结果
  const reads = (await Promise.all(list.map((g) => readGroup(g, png)))).filter((r): r is OcrRead => r !== null)
  return dedupeReads(reads)
}

/** 学生姓名单行 OCR 候选（去掉所有空白，按置信度降序，同文本去重） */
export async function ocrLine(png: Uint8Array, groups: string[]): Promise<string[]> {
  const reads = await readAll(groups, png)
  const cleaned = reads.map((r) => ({ text: r.text.replace(/\s+/g, ''), confidence: r.confidence })).filter((r) => r.text)
  return dedupeReads(cleaned).map((r) => r.text)
}

/** 对手昵称单行 OCR 候选（保留词间单空格，按置信度降序，同文本去重，最多 6 条） */
export async function ocrNickname(png: Uint8Array, groups: string[]): Promise<OcrRead[]> {
  const reads = await readAll(groups, png)
  return reads.slice(0, 6)
}
