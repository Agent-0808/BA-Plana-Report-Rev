// 阵容组合备注：同一套双方阵容（我方角色 + 我方编成 + 对方编成 + 赛季）的多场对局共用一条记录。
// 备注跟着阵容走、不跟单场走（2027-01-02 讨论定案）；站位顺序不同视为不同阵容（精确 key）。
// 手动录入的"参考解法"也放在这里：没有战绩，可以只有参考解法标记、备注或来源（2027-01-02 定案）。
// 기기에만 저장하고 백업에 넣는다 (서버 동기화는 하지 않는다: 전투 기록과 달리 메모는 기기 안에만 둔다).

import { BATTLE_NOTE_MAX } from './constants'
import { type MatchTier, type MatchupDir, type MatchupRow, findMatchups, matchTier } from './defense'
import { compositionKey } from './stats'
import type { BattleRecord, BattleSide, Role } from './types'

/** 파일 형식 판 (필드를 더하면 올린다: 모르는 옛 앱이 조용히 지우지 않고 멈추게) */
export const MATCHUPS_SCHEMA = 2

export const MATCHUP_LIMITS = { file: 10000, key: 160, source: 300 } as const

export interface MatchupEntry {
  id: string
  seasonId: string
  /** 我方角色（对方自动相反） */
  role: Role
  /** 我方编成（有序 compositionKey：STRIKER 1~4 按顺序，SPECIAL 排序） */
  mineKey: string
  /** 对方编成（同上） */
  theirsKey: string
  /** 备注（自由文本，1~BATTLE_NOTE_MAX 字；仅有参考解法标记或来源时省略） */
  note?: string
  /** 来源（URL 或站点名，1~MATCHUP_LIMITS.source 字） */
  source?: string
  /** 手动录入的参考解法 */
  learned?: true
  createdAt: string
  updatedAt: string
}

export interface MatchupsFile {
  schema: typeof MATCHUPS_SCHEMA
  items: MatchupEntry[]
}

/** 阵容组合的引用（赛季 + 我方角色 + 双方编成） */
export interface MatchupRef {
  seasonId: string
  role: Role
  mineKey: string
  theirsKey: string
}

/** 保存阵容组合条目：未给的字段保持原值；note/source 传空字符串表示清除，learned 传 false 表示去掉标记 */
export interface MatchupSaveInput extends MatchupRef {
  /** 修改已有条目时给出（可以连同双方编成一起改）；不给出时按阵容键查找并更新或新建 */
  id?: string
  note?: string
  source?: string
  learned?: boolean
}

export const emptyMatchups = (): MatchupsFile => ({ schema: MATCHUPS_SCHEMA, items: [] })

/** 不含赛季的阵容组合键（站位顺序敏感：顺序不同就是两套阵容） */
export const matchupKey = (role: Role, mineKey: string, theirsKey: string): string => `${role}|${mineKey}|${theirsKey}`

type MatchupKeyFields = Pick<MatchupRef, 'seasonId' | 'role' | 'mineKey' | 'theirsKey'>

/** 文件内条目的唯一键（含赛季） */
export const matchupEntryKey = (r: MatchupKeyFields): string => `${r.seasonId}|${matchupKey(r.role, r.mineKey, r.theirsKey)}`

/** 编成 key 的输入：只要求 studentKey（导入草稿和 BattleSide 都能传） */
type SlotsLike = ReadonlyArray<{ studentKey: string | null }>

/** 从双方编成算阵容组合。seasonId 为空表示还没有赛季（临时记录），返回 null */
export function matchupRef(
  seasonId: string | null,
  mine: { role: Role; slots: SlotsLike },
  theirs: { slots: SlotsLike },
): MatchupRef | null {
  if (!seasonId) return null
  const side = (role: Role, slots: SlotsLike): BattleSide => ({
    role,
    outcome: 'win',
    slots: slots.map((s) => ({ studentKey: s.studentKey, damage: null })),
  })
  return {
    seasonId,
    role: mine.role,
    mineKey: compositionKey(side(mine.role, mine.slots)),
    theirsKey: compositionKey(side(mine.role === 'attack' ? 'defense' : 'attack', theirs.slots)),
  }
}

