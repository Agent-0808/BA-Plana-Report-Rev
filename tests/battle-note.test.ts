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
import { matchupEntryKey, matchupKey, matchupRef, MATCHUP_LIMITS, normalizeMatchups, type MatchupsFile } from '../src/shared/matchups'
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
    let f: MatchupsFile = await service.saveMatchup({ ...ref, note: '  是对策  ' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0].note).toBe('是对策')
    const first = f.items[0]

    f = await service.saveMatchup({ ...ref, note: '不是对策\n运气好过' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ ...ref, id: first.id, createdAt: first.createdAt, note: '不是对策\n运气好过' })

    // 角色、编成、赛季不同就是不同条目
    const withDefense = await service.saveMatchup({ ...refOf(seasonId, LEFT, RIGHT, 'defense'), note: '방덱 메모' })
    expect(withDefense.items).toHaveLength(2)
    const otherSeason = await service.createSeason('시즌 2')
    const withSeason = await service.saveMatchup({ ...refOf(otherSeason.id), note: '다른 시즌' })
    expect(withSeason.items).toHaveLength(3)

    // 빈 값(공백만)으로 저장하면 그 항목만 지운다
    const cleared = await service.saveMatchup({ ...ref, note: '   ' })
    expect(cleared.items.map((x) => x.note).sort()).toEqual(['다른 시즌', '방덱 메모'])
    // 없는 키를 빈 값으로 지워도 변화 없음
    const noop = await service.saveMatchup({ ...refOf(seasonId, ['2', '1', '3', '4', '5', '6']), note: '' })
    expect(noop.items).toHaveLength(2)
  })

  it('磁盘保存: 새로 열어도 남아 있다', async () => {
    const src = await setup()
    await src.service.saveMatchup({ ...refOf(src.seasonId), note: '不是对策' })
    const again = await setup(src.root)
    expect((await again.service.getMatchups()).items.map((x) => x.note)).toEqual(['不是对策'])
  })

  it('长度上限: 去掉首尾空白后判断，超过上限拒绝，正好上限可以', async () => {
    const { service, seasonId } = await setup()
    const ref = refOf(seasonId)
    await expect(service.saveMatchup({ ...ref, note: 'x'.repeat(BATTLE_NOTE_MAX + 1) })).rejects.toThrow(/最多/)
    const ok = await service.saveMatchup({ ...ref, note: `  ${'x'.repeat(BATTLE_NOTE_MAX)}  ` })
    expect(ok.items[0].note).toHaveLength(BATTLE_NOTE_MAX)

    await expect(service.saveMatchup({ ...ref, seasonId: '', note: 'a' })).rejects.toThrow(/赛季/)
    await expect(service.saveMatchup({ ...ref, role: 'middle' as Role, note: 'a' })).rejects.toThrow(/角色/)
    await expect(service.saveMatchup({ ...ref, mineKey: '', note: 'a' })).rejects.toThrow(/编成/)
    await expect(service.saveMatchup({ ...ref, note: null as unknown as string })).rejects.toThrow(/备注/)
    await expect(service.saveMatchup({ ...ref, source: 'x'.repeat(MATCHUP_LIMITS.source + 1), learned: true })).rejects.toThrow(/来源/)
    await expect(service.saveMatchup({ ...ref, source: null as unknown as string })).rejects.toThrow(/来源/)
    await expect(service.saveMatchup({ ...ref, learned: 'yes' as unknown as boolean })).rejects.toThrow(/参考/)
  })

  it('参考解法: 备注与来源都可空；按 id 可改编成；清空参考解法的备注只清文字', async () => {
    const { service, seasonId } = await setup()
    const ref = refOf(seasonId)
    // 只有参考解法标记也能保存
    let f = await service.saveMatchup({ ...ref, learned: true })
    expect(f.items).toHaveLength(1)
    const id = f.items[0].id
    expect(f.items[0]).toMatchObject({ ...ref, learned: true })
    expect(f.items[0].note).toBeUndefined()
    expect(f.items[0].source).toBeUndefined()

    // 不带 id 的保存按阵容键 upsert，并保留参考解法标记
    f = await service.saveMatchup({ ...ref, note: '  攻略 70%  ', source: '  https://example.com/deck  ' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ id, learned: true, note: '攻略 70%', source: 'https://example.com/deck' })

    // 导入页清空备注时只清文字，参考解法标记和来源留着
    f = await service.saveMatchup({ ...ref, note: '   ' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ id, learned: true, source: 'https://example.com/deck' })
    expect(f.items[0].note).toBeUndefined()

    // 来源也能清掉；参考解法标记还在，所以条目保留
    f = await service.saveMatchup({ ...ref, source: '' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ id, learned: true })
    expect(f.items[0].source).toBeUndefined()

    // 按 id 修改编成（键变了）
    const moved = refOf(seasonId, LEFT, ['7', '8', '9', '10', '11', '13'])
    f = await service.saveMatchup({ ...moved, id, note: '换了一套' })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ id, ...moved, learned: true, note: '换了一套' })

    // 改成另一条已有的组合会被拒绝
    const other = refOf(seasonId, LEFT, ['7', '8', '9', '10', '12', '13'])
    f = await service.saveMatchup({ ...other, learned: true })
    const otherId = f.items.find((x) => x.id !== id)!.id
    await expect(service.saveMatchup({ ...moved, id: otherId, note: '重叠' })).rejects.toThrow(/已经有一条/)
    await expect(service.saveMatchup({ ...moved, id: '00000000-0000-4000-8000-000000000001', note: 'x' })).rejects.toThrow(/不存在/)

    // 删除参考解法条目；再删一次没有变化
    f = await service.deleteMatchup(id)
    expect(f.items.map((x) => x.id)).toEqual([otherId])
    f = await service.deleteMatchup(id)
    expect(f.items.map((x) => x.id)).toEqual([otherId])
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
    await service.saveMatchup({ ...refOf(seasonId), note: 'a' })
    await service.saveMatchup({ ...refOf(other.id), note: 'b' })
    await service.deleteSeason(seasonId)
    expect((await service.getMatchups()).items.map((x) => x.note)).toEqual(['b'])
  })

  it('备份往返后备注还在；没有 matchups.json 的旧备份也能导入（备注为空）', async () => {
    const src = await setup()
    await src.service.saveBattle(battle(src.seasonId, 'a'), null)
    await src.service.saveMatchup({ ...refOf(src.seasonId), note: '不是对策' })
    const learnedRef = refOf(src.seasonId, ['2', '1', '3', '4', '5', '6'], RIGHT)
    await src.service.saveMatchup({ ...learnedRef, learned: true, source: '攻略站', note: '先手冻住坦' })
    const zip = await src.service.exportBackup('9.9.9')

    const dst = await setup()
    await dst.service.importBackup(zip)
    const imported = (await dst.service.getMatchups()).items
    expect(imported.map((x) => x.note).sort()).toEqual(['不是对策', '先手冻住坦'])
    expect(imported.find((x) => x.learned)).toMatchObject({ learned: true, source: '攻略站' })

    // 旧备份（没有 matchups.json）照常导入
    const { files } = await readBackup(zip)
    expect(files.has('matchups.json')).toBe(true)
    files.delete('matchups.json')
    const old = await buildBackup(files, '1.0.0')
    const legacy = await setup()
    await legacy.service.importBackup(old)
    expect((await legacy.service.getMatchups()).items).toEqual([])
  })

  it('文件校验: 合法文件通过；1판은 2판으로 올려 읽는다；빈 항목·键重复·id 重复·更新版本都拒绝', () => {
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
    // 1판(备注만 있던 판): 2판으로 올려 읽는다
    const upgraded = normalizeMatchups({ schema: 1, items: [entry] })
    expect(upgraded.schema).toBe(2)
    expect(upgraded.items[0].note).toBe('是对策')
    expect(upgraded.items[0].learned).toBeUndefined()
    expect(() => normalizeMatchups({ schema: 1, items: [{ ...entry, note: '   ' }] })).toThrow(/note/)
    expect(() => normalizeMatchups({ schema: 1, items: [{ ...entry, note: 'x'.repeat(BATTLE_NOTE_MAX + 1) }] })).toThrow(/note/)
    // 2판: 参考解法 표시만 있거나 来源만 있어도 된다 (备注·来源은 비울 수 있다)
    const learnedOnly = { id: entry.id, seasonId: 's1', role: 'attack', mineKey: entry.mineKey, theirsKey: entry.theirsKey, learned: true as const, createdAt: iso, updatedAt: iso }
    expect(normalizeMatchups({ schema: 2, items: [learnedOnly] }).items[0]).toEqual(learnedOnly)
    expect(normalizeMatchups({ schema: 2, items: [{ ...entry, note: '  ', source: '  https://example.com/x  ', learned: true }] }).items[0]).toMatchObject({
      source: 'https://example.com/x',
      learned: true,
    })
    // 备注·来源·参考解法 표시가 모두 비면 빈 항목으로 거절
    expect(() => normalizeMatchups({ schema: 2, items: [{ ...entry, note: '   ' }] })).toThrow(/空条目/)
    expect(() => normalizeMatchups({ schema: 2, items: [{ ...entry, learned: false }] })).toThrow(/learned/)
    expect(() => normalizeMatchups({ schema: 2, items: [{ ...entry, source: 'x'.repeat(MATCHUP_LIMITS.source + 1) }] })).toThrow(/source/)
    expect(() => normalizeMatchups({ ...upgraded, schema: 3 })).toThrow(/更新版本/)
    // 同一个阵容键重复
    expect(() => normalizeMatchups({ schema: 2, items: [entry, { ...entry, id: '00000000-0000-4000-8000-000000000002' }] })).toThrow(/同一阵容/)
    // 同一个 id 重复
    expect(() => normalizeMatchups({ schema: 2, items: [entry, { ...entry, theirsKey: '9>8>7>10|11+12' }] })).toThrow(/id/)
    expect(() => normalizeMatchups({ schema: 2, items: [{ ...entry, role: 'middle' }] })).toThrow(/role/)
    expect(() => normalizeMatchups({ schema: 2, items: 'x' })).toThrow(/文件/)
  })
})
