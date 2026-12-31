// 本地赛季迁移的纯函数（便于测试）：旧记录里残留的官方赛季 ID 等不在本地赛季表里的赛季，
// 需要在加载时自动归入"历史赛季 xxxxxxxx"，把对应记录搬过去（条数不变）。

import type { BattleRecord, Season } from './types'

export const HISTORICAL_SEASON_PREFIX = '历史赛季'

/** "历史赛季 " + 旧 seasonId 前 8 位（如 2026-spring-... → 历史赛季 2026-spr） */
export function historicalSeasonName(oldId: string): string {
  return `${HISTORICAL_SEASON_PREFIX} ${oldId.slice(0, 8)}`
}

/** battles 里出现、但本地赛季表里没有的 seasonId（去重，保持首次出现顺序） */
export function orphanSeasonIds(seasons: readonly Season[], battles: readonly BattleRecord[]): string[] {
  const known = new Set(seasons.map((s) => s.id))
  const seen = new Set<string>()
  const out: string[] = []
  for (const b of battles) {
    if (known.has(b.seasonId) || seen.has(b.seasonId)) continue
    seen.add(b.seasonId)
    out.push(b.seasonId)
  }
  return out
}
