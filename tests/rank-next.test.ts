// 战术大赛排名计算：公式、前 6 名补齐对手池、再下一场对比与反向攻击者范围。

import { describe, expect, it } from 'vitest'
import {
  RANK_MAX,
  attackersOf,
  bestNext,
  nextRank,
  opponentPool,
  rankSetEmpty,
  rankSetHas,
  nextOutlook,
  type RankSet,
} from '../src/shared/rankNext'

const asList = (s: RankSet) => (s.kind === 'list' ? s.ranks : Array.from({ length: s.hi - s.lo + 1 }, (_, i) => s.lo + i))

describe('排名计算公式', () => {
  it('next(x) = floor(7x/10)', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 10, 47, 100, 143, 144, 145, 15000].map(nextRank)).toEqual([
      0, 1, 2, 2, 3, 4, 4, 7, 32, 70, 100, 100, 101, 10500,
    ])
  })

  it('阶梯：同一目标排名可能对应两个相邻的当前排名', () => {
    // 143 与 144 的下一场最高可达都是 100
    expect(nextRank(143)).toBe(100)
    expect(nextRank(144)).toBe(100)
    expect(nextRank(145)).toBe(101)
    // 46 与 47 都是 32
    expect(nextRank(46)).toBe(32)
    expect(nextRank(47)).toBe(32)
  })
})

describe('对手池', () => {
  it('普通排名：连续区间 [next(x), x-1]', () => {
    expect(opponentPool(7)).toEqual({ kind: 'range', lo: 4, hi: 6 })
    expect(opponentPool(47)).toEqual({ kind: 'range', lo: 32, hi: 46 })
    expect(opponentPool(100)).toEqual({ kind: 'range', lo: 70, hi: 99 })
    expect(opponentPool(RANK_MAX)).toEqual({ kind: 'range', lo: 10500, hi: 14999 })
  })

  it('前 6 名：不足 3 个对手时向相邻名次补齐，跳过自己', () => {
    const expected: Record<number, number[]> = {
      1: [2, 3, 4],
      2: [1, 3, 4],
      3: [1, 2, 4],
      4: [1, 2, 3],
      5: [2, 3, 4],
      6: [3, 4, 5],
    }
    for (const [x, ranks] of Object.entries(expected)) {
      const pool = opponentPool(Number(x))
      expect(pool).toEqual({ kind: 'list', ranks })
      // 至少 3 个、升序、不含自己、都在合法范围内
      expect(ranks.length).toBeGreaterThanOrEqual(3)
      expect(ranks).not.toContain(Number(x))
      expect([...ranks].sort((a, b) => a - b)).toEqual(ranks)
    }
  })

  it('补齐只影响前 6 名；x ≥ 7 时对手池就是普通区间', () => {
    for (let x = 7; x <= 200; x++) {
      const pool = opponentPool(x)
      expect(pool).toEqual({ kind: 'range', lo: nextRank(x), hi: x - 1 })
    }
  })
})

describe('下一次最高可达', () => {
  it('前排特殊规则（含 x=1 保持第 1、x=5/6 比公式更优）', () => {
    expect([1, 2, 3, 4, 5, 6].map(bestNext)).toEqual([1, 1, 1, 1, 2, 3])
    // 公式在 5、6 名给出的下界偏高，补齐后实际更高
    expect(nextRank(5)).toBe(3)
    expect(nextRank(6)).toBe(4)
  })

  it('x ≥ 7 等于 next(x)', () => {
    for (let x = 7; x <= RANK_MAX; x++) expect(bestNext(x)).toBe(nextRank(x))
  })
})

