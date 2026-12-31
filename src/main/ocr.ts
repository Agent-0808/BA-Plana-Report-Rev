// OCR（Electron）：供学生姓名辅助识别与对手昵称匹配使用；资源随应用打包，不从网络下载。
// 识别语言组与 Web 共用 shared/ocr.ts；Electron 分支按组依次识别（同时跑多个 worker 只会增加内存占用）。
// 失败时返回空结果。

import { createWorker, PSM, type Worker } from 'tesseract.js'
import type { OcrRead } from '../preload/api'
import { normalizeOcrGroups } from '../shared/ocr'

/** 按语言组字符串缓存 worker（langPath 指向包含全部语言包的同一目录） */
const workers = new Map<string, Promise<Worker>>()

function getWorker(group: string, langPath: string): Promise<Worker> {
  let w = workers.get(group)
  if (!w) {
    w = (async () => {
      const worker = await createWorker(group, 1, { langPath, cacheMethod: 'none', gzip: true })
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
      return worker
    })()
    w.catch(() => workers.delete(group))
    workers.set(group, w)
  }
  return w
}

async function readGroup(group: string, png: Uint8Array, langPath: string): Promise<OcrRead | null> {
  try {
    const w = await getWorker(group, langPath)
    const { data } = await w.recognize(Buffer.from(png))
    const text = data.text.replace(/\s+/g, ' ').trim()
    return text ? { text, confidence: data.confidence } : null
  } catch {
    return null
  }
}

function dedupeReads(reads: OcrRead[]): OcrRead[] {
  const map = new Map<string, OcrRead>()
  for (const r of reads) {
    const prev = map.get(r.text)
    if (!prev || r.confidence > prev.confidence) map.set(r.text, r)
  }
  return [...map.values()].sort((a, b) => b.confidence - a.confidence)
}

async function readAll(groups: string[], png: Uint8Array, langPath: string): Promise<OcrRead[]> {
  const reads: OcrRead[] = []
  for (const group of normalizeOcrGroups(groups)) {
    const r = await readGroup(group, png, langPath)
    if (r) reads.push(r)
  }
  return dedupeReads(reads)
}

/** 学生姓名单行 OCR 候选（去掉所有空白，按置信度降序，同文本去重） */
export async function ocrLine(png: Uint8Array, groups: string[], langPath: string): Promise<string[]> {
  const reads = await readAll(groups, png, langPath)
  const cleaned = reads.map((r) => ({ text: r.text.replace(/\s+/g, ''), confidence: r.confidence })).filter((r) => r.text)
  return dedupeReads(cleaned).map((r) => r.text)
}

/** 对手昵称单行 OCR 候选（保留词间单空格，按置信度降序，同文本去重，最多 6 条） */
export async function ocrNickname(png: Uint8Array, groups: string[], langPath: string): Promise<OcrRead[]> {
  const reads = await readAll(groups, png, langPath)
  return reads.slice(0, 6)
}

export async function disposeOcr(): Promise<void> {
  const all = [...workers.values()]
  workers.clear()
  await Promise.all(all.map(async (w) => (await w).terminate().catch(() => undefined)))
}
