// 시즌 결산 (사용자가 고른 시안: mockups/시즌 결산·모모톡 (10-29)/결산 B 샬레 활동 보고서)과
// 여러 판을 한꺼번에 저장했을 때의 모모톡 문장 (모모톡 C 작은 모모톡 창). 모두 내 편(왼쪽) 기록만 본다: 상대 닉네임·편성은 담지 않는다.

import { battleTime, compositionKey } from './stats'
import type { BattleRecord } from './types'

export interface WinLoss {
  wins: number
  losses: number
}

export interface RecapStudent extends WinLoss {
  key: string
  games: number
}

export interface SeasonRecap extends WinLoss {
  games: number
  attack: WinLoss
  defense: WinLoss
  /** 내 편에 나온 학생 수 */
  students: number
  /** 가장 많이 한 날 (이 기기 날짜) */
  busiest: { date: string; games: number } | null
  /** 내 편 한 학생의 가장 큰 딜량 */
  topDamage: { key: string; damage: number; date: string } | null
  /** 가장 많이 함께한 학생 다섯 (판 수, 같으면 승) */
  top: RecapStudent[]
  /** 가장 많이 이긴 편성 (같으면 판이 적은 쪽) */
  bestTeam: ({ key: string } & WinLoss) | null
}

/** 이 기기 날짜 "2026-10-17" */
export function localDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const rate = (w: WinLoss) => (w.wins + w.losses ? w.wins / (w.wins + w.losses) : 0)
/** 승률 "61.3%" (판이 없으면 "–") */
export const winRate = (w: WinLoss, digits = 1): string => (w.wins + w.losses ? `${(rate(w) * 100).toFixed(digits)}%` : '–')

export function seasonRecap(battles: BattleRecord[]): SeasonRecap {
  const add = (w: WinLoss, win: boolean) => (win ? w.wins++ : w.losses++)
  const all: WinLoss = { wins: 0, losses: 0 }
  const attack: WinLoss = { wins: 0, losses: 0 }
  const defense: WinLoss = { wins: 0, losses: 0 }
  const students = new Map<string, RecapStudent>()
  const days = new Map<string, number>()
  const teams = new Map<string, { key: string } & WinLoss>()
  let topDamage: SeasonRecap['topDamage'] = null
  for (const b of battles) {
    const win = b.left.outcome === 'win'
    add(all, win)
    add(b.left.role === 'attack' ? attack : defense, win)
    const day = localDay(battleTime(b))
    days.set(day, (days.get(day) ?? 0) + 1)
    for (const k of new Set(b.left.slots.flatMap((s) => (s.studentKey ? [s.studentKey] : [])))) {
      const s = students.get(k) ?? { key: k, games: 0, wins: 0, losses: 0 }
      s.games++
      add(s, win)
      students.set(k, s)
    }
    for (const s of b.left.slots) if (s.studentKey && s.damage !== null && (!topDamage || s.damage > topDamage.damage)) topDamage = { key: s.studentKey, damage: s.damage, date: day }
    if (b.left.slots.some((s) => s.studentKey)) {
      const key = compositionKey(b.left)
      const t = teams.get(key) ?? { key, wins: 0, losses: 0 }
      add(t, win)
      teams.set(key, t)
    }
  }
  let busiest: SeasonRecap['busiest'] = null
  for (const [date, games] of [...days].sort((a, b) => a[0].localeCompare(b[0]))) if (!busiest || games > busiest.games) busiest = { date, games }
  const top = [...students.values()].sort((a, b) => b.games - a.games || b.wins - a.wins || a.key.localeCompare(b.key)).slice(0, 5)
  const best = [...teams.values()].filter((t) => t.wins > 0).sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.key.localeCompare(b.key))[0] ?? null
  return { games: battles.length, ...all, attack, defense, students: students.size, busiest, topDamage, top, bestTeam: best }
}

// ── 한국어 조사 ─────────────────────────────────────

/** 마지막 한글 글자에 받침이 있는가 ("아루(새해)"는 "해"). 한글이 없으면 null */
function lastBatchim(word: string): number | null {
  for (let i = word.length - 1; i >= 0; i--) {
    const c = word.charCodeAt(i)
    if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28
  }
  return null
}

/** 이/가, 은/는, 과/와, 을/를: 받침이 있으면 앞의 것 */
export function josa(word: string, withFinal: string, without: string): string {
  const b = lastBatchim(word)
  return `${word}${b ? withFinal : without}`
}

/** 숫자 뒤 "으로/로": 읽었을 때 끝소리 (1·7·8은 ㄹ받침이라 "로", 0으로 끝나면 십·백·천·만이라 "으로") */
export function numRo(n: number, text = n.toLocaleString('ko-KR')): string {
  const last = Math.abs(n) % 10
  return `${text}${[0, 3, 6].includes(last) ? '으로' : '로'}`
}

// ── 모모톡 ─────────────────────────────────────────

export interface MomoSummary {
  lines: string[]
  /** 진 판이 있는가 ("진 판 보기") */
  losses: number
}

/**
 * 여러 판을 저장했을 때 당번이 보내는 모모톡. 문장은 앱이 쓴 말(학생마다 같은 존댓말)이다.
 * name: 학생 키 → 이름. bondUp: 저장으로 인연 랭크가 오른 학생
 */
export function momoSummary(saved: BattleRecord[], name: (key: string) => string, bondUp: { key: string; from: number; to: number } | null = null): MomoSummary {
  const r = seasonRecap(saved)
  const lines = [`老师，刚刚导入的 ${saved.length} 场战斗已经整理好了。`]
  const roles = [
    ['进攻', r.attack],
    ['防守', r.defense],
  ] as const
  if (!r.losses) lines.push(`${saved.length} 场全部获胜！`)
  else if (!r.wins) lines.push(`${saved.length} 场全部落败，下一场一定能赢回来。`)
  else {
    const swept = roles.find(([, w]) => w.wins >= 2 && !w.losses)
    lines.push(`${r.wins} 胜 ${r.losses} 负。${swept ? `${swept[0]} ${swept[1].wins} 场全部获胜。` : ''}`)
  }
  if (r.topDamage) lines.push(`${name(r.topDamage.key)} 打出了最高伤害 ${r.topDamage.damage.toLocaleString('zh-CN')}。`)
  if (bondUp) lines.push(`${name(bondUp.key)} 的羁绊等级从 ${bondUp.from} 提升到了 ${bondUp.to}。`)
  if (r.losses && r.wins) {
    const lost = roles.filter(([, w]) => w.losses).map(([role, w]) => `${role} ${w.losses} 场`)
    lines.push(`失败的场次为：${lost.join('、')}，可以在记录中重新查看。`)
  }
  return { lines, losses: r.losses }
}
