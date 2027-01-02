// 战术大赛（전술대항전）排名计算（纯逻辑，无副作用）：
// - 普通排名 x：下一场可选对手的排名范围是 [next(x), x-1]（下界 next(x) = floor(7x/10)，上界 x-1），
//   其中最高可达（数字最小的名次）就是 next(x)
// - 前 6 名的基础范围不足 3 个对手，规则会向相邻名次补齐到至少 3 个（跳过自己）：
//   x=1 → {2,3,4}，x=2 → {1,3,4}，x=3 → {1,2,4}，x=4 → {1,2,3}，x=5 → {2,3,4}，x=6 → {3,4,5}
// - 再下一场：以“下一场最高可达 m = bestNext(x)”为基准，比较 m 与 m+1 再下一场的最高可达
//   （前 6 名的第二步同样走补齐规则，不能直接用普通公式）
// - 反向：排名 y 会被哪些对手攻击（对手池里含有 y 的所有排名）

/** 排名范围：1 名（最好）到 15000 名（最差） */
export const RANK_MIN = 1
export const RANK_MAX = 15000
/** 每场至少给出的对手数 */
export const MIN_OPPONENTS = 3
/** 基础范围不足 MIN_OPPONENTS 个对手的最大排名（x ≥ 7 起范围足够宽，x=6 只有 [4,5] 两人） */
export const SPECIAL_RANK_MAX = 6

/** 排名集合：普通排名是连续区间；前排补齐或反向结果逐个列出 */
export type RankSet = { kind: 'range'; lo: number; hi: number } | { kind: 'list'; ranks: number[] }

/** 换算公式：下一场对手的下界（普通排名的最高可达名次）。x=1 时算出 0，实际名次见 bestNext */
export function nextRank(x: number): number {
  return Math.floor((x * 7) / 10)
}

/** 前 6 名补齐后的对手排名（升序，至少 3 个，不含自己）：先往下（更靠前的名次）补，再往上补 */
function specialPool(x: number): number[] {
  const baseLo = Math.max(RANK_MIN, nextRank(x))
  const baseHi = x - 1
  const pool = new Set<number>()
  for (let r = baseLo; r <= baseHi; r++) pool.add(r)
  for (let d = 1; pool.size < MIN_OPPONENTS; d++) {
    const below = baseLo - d
    if (below >= RANK_MIN && below !== x) pool.add(below)
    if (pool.size >= MIN_OPPONENTS) break
    const above = Math.max(baseHi, 0) + d
    if (above >= RANK_MIN && above <= RANK_MAX && above !== x) pool.add(above)
  }
  return [...pool].sort((a, b) => a - b)
}

/** 可攻击的对手排名集合（下界 next(x)、上界 x-1；前 6 名按至少 3 个对手补齐） */
export function opponentPool(x: number): RankSet {
  if (x <= SPECIAL_RANK_MAX) return { kind: 'list', ranks: specialPool(x) }
  return { kind: 'range', lo: nextRank(x), hi: x - 1 }
}

/** 下一次最高可达名次：对手池里最小的排名，但不优于自己当前的名次（第 1 名不会再上升） */
export function bestNext(x: number): number {
  const pool = opponentPool(x)
  const best = pool.kind === 'range' ? pool.lo : Math.min(...pool.ranks)
  return Math.min(x, best)
}

/** 排名集合是否包含某个排名 */
export function rankSetHas(s: RankSet, rank: number): boolean {
  return s.kind === 'range' ? rank >= s.lo && rank <= s.hi : s.ranks.includes(rank)
}

/** 排名集合是否为空（连续区间 lo > hi，或列表无成员） */
export function rankSetEmpty(s: RankSet): boolean {
  return rankSetSize(s) === 0
}

/** 排名集合里的排名个数 */
export function rankSetSize(s: RankSet): number {
  return s.kind === 'range' ? Math.max(0, s.hi - s.lo + 1) : s.ranks.length
}

/**
 * 可能攻击排名 y 的对手排名（对手池里含有 y 的所有排名）：
 * - y ≥ 5：连续区间 [y+1, ceil(10(y+1)/7) - 1]（不会出现比 y 更靠前的攻击者）
 * - y ≤ 4：前 6 名的特殊池里也会有比 y 更靠前的对手，逐个检查后列出
 */
export function attackersOf(y: number): RankSet {
  const upper = Math.min(RANK_MAX, Math.ceil((10 * (y + 1)) / 7) - 1)
  if (y >= 5) return { kind: 'range', lo: y + 1, hi: upper }
  const ranks: number[] = []
  for (let k = RANK_MIN; k <= Math.max(SPECIAL_RANK_MAX, upper); k++) {
    if (rankSetHas(opponentPool(k), y)) ranks.push(k)
  }
  return { kind: 'list', ranks }
}

export interface NextOutlook {
  /** 下一场的最高可达 m = bestNext(x) */
  best: number
  /** 从 m 出发，再下一场的最高可达 */
  fromBest: number
  /** 相邻的差一名 m+1（x ≥ 7 时必在可攻击池内）及其再下一场的最高可达 */
  adjacent: number
  fromAdjacent: number
  /** m 与 m+1 的再下一场结果是否不同 */
  differs: boolean
}

/**
 * 再下一场对比：当前排名 x 先取下一场最高可达 m，再看 m 与 m+1 各自再下一场的最高可达。
 * 两者不同说明停在 m 与停在 m+1 有差别；相同则停哪一个都一样。
 * 前 6 名没有可比较的相邻进阶，返回 null
 */
export function nextOutlook(x: number): NextOutlook | null {
  if (x <= SPECIAL_RANK_MAX || x < RANK_MIN || x > RANK_MAX) return null
  const best = bestNext(x)
  const adjacent = best + 1
  const fromBest = bestNext(best)
  const fromAdjacent = bestNext(adjacent)
  return { best, fromBest, adjacent, fromAdjacent, differs: fromBest !== fromAdjacent }
}
