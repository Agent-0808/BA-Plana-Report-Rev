// al1s.xyz 竞技场查询结果的导出 JSON → Plana Report Rev 参考解法条目（matchups.json）转换。
// 导出 JSON 由 scripts/al1s-export.user.js 在 al1s 查询结果页生成；
// 这里只做结构校验、学生名解析和阵容键组装（纯函数，不碰 DOM / IPC）。
//
// 映射：mode 是我方（解法侧）角色，与 MatchupTab 的方向一致：
// - attack（进攻作业）：查询对面防守编成，结果卡的进攻方 = 我方解法，防守方 = 被查询编成
// - defense（防守作业）：查询对面进攻编成，结果卡的防守方 = 我方解法，进攻方 = 被查询编成
// 每条结果卡自身显示的双方编成就是一条参考解法；查询输入只作附带信息，不参与建键。

import { SLOT_COUNT } from './constants'
import { normalizeName } from './fuzzy'
import { MATCHUP_LIMITS } from './matchups'
import { slotsKey } from './squads'
import type { Role, RosterStudent } from './types'

/** al1s 站点域名：写入来源文字第一段，换域名时只改这里 */
export const AL1S_DOMAIN = 'al1s.xyz'
export const AL1S_EXPORT_KIND = 'al1s-matchups'
export const AL1S_EXPORT_VERSION = 1
export const AL1S_LIMITS = { text: 200_000, results: 500, name: 64, sourceName: 120 } as const

export interface Al1sSourceInfo {
  /** 贡献者名字（al1s 卡片「来源：DEAD」这一段） */
  name?: string
  /** ISO 时间（al1s 卡片 <time datetime> 的值） */
  at?: string
}

export interface Al1sExportResult {
  /** 在导出内容里的原始序号（1 起）；跳过个别条目后仍按此编号 */
  index?: number
  /** 防守方 6 人，顺序为 STRIKER 1~4、SPECIAL 1~2 */
  defense: string[]
  /** 进攻方 6 人，顺序同上 */
  attack: string[]
  /** 胜率百分比（0~100），页面没有胜率时省略 */
  winRate?: number
  source?: Al1sSourceInfo
}

/** 单条结果结构无效，已跳过（不影响其它条目） */
export interface Al1sSkipped {
  index: number
  error: string
}

export interface Al1sExport {
  kind: typeof AL1S_EXPORT_KIND
  version: number
  /** 我方（解法侧）角色 */
  mode: Role
  /** 查询时填入的对方编成名字（仅作记录，可以不完整） */
  query?: string[]
  exportedAt?: string
  results: Al1sExportResult[]
  skipped?: Al1sSkipped[]
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const trimmed = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function parseSide(v: unknown, where: string): string[] {
  if (!Array.isArray(v) || v.length !== SLOT_COUNT) throw new Error(`${where}需要 ${SLOT_COUNT} 名学生`)
  return v.map((raw, i) => {
    const name = trimmed(raw)
    if (!name || name.length > AL1S_LIMITS.name) throw new Error(`${where}第 ${i + 1} 位学生名字无效`)
    return name
  })
}

function parseSource(v: unknown, where: string): Al1sSourceInfo | undefined {
  if (v === undefined) return undefined
  if (!isObj(v)) throw new Error(`${where}来源格式无效`)
  const name = trimmed(v.name)
  const at = trimmed(v.at)
  if (name.length > AL1S_LIMITS.sourceName) throw new Error(`${where}来源名字过长`)
  if (at && (at.length > 64 || Number.isNaN(Date.parse(at)))) throw new Error(`${where}来源时间无效`)
  if (!name && !at) return undefined
  return { ...(name ? { name } : {}), ...(at ? { at } : {}) }
}

/** 解析并校验脚本导出的文本（JSON）。格式不对时抛出用户能看懂的错误 */
export function parseAl1sExport(text: string): Al1sExport {
  const raw = text.trim()
  if (!raw) throw new Error('请先粘贴从 al1s 复制的内容。')
  if (raw.length > AL1S_LIMITS.text) throw new Error('粘贴的内容过长，不像是 al1s 导出的结果。')
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('无法解析粘贴的内容：请确认复制的是 al1s 导出按钮生成的完整 JSON。')
  }
  if (!isObj(data)) throw new Error('粘贴的内容不是 al1s 导出的 JSON 对象。')
  if (data.kind !== AL1S_EXPORT_KIND) throw new Error('这不是 al1s 参考解法导出的内容。')
  if (typeof data.version !== 'number' || !Number.isInteger(data.version) || data.version < 1) throw new Error('al1s 导出内容的版本无效。')
  if (data.version > AL1S_EXPORT_VERSION) throw new Error('导出内容来自更新版本的 al1s 脚本，请更新脚本后再试。')
  if (data.mode !== 'attack' && data.mode !== 'defense') throw new Error('导出内容没有写明查询方向（进攻作业/防守作业）。')
  if (!Array.isArray(data.results) || data.results.length === 0) throw new Error('导出内容里没有查询结果。')
  if (data.results.length > AL1S_LIMITS.results) throw new Error(`一次最多导入 ${AL1S_LIMITS.results} 条结果。`)

