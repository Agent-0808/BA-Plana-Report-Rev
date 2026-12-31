// OCR 候选数组 → 学生匹配的单元测试（resolveByOcr 支持多语言名/基本名/别名与多候选取最高分）。

import { describe, expect, it } from 'vitest'
import type { DraftSlot } from '../src/renderer/src/lib/draft'
import { resolveByOcr } from '../src/renderer/src/lib/draft'
import type { RosterStudent } from '../src/shared/types'

const stu = (
  key: string,
  name: string,
  extra: Partial<RosterStudent> = {},
): RosterStudent =>
  ({
    key,
    ids: [Number(key)],
    name,
    baseName: name.replace(/[（(].*$/, ''),
    variant: null,
    squad: 'striker',
    released: { jp: true, global: true },
    aliases: [],
    aliasesOwn: true,
    order: Number(key),
    icons: [],
    refs: [],
    searchNames: [],
    ...extra,
  }) as RosterStudent

const slot = (extra: Partial<DraftSlot> = {}): DraftSlot => ({
  studentKey: '1',
  damage: 1,
  status: 'ok',
  resolved: true,
  resolvedBy: 'auto',
  damageResolved: true,
  candidates: [],
  variants: [],
  refConflict: false,
  ocrText: null,
  learn: false,
  ...extra,
})

const students = new Map<string, RosterStudent>([
  ['10000', stu('10000', '阿露', { searchNames: ['爱露', '阿露', '亞瑠', 'アル', 'Aru', '아루'] })],
  ['10098', stu('10098', '星野（武装）', { baseName: '星野', variant: '武装', searchNames: ['星野（武装）', 'Hoshino (Armed)'] })],
  ['10099', stu('10099', '星野', { baseName: '星野', searchNames: ['星野'] })],
])
const pool = ['10000', '10098', '10099']

describe('resolveByOcr（多候选）', () => {
  it('多候选里任意一个明确命中就会确定，并保存命中的候选文本', () => {
    const r = resolveByOcr(slot({ status: 'low', resolved: false, resolvedBy: null }), ['乱码', '阿露'], students, pool)
    expect(r.studentKey).toBe('10000')
    expect(r.resolved).toBe(true)
    expect(r.resolvedBy).toBe('ocr')
    expect(r.ocrText).toBe('阿露')
  })

  it('英文/日文/韩文候选也能命中多语言名', () => {
    for (const q of ['Aru', 'アル', '아루', '爱露']) {
      const r = resolveByOcr(slot({ resolved: false, resolvedBy: null }), [q], students, pool)
      expect(r.studentKey, q).toBe('10000')
      expect(r.ocrText).toBe(q)
    }
  })

  it('基本名（星野）能匹配形态学生；两个形态同分时不自动确定', () => {
    const one = resolveByOcr(slot({ resolved: false, resolvedBy: null }), ['星野'], students, ['10098'])
    expect(one.resolved).toBe(true)
    expect(one.studentKey).toBe('10098')
    const tie = resolveByOcr(slot({ resolved: false, resolvedBy: null }), ['星野'], students, pool)
    expect(tie.resolved).toBe(false)
    expect(tie.ocrText).toBe('星野')
    const v = resolveByOcr(slot({ status: 'variant', resolved: false, resolvedBy: null, variants: ['10098'] }), ['星野'], students, pool)
    expect(v.studentKey).toBe('10098')
    expect(v.resolved).toBe(true)
  })

  it('都不匹配时不确定，ocrText 保存第一个候选', () => {
    const r = resolveByOcr(slot({ resolved: false, resolvedBy: null, studentKey: '1' }), ['完全无关', '其它'], students, pool)
    expect(r.resolved).toBe(false)
    expect(r.studentKey).toBe('1')
    expect(r.ocrText).toBe('完全无关')
  })

  it('管理员预设别名（aliasesOwn=false）不参与识别，自己的别名参与', () => {
    const preset = new Map([['20000', stu('20000', '某某', { aliases: ['测试别名'], aliasesOwn: false })]])
    const own = new Map([['20000', stu('20000', '某某', { aliases: ['测试别名'], aliasesOwn: true })]])
    expect(resolveByOcr(slot({ resolved: false, resolvedBy: null }), ['测试别名'], preset, ['20000']).resolved).toBe(false)
    const r = resolveByOcr(slot({ resolved: false, resolvedBy: null }), ['测试别名'], own, ['20000'])
    expect(r.resolved).toBe(true)
    expect(r.studentKey).toBe('20000')
  })

  it('refConflict 槽位只记录候选文本，不自动确定', () => {
    const r = resolveByOcr(slot({ resolved: false, resolvedBy: null, refConflict: true, studentKey: '1' }), ['阿露'], students, pool)
    expect(r.resolved).toBe(false)
    expect(r.studentKey).toBe('1')
    expect(r.ocrText).toBe('阿露')
  })
})
