// al1s.xyz 导出 JSON → 参考解法草稿：结构容错、学生名解析、部分匹配留空与备注/来源格式。
// 不依赖真实网络或 DOM：导出的 JSON 结构来自 scripts/al1s-export.user.js。

import { describe, expect, it } from 'vitest'
import {
  AL1S_EXPORT_KIND,
  al1sSourceText,
  al1sWinRateText,
  buildAl1sNameIndex,
  draftAl1sExport,
  parseAl1sExport,
  type Al1sExport,
} from '../src/shared/al1s'
import { slotsKey } from '../src/shared/squads'
import type { RosterStudent } from '../src/shared/types'

const AT = '2026-12-30T12:00:41.668+00:00'

const DEFENSE = ['艾米', '妮露（制服）', '星野', '晴奈（新年）', '满（礼服）', '八云']
const ATTACK = ['椿', '鹤城', '妮露（制服）', '伊织（泳装）', '皋月', '满（礼服）']

const student = (key: string, name: string, extra: Partial<RosterStudent> = {}): RosterStudent => ({
  key,
  ids: [Number(key)],
  name,
  baseName: name,
  variant: null,
  squad: 'striker',
  released: { jp: true, global: true },
  aliases: [],
  order: 0,
  icons: [],
  refs: [],
  searchNames: [],
  ...extra,
})

const ROSTER: RosterStudent[] = [
  student('10001', '艾米'),
  student('10111', '妮露（制服）'),
  student('10005', '星野'),
  student('10057', '晴奈（新年）'),
  student('20053', '满（礼服）'),
  student('20052', '八云'),
  student('13009', '椿'),
  student('10013', '鹤城'),
  student('10023', '伊织（泳装）'),
  student('20040', '皋月'),
  student('10045', '星野（泳装）'),
]

const sample = (over: Partial<Al1sExport> = {}): Al1sExport => ({
  kind: AL1S_EXPORT_KIND,
  version: 1,
  mode: 'attack',
  query: DEFENSE,
  exportedAt: '2027-01-02T12:00:00.000Z',
  results: [{ defense: DEFENSE, attack: ATTACK, winRate: 100, source: { name: 'DEAD', at: AT } }],
  ...over,
})

describe('al1s 导出解析', () => {
  it('读取合法导出：保留方向、查询、结果里的胜率与来源', () => {
    const data = parseAl1sExport(JSON.stringify(sample()))
    expect(data.mode).toBe('attack')
    expect(data.query).toEqual(DEFENSE)
    expect(data.results).toEqual([{ index: 1, defense: DEFENSE, attack: ATTACK, winRate: 100, source: { name: 'DEAD', at: AT } }])
    expect(data.skipped).toBeUndefined()
  })

  it('胜率与来源可以省略；来源只留名字或只有时间也可以', () => {
    const data = parseAl1sExport(
      JSON.stringify(
        sample({
          results: [
            { defense: DEFENSE, attack: ATTACK },
            { defense: DEFENSE, attack: ATTACK, source: { name: 'DEAD' } },
            { defense: DEFENSE, attack: ATTACK, source: { at: AT } },
          ],
        }),
      ),
    )
    expect(data.results[0].winRate).toBeUndefined()
    expect(data.results[0].source).toBeUndefined()
    expect(data.results[1].source).toEqual({ name: 'DEAD' })
    expect(data.results[2].source).toEqual({ at: AT })
    expect(data.results.map((r) => r.index)).toEqual([1, 2, 3])
  })

  it('整体格式不对时给出明确的错误', () => {
    expect(() => parseAl1sExport('')).toThrow(/粘贴/)
    expect(() => parseAl1sExport('not json')).toThrow(/无法解析/)
    expect(() => parseAl1sExport('[]')).toThrow(/JSON 对象/)
    expect(() => parseAl1sExport(JSON.stringify({ ...sample(), kind: 'other' }))).toThrow(/不是 al1s/)
    expect(() => parseAl1sExport(JSON.stringify({ ...sample(), version: 2 }))).toThrow(/更新版本/)
    expect(() => parseAl1sExport(JSON.stringify({ ...sample(), mode: 'both' }))).toThrow(/查询方向/)
    expect(() => parseAl1sExport(JSON.stringify({ ...sample(), results: [] }))).toThrow(/没有查询结果/)
    expect(() => parseAl1sExport(JSON.stringify({ ...sample(), results: Array(501).fill({ defense: DEFENSE, attack: ATTACK }) }))).toThrow(/最多导入/)
  })

  it('单条结果结构异常只跳过这一条，其余条目与原始序号都保留', () => {
    const data = parseAl1sExport(
      JSON.stringify({
        ...sample(),
        results: [
          { defense: DEFENSE, attack: ATTACK },
          { defense: DEFENSE.slice(0, 5), attack: ATTACK },
          { defense: DEFENSE, attack: ATTACK, winRate: 101 },
          { defense: DEFENSE, attack: [ATTACK[1], ATTACK[0], ...ATTACK.slice(2)], winRate: 50 },
        ],
      }),
    )
    expect(data.results.map((r) => r.index)).toEqual([1, 4])
    expect(data.skipped).toEqual([
      { index: 2, error: '第 2 条结果：防守方需要 6 名学生' },
      { index: 3, error: '第 3 条结果：胜率无效' },
    ])
    const rows = draftAl1sExport(data, ROSTER)
    expect(rows.map((r) => r.index)).toEqual([1, 2, 3, 4])
    expect(rows[1].error).toBe('第 2 条结果：防守方需要 6 名学生')
    expect(rows[3].error).toBeUndefined()
  })
})

