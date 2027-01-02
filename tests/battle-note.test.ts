// 阵容组合备注 (matchups.json): 阵容键规则·保存/修改/删除·长度上限·赛季级联·备份往返·文件校验.
// 备注跟阵容走（双方编成 + 我方角色 + 赛季），不再写进单场战斗记录。

import { createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DataStore } from '../src/main/store'
import { AppService, type NewBattle } from '../src/core/service'
import { buildBackup, readBackup } from '../src/core/backup'
import { BATTLE_NOTE_MAX } from '../src/shared/constants'
import { matchupEntryKey, matchupKey, matchupRef, normalizeMatchups, type MatchupsFile } from '../src/shared/matchups'
import type { BattleSide, Role } from '../src/shared/types'

const tmp = () => mkdtempSync(join(tmpdir(), 'ba-note-'))

async function setup(root = tmp()) {
  const store = new DataStore(join(root, 'BA-DATA'), join(root, 'mirror', 'BA-DATA'))
  await store.init()
  const service = new AppService(store)
  const season = await service.createSeason('시즌 1')
  return { root, store, service, seasonId: season.id }
}

let seed = 0
const hashOf = (label: string) => createHash('sha256').update(label).digest('hex')
const side = (role: Role, outcome: 'win' | 'lose', keys: string[]): BattleSide => ({
  role,
  outcome,
  // 每次保存都换伤害，避免被当成同一场内容而拦下
  slots: keys.map((k, i) => ({ studentKey: k, damage: 1000 + i + 100 * seed++ })),
})
const battle = (seasonId: string, label: string): NewBattle => ({
  seasonId,
  fileHash: hashOf(label),
  panelHash: '',
  left: side('attack', 'win', ['1', '2', '3', '4', '5', '6']),
  right: side('defense', 'lose', ['7', '8', '9', '10', '11', '12']),
})

const LEFT = ['1', '2', '3', '4', '5', '6']
const RIGHT = ['7', '8', '9', '10', '11', '12']
const refOf = (seasonId: string, left = LEFT, right = RIGHT, role: Role = 'attack') => {
  const ref = matchupRef(
    seasonId,
    { role, slots: left.map((studentKey) => ({ studentKey })) },
    { slots: right.map((studentKey) => ({ studentKey })) },
  )
  if (!ref) throw new Error('赛季不能为空')
  return ref
}