/** 从一场保存的战斗取阵容组合（记录里左侧是我方、右侧是对手） */
export const matchupRefOfBattle = (b: { seasonId: string; left: BattleSide; right: BattleSide }): MatchupRef | null =>
  matchupRef(b.seasonId, b.left, b.right)

export function findMatchupNote(file: MatchupsFile, ref: MatchupRef): MatchupEntry | undefined {
  const key = matchupEntryKey(ref)
  return file.items.find((x) => matchupEntryKey(x) === key)
}

/** 표·목록에서 전투마다 빠르게 찾도록: 条目键 → 条目 */
export function entryByMatchup(file: MatchupsFile): Map<string, MatchupEntry> {
  const map = new Map<string, MatchupEntry>()
  for (const x of file.items) map.set(matchupEntryKey(x), x)
  return map
}

/**
 * 查询方向对应的"我方（解法侧）"角色：beatDefense 是目标是防守、解法是进攻；stopAttack 反之。
 * 注意与 MatchupTab 里"目标编成的角色"（SquadPreset.role）相反。
 */
export const entryRoleForDir = (dir: MatchupDir): Role => (dir === 'beatDefense' ? 'attack' : 'defense')

const TIERS = ['exact', 'sameMembers', 'similar'] as const

export interface EntryMatch {
  entry: MatchupEntry
  tier: MatchTier
  common: number
}

/**
 * 查询目标编成时，挂在这套编成下的备注/参考解法条目：按赛季、我方角色过滤，再按 matchTier 分到三档
 * （与战绩行同样的规则）。同一档内最新更新的在前。
 */
export function matchEntries(
  entries: readonly MatchupEntry[],
  seasonId: string | null,
  dir: MatchupDir,
  targetKey: string,
): Record<MatchTier, EntryMatch[]> {
  const out: Record<MatchTier, EntryMatch[]> = { exact: [], sameMembers: [], similar: [] }
  if (!seasonId) return out
  const role = entryRoleForDir(dir)
  for (const entry of entries) {
    if (entry.seasonId !== seasonId || entry.role !== role) continue
    const m = matchTier(targetKey, entry.theirsKey)
    if (!m) continue
    out[m.tier].push({ entry, tier: m.tier, common: m.common })
  }
  for (const tier of TIERS) out[tier].sort((a, b) => b.entry.updatedAt.localeCompare(a.entry.updatedAt))
  return out
}

/** 战绩行 + 挂在该档/该解法编成上的条目。没有战绩、只有条目的合成行 games = 0、battles 为空、lastSeen 为空 */
export interface MatchupDeckRow extends MatchupRow {
  entries: MatchupEntry[]
}

/**
 * 匹配结果的完整行：先取战绩行（shared/defense.ts findMatchups，统计口径不变），把该档里
 * mineKey 相同的条目挂到行上；没有战绩的条目补成合成行，排在战绩行前面（参考解法先被看到）。
 */