  let query: string[] | undefined
  if (data.query !== undefined) {
    if (!Array.isArray(data.query) || data.query.length > SLOT_COUNT) throw new Error('导出内容的查询编成格式无效。')
    query = (data.query as unknown[]).map((x) => {
      const name = trimmed(x)
      if (!name || name.length > AL1S_LIMITS.name) throw new Error('导出内容的查询编成格式无效。')
      return name
    })
  }

  const results: Al1sExportResult[] = []
  const skipped: Al1sSkipped[] = []
  ;(data.results as unknown[]).forEach((rawResult, i) => {
    const index = i + 1
    const where = `第 ${index} 条结果：`
    try {
      if (!isObj(rawResult)) throw new Error('格式无效')
      const defense = parseSide(rawResult.defense, `${where}防守方`)
      const attack = parseSide(rawResult.attack, `${where}进攻方`)
      let winRate: number | undefined
      if (rawResult.winRate !== undefined) {
        if (typeof rawResult.winRate !== 'number' || !Number.isFinite(rawResult.winRate) || rawResult.winRate < 0 || rawResult.winRate > 100) {
          throw new Error(`${where}胜率无效`)
        }
        winRate = rawResult.winRate
      }
      const source = parseSource(rawResult.source, where)
      results.push({ index, defense, attack, ...(winRate !== undefined ? { winRate } : {}), ...(source ? { source } : {}) })
    } catch (e) {
      // 单条结构异常只跳过这一条，尽量把其余结果留给界面审查
      skipped.push({ index, error: e instanceof Error ? e.message : String(e) })
    }
  })
  return {
    kind: AL1S_EXPORT_KIND,
    version: data.version,
    mode: data.mode,
    ...(query ? { query } : {}),
    ...(typeof data.exportedAt === 'string' ? { exportedAt: data.exportedAt } : {}),
    results,
    ...(skipped.length ? { skipped } : {}),
  }
}

export interface Al1sNameLookup {
  /** 找到唯一学生时返回 key，否则返回错误文本 */
  lookup(name: string): { key: string } | { error: string }
}

/**
 * 中文名 → 学生 key 的查询表（用名册的 name、多语言 searchNames 和别名）。
 * 规范化后同名的学生不止一个时不猜，直接返回错误让界面标出这一条。
 */
export function buildAl1sNameIndex(students: readonly RosterStudent[]): Al1sNameLookup {
  const core = new Map<string, Set<string>>()
  const alias = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, name: string, key: string) => {
    const n = normalizeName(name)
    if (!n) return
    const set = map.get(n)
    if (set) set.add(key)
    else map.set(n, new Set([key]))
  }
  for (const s of students) {
    add(core, s.name, s.key)
    for (const n of s.searchNames ?? []) add(core, n, s.key)
    for (const n of s.aliases ?? []) add(alias, n, s.key)
  }
  const pick = (set: Set<string> | undefined, name: string): { key: string } | { error: string } | null => {
    if (!set) return null
    if (set.size === 1) return { key: [...set][0] }
    return { error: `学生「${name}」对应多名学生，无法唯一确定` }
  }
  return {
    lookup(name) {
      const n = normalizeName(name)
      const found = pick(core.get(n), name) ?? pick(alias.get(n), name)
      return found ?? { error: `名册里找不到学生「${name}」` }
    },
  }
}