describe('阵容组合备注', () => {
  it('阵容键: 我方角色·双方编成·赛季各自独立；站位顺序敏感，SPECIAL 顺序无关', () => {
    const base = refOf('s1')
    // SPECIAL 顺序在 compositionKey 里排序，顺序不同仍是同一套
    expect(refOf('s1', ['1', '2', '3', '4', '6', '5'])).toEqual(base)
    // STRIKER 顺序是站位，不同顺序是另一套阵容
    expect(matchupKey(refOf('s1', ['2', '1', '3', '4', '5', '6']).role, refOf('s1', ['2', '1', '3', '4', '5', '6']).mineKey, base.theirsKey)).not.toBe(
      matchupKey(base.role, base.mineKey, base.theirsKey),
    )
    // 我方角色不同
    expect(matchupEntryKey(refOf('s1', LEFT, RIGHT, 'defense'))).not.toBe(matchupEntryKey(base))
    // 对方编成不同
    expect(matchupEntryKey(refOf('s1', LEFT, ['7', '8', '9', '10', '11', '13']))).not.toBe(matchupEntryKey(base))
    // 赛季不同
    expect(matchupEntryKey(refOf('s2'))).not.toBe(matchupEntryKey(base))
    // 没有赛季（临时记录）时没有阵容键
    expect(matchupRef(null, { role: 'attack', slots: [{ studentKey: '1' }] }, { slots: [{ studentKey: '7' }] })).toBeNull()
  })

  it('保存·修改·删除: 同一个键只留一条，空备注删除该条，去掉首尾空白', async () => {
    const { service, seasonId } = await setup()
    const ref = refOf(seasonId)
    let f: MatchupsFile = await service.saveMatchupNote({ ...ref, note: '  是对策  ' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0].note).toBe('是对策')
    const first = f.items[0]

    f = await service.saveMatchupNote({ ...ref, note: '不是对策\n运气好过' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ ...ref, id: first.id, createdAt: first.createdAt, note: '不是对策\n运气好过' })

    // 角色、编成、赛季不同就是不同条目
    const withDefense = await service.saveMatchupNote({ ...refOf(seasonId, LEFT, RIGHT, 'defense'), note: '방덱 메모' })
    expect(withDefense.items).toHaveLength(2)
    const otherSeason = await service.createSeason('시즌 2')
    const withSeason = await service.saveMatchupNote({ ...refOf(otherSeason.id), note: '다른 시즌' })
    expect(withSeason.items).toHaveLength(3)

    // 빈 값(공백만)으로 저장하면 그 항목만 지운다
    const cleared = await service.saveMatchupNote({ ...ref, note: '   ' })
    expect(cleared.items.map((x) => x.note).sort()).toEqual(['다른 시즌', '방덱 메모'])
    // 없는 키를 빈 값으로 지워도 변화 없음
    const noop = await service.saveMatchupNote({ ...refOf(seasonId, ['2', '1', '3', '4', '5', '6']), note: '' })
    expect(noop.items).toHaveLength(2)
  })

  it('磁盘保存: 새로 열어도 남아 있다', async () => {
    const src = await setup()
    await src.service.saveMatchupNote({ ...refOf(src.seasonId), note: '不是对策' })
    const again = await setup(src.root)
    expect((await again.service.getMatchups()).items.map((x) => x.note)).toEqual(['不是对策'])
  })

  it('长度上限: 去掉首尾空白后判断，超过上限拒绝，正好上限可以', async () => {
    const { service, seasonId } = await setup()
    const ref = refOf(seasonId)
    await expect(service.saveMatchupNote({ ...ref, note: 'x'.repeat(BATTLE_NOTE_MAX + 1) })).rejects.toThrow(/最多/)
    const ok = await service.saveMatchupNote({ ...ref, note: `  ${'x'.repeat(BATTLE_NOTE_MAX)}  ` })
    expect(ok.items[0].note).toHaveLength(BATTLE_NOTE_MAX)

    await expect(service.saveMatchupNote({ ...ref, seasonId: '', note: 'a' })).rejects.toThrow(/赛季/)
    await expect(service.saveMatchupNote({ ...ref, role: 'middle' as Role, note: 'a' })).rejects.toThrow(/角色/)
    await expect(service.saveMatchupNote({ ...ref, mineKey: '', note: 'a' })).rejects.toThrow(/编成/)
    await expect(service.saveMatchupNote({ ...ref, note: null as unknown as string })).rejects.toThrow(/备注/)
  })

  it('战斗记录不再存备注', async () => {
    const { service, seasonId } = await setup()
    const { record } = await service.saveBattle(battle(seasonId, 'a'), null)
    expect(record).not.toBeNull()
    expect('note' in record!).toBe(false)
    const again = await service.updateBattle(record!)
    expect('note' in again).toBe(false)
  })

  it('删除赛季时把该赛季的阵容备注一并删掉', async () => {
    const { service, seasonId } = await setup()
    const other = await service.createSeason('시즌 2')
    await service.saveMatchupNote({ ...refOf(seasonId), note: 'a' })
    await service.saveMatchupNote({ ...refOf(other.id), note: 'b' })
    await service.deleteSeason(seasonId)
    expect((await service.getMatchups()).items.map((x) => x.note)).toEqual(['b'])
  })

  it('备份往返后备注还在；没有 matchups.json 的旧备份也能导入（备注为空）', async () => {
    const src = await setup()
    await src.service.saveBattle(battle(src.seasonId, 'a'), null)
    await src.service.saveMatchupNote({ ...refOf(src.seasonId), note: '不是对策' })
    const zip = await src.service.exportBackup('9.9.9')

    const dst = await setup()
    await dst.service.importBackup(zip)
    expect((await dst.service.getMatchups()).items.map((x) => x.note)).toEqual(['不是对策'])

    // 旧备份（没有 matchups.json）照常导入
    const { files } = await readBackup(zip)
    expect(files.has('matchups.json')).toBe(true)
    files.delete('matchups.json')
    const old = await buildBackup(files, '1.0.0')
    const legacy = await setup()
    await legacy.service.importBackup(old)
    expect((await legacy.service.getMatchups()).items).toEqual([])
  })

  it('文件校验: 合法文件通过；空备注·键重复·id 重复·更新版本都拒绝', () => {
    const iso = '2026-01-02T00:00:00.000Z'
    const entry = {
      id: '00000000-0000-4000-8000-000000000001',
      seasonId: 's1',
      role: 'attack',
      mineKey: '1>2>3>4|5+6',
      theirsKey: '7>8>9>10|11+12',
      note: '是对策',
      createdAt: iso,
      updatedAt: iso,
    }
    const good = { schema: 1, items: [entry] }
    expect(normalizeMatchups(good).items[0].note).toBe('是对策')
    expect(() => normalizeMatchups({ ...good, schema: 2 })).toThrow(/更新版本/)
    expect(() => normalizeMatchups({ schema: 1, items: [{ ...entry, note: '   ' }] })).toThrow(/note/)
    expect(() => normalizeMatchups({ schema: 1, items: [{ ...entry, note: 'x'.repeat(BATTLE_NOTE_MAX + 1) }] })).toThrow(/note/)
    // 同一个阵容键重复
    expect(() => normalizeMatchups({ schema: 1, items: [entry, { ...entry, id: '00000000-0000-4000-8000-000000000002' }] })).toThrow(/同一阵容/)
    // 同一个 id 重复
    expect(() => normalizeMatchups({ schema: 1, items: [entry, { ...entry, theirsKey: '9>8>7>10|11+12' }] })).toThrow(/id/)
    expect(() => normalizeMatchups({ schema: 1, items: [{ ...entry, role: 'middle' }] })).toThrow(/role/)
    expect(() => normalizeMatchups({ schema: 1, items: 'x' })).toThrow(/文件/)
  })
})
