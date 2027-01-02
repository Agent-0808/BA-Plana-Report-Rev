// 名册同步的多语言名补齐：SchaleDB 单语言源 → 合并其它语言 Names → searchNames 含中文名。
// 解决桌面端镜像不可用时降级到 schaledb.com/data/kr 后，中文名（如 al1s 导出的「椿」）无法匹配。

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataStore } from '../src/main/store'
import { AppService } from '../src/core/service'
import { buildRoster, hasStudentNames, iconPath, mergeSchaleNames, schaleStudentsUrl } from '../src/shared/roster'

const rawStudent = (id: number, name: string) => ({
  Id: id,
  Name: name,
  SquadType: 'Striker',
  IsReleased: [true, true],
  DefaultOrder: id,
  WeaponType: 'HG',
})

const krRaw = Array.from({ length: 100 }, (_, i) => rawStudent(10000 + i, `학생${i}`))
const cnRaw = Array.from({ length: 100 }, (_, i) => rawStudent(10000 + i, `学生${i}`))
cnRaw[9] = rawStudent(10009, '椿')

afterEach(() => vi.unstubAllGlobals())

describe('名册多语言名合并', () => {
  it('识别原始数据缺少 Names，合并后带多语言名', () => {
    expect(hasStudentNames(krRaw)).toBe(false)
    const merged = mergeSchaleNames(krRaw, 'kr', [{ lang: 'cn', raw: cnRaw }])
    expect(hasStudentNames(merged)).toBe(true)
    const roster = buildRoster(merged)
    expect(roster.find((s) => s.key === '10009')?.name).toBe('학생9')
    expect(roster.find((s) => s.key === '10009')?.searchNames).toContain('椿')
    expect(roster.find((s) => s.key === '10009')?.searchNames).toContain('학생9')
  })

  it('部分语言请求失败也保留已拿到的名字，并保持对象形态', () => {
    const byId: Record<string, unknown> = Object.fromEntries(krRaw.map((s) => [String(s.Id), s]))
    const merged = mergeSchaleNames(byId, 'kr', [{ lang: 'cn', raw: cnRaw }]) as Record<string, { Names?: Record<string, string> }>
    expect(merged['10009'].Names).toEqual({ kr: '학생9', cn: '椿' })
    expect(merged['10000'].Names).toEqual({ kr: '학생0', cn: '学生0' })
  })
})

describe('syncRoster 降级到 SchaleDB 时补齐中文名', () => {
  it('镜像失败、只有 kr 与 cn 可用时，名册仍带 searchNames', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ba-names-'))
    const store = new DataStore(join(root, 'BA-DATA'), join(root, 'mirror', 'BA-DATA'))
    await store.init()
    // 预置图标，避免同步时走图标下载
    for (const s of krRaw) await store.writeFile(iconPath(s.Id), new Uint8Array([1, 2, 3]))
    const service = new AppService(store)

    vi.stubGlobal('fetch', async (url: string | URL) => {
      const u = String(url)
      if (u === schaleStudentsUrl('kr')) return new Response(JSON.stringify(krRaw), { status: 200 })
      if (u === schaleStudentsUrl('cn')) return new Response(JSON.stringify(cnRaw), { status: 200 })
      throw new Error('offline')
    })

    const synced = await service.syncRoster(() => undefined)
    expect(synced.source).toBe('schaledb')
    expect(synced.students.find((s) => s.key === '10009')?.searchNames).toContain('椿')
    expect((await service.getRoster()).students.find((s) => s.key === '10009')?.searchNames).toContain('椿')
  })
})
