// OCR 识别语言与分组规则（Web 与 Electron 共用）：设置里保存的是用户自定义的语言组，
// 每一项形如 'chi_sim+chi_tra+eng'；只允许使用构建时已打包的语言。

import { APP_CONFIG } from './config'

export const OCR_LANGS = ['chi_sim', 'chi_tra', 'jpn', 'eng', 'kor'] as const
export type OcrLang = (typeof OCR_LANGS)[number]

export const OCR_LANG_LABELS: Record<OcrLang, string> = {
  chi_sim: '简体中文',
  chi_tra: '繁体中文',
  jpn: '日文',
  eng: '英文',
  kor: '韩文',
}

/** 最多允许的识别组数量（组越多同时加载的 worker 越多） */
export const MAX_OCR_GROUPS = 4

/** 当前构建实际打包的 OCR 语言（以 app.config.ts 的 ocrLangs 为准，按固定顺序） */
export function availableOcrLangs(): OcrLang[] {
  const configured = APP_CONFIG.ocrLangs
  return OCR_LANGS.filter((l) => configured.includes(l))
}

function isAvailableLang(v: string, allowed: ReadonlySet<string>): boolean {
  return allowed.has(v)
}

/** 清洗分组：去掉非法语言、组内重复语言、重复组、空组，最多保留 MAX_OCR_GROUPS 组 */
function cleanGroups(groups: unknown, allowed: ReadonlySet<string>): string[] {
  const out: string[] = []
  if (!Array.isArray(groups)) return out
  for (const raw of groups) {
    if (typeof raw !== 'string') continue
    const tokens: string[] = []
    for (const part of raw.split('+')) {
      const lang = part.trim()
      if (isAvailableLang(lang, allowed) && !tokens.includes(lang)) tokens.push(lang)
    }
    if (!tokens.length) continue
    const key = tokens.join('+')
    if (!out.includes(key)) out.push(key)
    if (out.length >= MAX_OCR_GROUPS) break
  }
  return out
}

/** 默认分组（app.config.ts 的 ocrGroups，清洗后保证可用） */
export function defaultOcrGroups(): string[] {
  const allowed = new Set<string>(availableOcrLangs())
  const groups = cleanGroups(APP_CONFIG.ocrGroups, allowed)
  if (groups.length) return groups
  return allowed.size ? [[...allowed][0]] : []
}

/** 规范化用户设置的分组；缺失/全部无效时回退到默认分组 */
export function normalizeOcrGroups(groups: unknown): string[] {
  const allowed = new Set<string>(availableOcrLangs())
  const cleaned = cleanGroups(groups, allowed)
  return cleaned.length ? cleaned : defaultOcrGroups()
}

/** 设置值是否合法（保存/备份校验用；要求非空、语言可用、组内不重复、组间不重复） */
export function isValidOcrGroups(v: unknown): v is string[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_OCR_GROUPS) return false
  const allowed = new Set<string>(availableOcrLangs())
  const seen = new Set<string>()
  for (const raw of v) {
    if (typeof raw !== 'string') return false
    const langs = raw.split('+').map((s) => s.trim())
    if (!langs.length || !langs.every((l) => isAvailableLang(l, allowed))) return false
    if (new Set(langs).size !== langs.length) return false
    const key = langs.join('+')
    if (seen.has(key)) return false
    seen.add(key)
  }
  return true
}

/** 读取设置里的 OCR 分组（兼容旧设置/异常值） */
export function resolveOcrGroups(groups: unknown): string[] {
  return normalizeOcrGroups(groups)
}

/** 设置界面显示的摘要，例如 "简体中文+繁体中文+英文 · 日文" */
export function ocrGroupSummary(groups: unknown): string {
  return normalizeOcrGroups(groups)
    .map((g) =>
      g
        .split('+')
        .map((l) => OCR_LANG_LABELS[l as OcrLang] ?? l)
        .join('+'),
    )
    .join(' · ')
}
