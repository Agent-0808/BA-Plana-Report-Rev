// 阵容组合备注：同一套双方阵容（我方角色 + 我方编成 + 对方编成 + 赛季）的多场对局共用一条备注。
// 备注跟着阵容走、不跟单场走（2027-01-02 讨论定案）；站位顺序不同视为不同阵容（精确 key）。
// 기기에만 저장하고 백업에 넣는다 (서버 동기화는 하지 않는다: 전투 기록과 달리 메모는 기기 안에만 둔다).

import { BATTLE_NOTE_MAX } from './constants'
import { compositionKey } from './stats'
import type { BattleSide, Role } from './types'

/** 파일 형식 판 (필드를 더하면 올린다: 모르는 옛 앱이 조용히 지우지 않고 멈추게) */
export const MATCHUPS_SCHEMA = 1

export const MATCHUP_LIMITS = { file: 10000, key: 160 } as const

export interface MatchupNote {
  id: string
  seasonId: string
  /** 我方角色（对方自动相反） */
  role: Role
  /** 我方编成（有序 compositionKey：STRIKER 1~4 按顺序，SPECIAL 排序） */
  mineKey: string
  /** 对方编成（同上） */
  theirsKey: string
  note: string
  createdAt: string
  updatedAt: string
}

export interface MatchupsFile {
  schema: typeof MATCHUPS_SCHEMA
  items: MatchupNote[]
}

/** 阵容组合的引用（赛季 + 我方角色 + 双方编成） */
export interface MatchupRef {
  seasonId: string
  role: Role
  mineKey: string
  theirsKey: string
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

export function findMatchupNote(file: MatchupsFile, ref: MatchupRef): MatchupNote | undefined {
  const key = matchupEntryKey(ref)
  return file.items.find((x) => matchupEntryKey(x) === key)
}

/** 표·목록에서 전투마다 빠르게 찾도록: 条目键 → 备注 */
export function noteByMatchup(file: MatchupsFile): Map<string, string> {
  const map = new Map<string, string>()
  for (const x of file.items) map.set(matchupEntryKey(x), x.note)
  return map
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 저장 파일·백업 검사: 형식이 틀리면 던진다 */
export function normalizeMatchups(v: unknown): MatchupsFile {
  if (isObj(v) && typeof v.schema === 'number' && v.schema > MATCHUPS_SCHEMA) throw new Error('阵容备注文件格式不正确：来自更新版本的应用')
  if (!isObj(v) || v.schema !== MATCHUPS_SCHEMA || !Array.isArray(v.items)) throw new Error('阵容备注文件格式不正确：文件')
  if (v.items.length > MATCHUP_LIMITS.file) throw new Error('阵容备注文件格式不正确：数量')
  const ids = new Set<string>()
  const keys = new Set<string>()
  const items = v.items.map((raw, i): MatchupNote => {
    const fail = (what: string): never => {
      throw new Error(`阵容备注文件格式不正确：items[${i}].${what}`)
    }
    if (!isObj(raw)) return fail('值')
    const x = raw as Record<string, unknown>
    if (typeof x.id !== 'string' || !UUID.test(x.id) || ids.has(x.id)) fail('id')
    if (typeof x.seasonId !== 'string' || !x.seasonId || x.seasonId.length > 64) fail('seasonId')
    if (x.role !== 'attack' && x.role !== 'defense') fail('role')
    if (typeof x.mineKey !== 'string' || !x.mineKey || x.mineKey.length > MATCHUP_LIMITS.key) fail('mineKey')
    if (typeof x.theirsKey !== 'string' || !x.theirsKey || x.theirsKey.length > MATCHUP_LIMITS.key) fail('theirsKey')
    if (typeof x.note !== 'string' || !x.note.trim() || x.note.trim().length > BATTLE_NOTE_MAX) fail('note')
    if (typeof x.createdAt !== 'string' || x.createdAt.length > 40 || Number.isNaN(Date.parse(x.createdAt))) fail('createdAt')
    if (typeof x.updatedAt !== 'string' || x.updatedAt.length > 40 || Number.isNaN(Date.parse(x.updatedAt))) fail('updatedAt')
    const entry: MatchupNote = {
      id: x.id as string,
      seasonId: x.seasonId as string,
      role: x.role as Role,
      mineKey: x.mineKey as string,
      theirsKey: x.theirsKey as string,
      note: (x.note as string).trim(),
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