describe('反向：可能攻击排名 y 的对手', () => {
  it('前 4 名会包含更靠前的对手（前 6 名特殊池导致）', () => {
    expect(attackersOf(1)).toEqual({ kind: 'list', ranks: [2, 3, 4] })
    expect(attackersOf(2)).toEqual({ kind: 'list', ranks: [1, 3, 4, 5] })
    expect(attackersOf(3)).toEqual({ kind: 'list', ranks: [1, 2, 4, 5, 6] })
    expect(attackersOf(4)).toEqual({ kind: 'list', ranks: [1, 2, 3, 5, 6, 7] })
  })

  it('y ≥ 5 是连续区间 [y+1, ceil(10(y+1)/7) - 1]', () => {
    expect(attackersOf(5)).toEqual({ kind: 'range', lo: 6, hi: 8 })
    expect(attackersOf(6)).toEqual({ kind: 'range', lo: 7, hi: 9 })
    expect(attackersOf(47)).toEqual({ kind: 'range', lo: 48, hi: 68 })
    expect(attackersOf(100)).toEqual({ kind: 'range', lo: 101, hi: 144 })
  })

  it('与对手池互逆：y 在 x 的对手池里 ⇔ x 在 y 的攻击者里（抽样验证）', () => {
    for (const y of [1, 2, 3, 4, 5, 6, 7, 10, 20, 47, 100, 999]) {
      const attackers = attackersOf(y)
      for (const x of [1, 2, 3, 4, 5, 6, 7, 8, 19, 20, 47, 68, 69, 101, 144, 145]) {
        expect(rankSetHas(attackers, x)).toBe(rankSetHas(opponentPool(x), y))
      }
    }
  })

  it('最后一名（15000）没有被攻击者：结果为空', () => {
    const s = attackersOf(RANK_MAX)
    expect(rankSetEmpty(s)).toBe(true)
    expect(asList(s)).toEqual([])
  })
})

describe('再下一场：m 与 m+1 的下一步对比', () => {
  it('x=10：下一场最高 7，7→4 而 8→5，两者有差别', () => {
    expect(nextOutlook(10)).toEqual({ best: 7, fromBest: 4, adjacent: 8, fromAdjacent: 5, differs: true })
  })

  it('前 6 名补齐后的第二步：7→4→1、8→5→2、9→6→3', () => {
    expect(nextOutlook(7)).toEqual({ best: 4, fromBest: 1, adjacent: 5, fromAdjacent: 2, differs: true })
    expect(nextOutlook(8)).toEqual({ best: 5, fromBest: 2, adjacent: 6, fromAdjacent: 3, differs: true })
    expect(nextOutlook(9)).toEqual({ best: 6, fromBest: 3, adjacent: 7, fromAdjacent: 4, differs: true })
  })

  it('19：13 与 14 再下一场同为 9，停在哪个都一样', () => {
    expect(nextOutlook(19)).toEqual({ best: 13, fromBest: 9, adjacent: 14, fromAdjacent: 9, differs: false })
  })

  it('46、47：下一场最高同为 32，32→22 而 33→23', () => {
    const expected = { best: 32, fromBest: 22, adjacent: 33, fromAdjacent: 23, differs: true }
    expect(nextOutlook(46)).toEqual(expected)
    expect(nextOutlook(47)).toEqual(expected)
  })

  it('22：15→10 而 16→11', () => {
    expect(nextOutlook(22)).toEqual({ best: 15, fromBest: 10, adjacent: 16, fromAdjacent: 11, differs: true })
  })

  it('前 6 名与越界返回 null', () => {
    for (const x of [0, 1, 2, 3, 4, 5, 6, RANK_MAX + 1]) expect(nextOutlook(x)).toBeNull()
  })

  it('相邻名次都在对手池内，且两项都等于 bestNext 的结果', () => {
    for (const x of [7, 9, 10, 19, 22, 46, 47, 100, 205, 206, 207, 999, 5000, RANK_MAX]) {
      const o = nextOutlook(x)!
      const m = bestNext(x)
      expect(o.best).toBe(m)
      expect(rankSetHas(opponentPool(x), o.best)).toBe(true)
      expect(rankSetHas(opponentPool(x), o.adjacent)).toBe(true)
      expect(o.fromBest).toBe(bestNext(m))
      expect(o.fromAdjacent).toBe(bestNext(m + 1))
      expect(o.differs).toBe(o.fromBest !== o.fromAdjacent)
    }
  })
})