describe('名字解析与参考解法草稿', () => {
  it('中文名（全角/半角括号、空格差异）能解析为名册里的学生 key', () => {
    const index = buildAl1sNameIndex(ROSTER)
    expect(index.lookup('妮露（制服）')).toEqual({ key: '10111' })
    expect(index.lookup('妮露(制服)')).toEqual({ key: '10111' })
    expect(index.lookup(' 星野 ')).toEqual({ key: '10005' })
    expect(index.lookup('星野（泳装）')).toEqual({ key: '10045' })
    expect(index.lookup('不存在')).toEqual({ error: '名册里找不到学生「不存在」' })
  })

  it('多语言名字与别名也能用；多个学生对上同一个名字时不猜', () => {
    const roster: RosterStudent[] = [
      student('10001', '艾米', { searchNames: ['Aimi', '艾米'] }),
      student('20001', '另一个', { aliases: ['艾米'] }),
      student('20002', '第三', { searchNames: ['同一个'] }),
      student('20003', '第四', { aliases: ['同一个'] }),
    ]
    const index = buildAl1sNameIndex(roster)
    expect(index.lookup('Aimi')).toEqual({ key: '10001' })
    // 名字（core）优先于别名：别名冲突不影响正名的唯一解析
    expect(index.lookup('艾米')).toEqual({ key: '10001' })
    // 两个核心名字撞在一起才报无法唯一确定
    const coreClash = buildAl1sNameIndex([student('1', '同名'), student('2', '同名', { searchNames: ['同名'] })])
    expect(coreClash.lookup('同名')).toEqual({ error: '学生「同名」对应多名学生，无法唯一确定' })
    // 只有别名撞上时也报无法唯一确定
    const aliasClash = buildAl1sNameIndex([student('1', 'A', { aliases: ['别名'] }), student('2', 'B', { aliases: ['别名'] })])
    expect(aliasClash.lookup('别名')).toEqual({ error: '学生「别名」对应多名学生，无法唯一确定' })
  })

  it('进攻作业：防守方是被查询编成，进攻方是我方解法；胜率与出处写进草稿', () => {
    const rows = draftAl1sExport(sample(), ROSTER)
    expect(rows).toHaveLength(1)
    expect(rows[0].error).toBeUndefined()
    expect(rows[0].missing).toEqual([])
    expect(rows[0].role).toBe('attack')
    expect(slotsKey(rows[0].targetSlots)).toBe('10001>10111>10005>10057|20052+20053')
    expect(slotsKey(rows[0].answerSlots)).toBe('13009>10013>10111>10023|20040+20053')
    expect(rows[0].note).toBe('al1s 胜率 100.0%')
    expect(rows[0].source).toBe(`al1s.xyz · DEAD · ${localStamp(AT)}`)
  })

  it('防守作业：防守方是我方解法，进攻方是被查询编成', () => {
    const rows = draftAl1sExport(sample({ mode: 'defense' }), ROSTER)
    expect(rows[0].role).toBe('defense')
    expect(slotsKey(rows[0].answerSlots)).toBe('10001>10111>10005>10057|20052+20053')
    expect(slotsKey(rows[0].targetSlots)).toBe('13009>10013>10111>10023|20040+20053')
  })

  it('没有胜率或来源也能生成草稿；备注与来源字段随之省略', () => {
    const rows = draftAl1sExport(sample({ results: [{ defense: DEFENSE, attack: ATTACK }] }), ROSTER)
    expect(rows[0].answerSlots).toEqual(['13009', '10013', '10111', '10023', '20040', '20053'])
    expect(rows[0].targetSlots).toEqual(['10001', '10111', '10005', '10057', '20053', '20052'])
    expect(rows[0].note).toBeUndefined()
    expect(rows[0].source).toBeUndefined()
  })

  it('个别名字找不到时只留空对应槽位，同一条里其余学生照常填入', () => {
    const rows = draftAl1sExport(sample({ results: [{ defense: DEFENSE, attack: ['未知学生', '鹤城', '妮露（制服）', '伊织（泳装）', '另一个未知', '满（礼服）'] }] }), ROSTER)
    expect(rows[0].error).toBeUndefined()
    expect(rows[0].answerSlots).toEqual([null, '10013', '10111', '10023', null, '20053'])
    expect(rows[0].targetSlots).toHaveLength(6)
    expect(rows[0].missing).toEqual([
      '我方（进攻方）第 1 位：名册里找不到学生「未知学生」',
      '我方（进攻方）第 5 位：名册里找不到学生「另一个未知」',
    ])
  })

  it('编成内重名只清空后一个槽位并说明原因', () => {
    const rows = draftAl1sExport(sample({ results: [{ defense: DEFENSE, attack: [...ATTACK.slice(0, 5), '椿'] }] }), ROSTER)
    expect(rows[0].error).toBeUndefined()
    expect(rows[0].answerSlots[5]).toBeNull()
    expect(rows[0].missing).toEqual(['我方（进攻方）第 6 位「椿」：与同侧另一位学生重复'])
  })

  it('同批结果重复时标出原因，不阻塞其它条目', () => {
    const rows = draftAl1sExport(
      sample({
        results: [
          { defense: DEFENSE, attack: ATTACK },
          { defense: DEFENSE, attack: ATTACK },
          { defense: DEFENSE, attack: [...ATTACK].reverse() }, // STRIKER 顺序不同 → 不同阵容
        ],
      }),
      ROSTER,
    )
    expect(rows[0].error).toBeUndefined()
    expect(rows[1].error).toBe('与第 1 条结果的阵容组合相同')
    expect(rows[2].error).toBeUndefined()
  })

  it('胜率与来源文字格式', () => {
    expect(al1sWinRateText(100)).toBe('al1s 胜率 100.0%')
    expect(al1sWinRateText(66.666)).toBe('al1s 胜率 66.7%')
    expect(al1sSourceText(undefined)).toBeUndefined()
    expect(al1sSourceText({})).toBeUndefined()
    expect(al1sSourceText({ name: 'DEAD' })).toBe('al1s.xyz · DEAD')
    expect(al1sSourceText({ at: AT })).toBe(`al1s.xyz · ${localStamp(AT)}`)
  })
})

const localStamp = (iso: string): string => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