/** 备注里的胜率文字（al1s 页面显示一位小数） */
export const al1sWinRateText = (winRate: number): string => `al1s 胜率 ${winRate.toFixed(1)}%`

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 来源文字：「al1s.xyz · 贡献者 · YYYY-MM-DD HH:mm（本地时间）」，没有可用信息时为 undefined */
export function al1sSourceText(source?: Al1sSourceInfo): string | undefined {
  if (!source) return undefined
  const name = source.name?.trim() ?? ''
  const date = source.at ? new Date(source.at) : null
  const when =
    date && !Number.isNaN(date.getTime())
      ? `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
      : ''
  if (!name && !when) return undefined
  return [AL1S_DOMAIN, name, when].filter(Boolean).join(' · ').slice(0, MATCHUP_LIMITS.source)
}

/** 填入手动录入窗口的一条草稿：两侧 6 格，找不到学生的位置留 null 由用户补 */
export interface Al1sDraftRow {
  /** 导出里的第几条结果（1 起） */
  index: number
  role: Role
  /** 对方（被查询）的{@link slotsKey} 编成槽位 */
  targetSlots: Array<string | null>
  /** 我方解法编成槽位 */
  answerSlots: Array<string | null>
  /** 没匹配上的名字及位置（对应槽位已留空，请手动选择） */
  missing: string[]
  /** 胜率文字；导出没有胜率时省略 */
  note?: string
  /** 出处文字；导出没有来源时省略 */
  source?: string
  /** 整条跳过的原因（结构异常、同批重复）；有值时不能载入表单 */
  error?: string
}

const SIDE_WORDS: Record<Role, { mine: string; theirs: string }> = {
  attack: { mine: '进攻方', theirs: '防守方' },
  defense: { mine: '防守方', theirs: '进攻方' },
}

const emptySlots = (): Array<string | null> => Array.from({ length: SLOT_COUNT }, () => null)

/** 逐名学生解析：匹配上的填进对应槽位，其余留空并记录原因 */
function resolveDraftSide(
  names: readonly string[],
  lookup: Al1sNameLookup,
  sideLabel: string,
): { slots: Array<string | null>; missing: string[] } {
  const slots: Array<string | null> = []
  const missing: string[] = []
  const used = new Set<string>()
  names.forEach((name, i) => {
    const found = lookup.lookup(name)
    const where = `${sideLabel}第 ${i + 1} 位`
    if ('error' in found) {
      slots.push(null)
      missing.push(`${where}：${found.error}`)
      return
    }
    if (used.has(found.key)) {
      slots.push(null)
      missing.push(`${where}「${name}」：与同侧另一位学生重复`)
      return
    }
    used.add(found.key)
    slots.push(found.key)
  })
  return { slots, missing }
}

/**
 * 把导出的每条结果转成可填入手动录入窗口的草稿。
 * 个别名字找不到只留空对应槽位，不影响同一条里的其它学生；结构异常或重复组合才整条跳过。
 */
export function draftAl1sExport(data: Al1sExport, students: readonly RosterStudent[]): Al1sDraftRow[] {
  const lookup = buildAl1sNameIndex(students)
  const role = data.mode
  const words = SIDE_WORDS[role]
  const seen = new Map<string, number>()
  const rows: Al1sDraftRow[] = []
  data.results.forEach((r, i) => {
    const index = r.index ?? i + 1
    const mineNames = role === 'attack' ? r.attack : r.defense
    const theirsNames = role === 'attack' ? r.defense : r.attack
    const mine = resolveDraftSide(mineNames, lookup, `我方（${words.mine}）`)
    const theirs = resolveDraftSide(theirsNames, lookup, `对方（${words.theirs}）`)
    const key = `${role}|${slotsKey(theirs.slots)}|${slotsKey(mine.slots)}`
    const earlier = seen.get(key)
    let error: string | undefined
    if (earlier !== undefined) error = `与第 ${earlier} 条结果的阵容组合相同`
    else seen.set(key, index)
    const note = r.winRate !== undefined ? al1sWinRateText(r.winRate) : undefined
    const source = al1sSourceText(r.source)
    rows.push({
      index,
      role,
      targetSlots: theirs.slots,
      answerSlots: mine.slots,
      missing: [...theirs.missing, ...mine.missing],
      ...(note ? { note } : {}),
      ...(source ? { source } : {}),
      ...(error ? { error } : {}),
    })
  })
  for (const s of data.skipped ?? []) {
    rows.push({ index: s.index, role, targetSlots: emptySlots(), answerSlots: emptySlots(), missing: [], error: s.error })
  }
  return rows.sort((a, b) => a.index - b.index)
}
