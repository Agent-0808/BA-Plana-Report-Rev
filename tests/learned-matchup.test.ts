// 参考解法：按被查询编成的三档匹配 (shared/matchups.ts matchEntries) 与
// 战绩行 + 条目合并 (findMatchupRows)。统计口径不变：合成行 games=0，条目不算进胜率。

import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  entryByMatchup,
  entryRoleForDir,
  findMatchupRows,
  matchEntries,
  matchupEntryKey,
  matchupRef,
  type MatchupEntry,
} from '../src/shared/matchups'
import type { BattleRecord, Role } from '../src/shared/types'

const ISO = '2027-01-01T00:00:00.000Z'

const D1 = ['7', '8', '9', '10', '11', '12']
const X1 = ['1', '2', '3', '4', '5', '6']
const D2 = ['8', '7', '9', '10', '11', '12'] // 与 D1 学生相同，仅 STRIKER 站位不同
const X2 = ['1', '2', '3', '4', '5', '13']
const D3 = ['7', '8', '9', '14', '11', '12'] // 与 D1 有 5 名学生相同
const X3 = ['11', '12', '13', '14', '15', '16']
const X4 = ['16', '15', '14', '13', '6', '5']
const DFAR = ['21', '22', '23', '24', '25', '26']

const refOf = (seasonId: string, left: string[], right: string[], role: Role = 'attack') => {
  const r = matchupRef(
    seasonId,
    { role, slots: left.map((studentKey) => ({ studentKey })) },
    { slots: right.map((studentKey) => ({ studentKey })) },
  )
  if (!r) throw new Error('赛季不能为空')
  return r
}

const entry = (seasonId: string, mine: string[], theirs: string[], extra: Partial<MatchupEntry> = {}): MatchupEntry => ({
  id: randomUUID(),
  ...refOf(seasonId, mine, theirs),
  createdAt: ISO,
  updatedAt: ISO,
  ...extra,
})

const battle = (label: string, leftKeys: string[], rightKeys: string[], leftOutcome: 'win' | 'lose'): BattleRecord => ({
  id: randomUUID(),
  seasonId: 's1',
  fileHash: label.padEnd(64, '0'),
  panelHash: '',
  createdAt: ISO,
  contentKey: `key-${label}`,
  image: null,
  left: { role: 'attack', outcome: leftOutcome, slots: leftKeys.map((studentKey) => ({ studentKey, damage: null })) },
  right: { role: 'defense', outcome: leftOutcome === 'win' ? 'lose' : 'win', slots: rightKeys.map((studentKey) => ({ studentKey, damage: null })) },
})

describe('参考解法匹配与合并', () => {
  const target = refOf('s1', X1, D1).theirsKey

  it('方向对应的我方角色', () => {
    expect(entryRoleForDir('beatDefense')).toBe('attack')
    expect(entryRoleForDir('stopAttack')).toBe('defense')
  })

  it('matchEntries: 同赛季·同我方角色，按 target 分三档；普通备注也参与', () => {
    const eExact = entry('s1', X1, D1, { learned: true, note: '攻略解法', updatedAt: '2027-01-02T03:00:00.000Z' })
    const eExactOld = entry('s1', X4, D1, { learned: true, updatedAt: '2027-01-02T01:00:00.000Z' })
    const eSame = entry('s1', X2, D2, { learned: true })
    const eSimilar = entry('s1', X3, D3, { note: '不是对策' })
    const eFar = entry('s1', X1, DFAR, { learned: true })
    const eOtherSeason = entry('s2', X1, D1, { learned: true })
    const defRef = refOf('s1', D1, X1, 'defense')
    const eDefense: MatchupEntry = { id: randomUUID(), ...defRef, learned: true, createdAt: ISO, updatedAt: ISO }

    const all = [eExact, eExactOld, eSame, eSimilar, eFar, eOtherSeason, eDefense]
    const m = matchEntries(all, 's1', 'beatDefense', target)
    expect(m.exact.map((x) => x.entry.id)).toEqual([eExact.id, eExactOld.id])
    expect(m.sameMembers.map((x) => x.entry.id)).toEqual([eSame.id])
    expect(m.similar.map((x) => x.entry.id)).toEqual([eSimilar.id])
    expect(m.similar[0].common).toBe(5)

    // stopAttack：目标是我方进攻编成，条目是我方防守编成（role defense, theirsKey = 对方进攻）
    const s = matchEntries(all, 's1', 'stopAttack', defRef.theirsKey)
    expect(s.exact.map((x) => x.entry.id)).toEqual([eDefense.id])
    expect(s.exact[0].entry.mineKey).toBe(defRef.mineKey)
    expect(s.sameMembers).toEqual([])

    // 没有赛季就没有条目可挂
    expect(matchEntries(all, null, 'beatDefense', target)).toEqual({ exact: [], sameMembers: [], similar: [] })
    expect(entryByMatchup({ schema: 2, items: all }).get(matchupEntryKey(eExact))).toBe(eExact)
  })

  it('findMatchupRows: 有战绩的行照常统计并叠加条目；只有条目的档补成无战绩合成行排在前面', () => {
    const eExact = entry('s1', X1, D1, { learned: true, note: '攻略解法' })
    const eExactOnly = entry('s1', X4, D1, { learned: true, source: '攻略站' })
    const eSame = entry('s1', X2, D2, { learned: true })
    const eSimilar = entry('s1', X3, D3, { note: '不是对策' })
    const battles = [battle('a', X1, D1, 'win'), battle('b', X1, D1, 'lose')]
    const rows = findMatchupRows(battles, [eExact, eExactOnly, eSame, eSimilar], 's1', target, 'beatDefense')

    // exact: 仅参考(无战绩)的 X4 在前，战绩行 X1 在后
    expect(rows.exact.map((r) => r.key)).toEqual([refOf('s1', X4, D1).mineKey, refOf('s1', X1, D1).mineKey])
    const synth = rows.exact[0]
    expect(synth).toMatchObject({ games: 0, wins: 0, battles: [], lastSeen: '', mine: 0, theirs: 0 })
    expect(synth.entries.map((e) => e.id)).toEqual([eExactOnly.id])

    const withStats = rows.exact[1]
    expect(withStats).toMatchObject({ games: 2, wins: 1 })
    expect(withStats.battles).toHaveLength(2)
    expect(withStats.entries.map((e) => e.id)).toEqual([eExact.id])

    // sameMembers / similar：没有战绩，只有合成行
    expect(rows.sameMembers).toHaveLength(1)
    expect(rows.sameMembers[0]).toMatchObject({ games: 0, wins: 0, battles: [], lastSeen: '' })
    expect(rows.sameMembers[0].entries.map((e) => e.id)).toEqual([eSame.id])
    expect(rows.similar).toHaveLength(1)
    expect(rows.similar[0]).toMatchObject({ games: 0, wins: 0 })
    expect(rows.similar[0].commonMin).toBe(5)
    expect(rows.similar[0].commonMax).toBe(5)
    expect(rows.similar[0].entries.map((e) => e.id)).toEqual([eSimilar.id])

    // 没有赛季：不挂条目，只剩战绩行（统计口径不变）
    const plain = findMatchupRows(battles, [eExact, eExactOnly], null, target, 'beatDefense')
    expect(plain.exact).toHaveLength(1)
    expect(plain.exact[0]).toMatchObject({ games: 2, wins: 1, entries: [] })
  })
})