export function findMatchupRows(
  battles: BattleRecord[],
  entries: readonly MatchupEntry[],
  seasonId: string | null,
  targetKey: string,
  dir: MatchupDir,
): Record<MatchTier, MatchupDeckRow[]> {
  const base = findMatchups(battles, targetKey, dir)
  const matches = matchEntries(entries, seasonId, dir, targetKey)
  const out: Record<MatchTier, MatchupDeckRow[]> = { exact: [], sameMembers: [], similar: [] }
  for (const tier of TIERS) {
    const byKey = new Map<string, EntryMatch[]>()
    for (const m of matches[tier]) {
      const list = byKey.get(m.entry.mineKey)
      if (list) list.push(m)
      else byKey.set(m.entry.mineKey, [m])
    }
    const rows: MatchupDeckRow[] = base[tier].map((r) => ({ ...r, entries: (byKey.get(r.key) ?? []).map((m) => m.entry) }))
    const seen = new Set(base[tier].map((r) => r.key))
    const extras: MatchupDeckRow[] = []
    for (const [key, list] of byKey) {
      if (seen.has(key)) continue
      const commons = list.map((m) => m.common)
      extras.push({
        key,
        games: 0,
        wins: 0,
        score: 0,
        lastSeen: '',
        commonMin: Math.min(...commons),
        commonMax: Math.max(...commons),
        battles: [],
        mine: 0,
        theirs: 0,
        entries: list.map((m) => m.entry),
      })
    }
    out[tier] = [...extras, ...rows]
  }
  return out
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * 저장 파일·백업 검사: 형식이 틀리면 던진다.
 * 1판(备注만 있는 항목)은 2판으로 올려 읽는다. 3판 이상은 모르는 앱이 조용히 지우지 않도록 거절한다.
 */
export function normalizeMatchups(v: unknown): MatchupsFile {
  if (isObj(v) && typeof v.schema === 'number' && v.schema > MATCHUPS_SCHEMA) throw new Error('阵容组合文件格式不正确：来自更新版本的应用')
  if (!isObj(v) || (v.schema !== 1 && v.schema !== 2) || !Array.isArray(v.items)) throw new Error('阵容组合文件格式不正确：文件')
  if (v.items.length > MATCHUP_LIMITS.file) throw new Error('阵容组合文件格式不正确：数量')
  const ids = new Set<string>()
  const keys = new Set<string>()
  const items = v.items.map((raw, i): MatchupEntry => {
    const fail = (what: string): never => {
      throw new Error(`阵容组合文件格式不正确：items[${i}].${what}`)
    }
    if (!isObj(raw)) return fail('值')
    const x = raw as Record<string, unknown>
    if (typeof x.id !== 'string' || !UUID.test(x.id) || ids.has(x.id)) fail('id')
    if (typeof x.seasonId !== 'string' || !x.seasonId || x.seasonId.length > 64) fail('seasonId')
    if (x.role !== 'attack' && x.role !== 'defense') fail('role')
    if (typeof x.mineKey !== 'string' || !x.mineKey || x.mineKey.length > MATCHUP_LIMITS.key) fail('mineKey')
    if (typeof x.theirsKey !== 'string' || !x.theirsKey || x.theirsKey.length > MATCHUP_LIMITS.key) fail('theirsKey')
    // 备注: 2판에서는 비어 있을 수 있다 (参考解法标记·来源만 있는 항목). 1판은 반드시 있어야 한다
    let note: string | undefined
    if (x.note !== undefined) {
      if (typeof x.note !== 'string') fail('note')
      const t = (x.note as string).trim()
      if (t.length > BATTLE_NOTE_MAX) fail('note')
      if (t) note = t
    }
    if (v.schema === 1 && !note) fail('note')
    let source: string | undefined
    if (x.source !== undefined) {
      if (typeof x.source !== 'string') fail('source')
      const t = (x.source as string).trim()
      if (t.length > MATCHUP_LIMITS.source) fail('source')
      if (t) source = t
    }
    if (x.learned !== undefined && x.learned !== true) fail('learned')
    const learned = x.learned === true
    if (!note && !source && !learned) fail('空条目')
    if (typeof x.createdAt !== 'string' || x.createdAt.length > 40 || Number.isNaN(Date.parse(x.createdAt))) fail('createdAt')
    if (typeof x.updatedAt !== 'string' || x.updatedAt.length > 40 || Number.isNaN(Date.parse(x.updatedAt))) fail('updatedAt')
    const entry: MatchupEntry = {
      id: x.id as string,
      seasonId: x.seasonId as string,
      role: x.role as Role,
      mineKey: x.mineKey as string,
      theirsKey: x.theirsKey as string,
      ...(note ? { note } : {}),
      ...(source ? { source } : {}),
      ...(learned ? { learned: true as const } : {}),
      createdAt: x.createdAt as string,
      updatedAt: x.updatedAt as string,
    }
    const key = matchupEntryKey(entry)
    if (keys.has(key)) fail('同一阵容重复')
    ids.add(entry.id)
    keys.add(key)
    return entry
  })
  return { schema: MATCHUPS_SCHEMA, items }
}
