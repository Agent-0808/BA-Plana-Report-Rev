// 인식 결과 → 사용자가 고칠 수 있는 초안 → 저장할 기록.
// 학생·딜량·역할/승패를 각각 따로 "확인됨"으로 관리한다. 하나라도 불확실하면 저장할 수 없다.

import type { Recognition, ScoredCandidate, SlotStatus } from '../../../engine/recognize'
import type { BattleSide, Outcome, Role, RosterStudent } from '../../../shared/types'
import { bestNameScore } from '../../../shared/fuzzy'

export interface DraftSlot {
  studentKey: string | null
  damage: number | null
  status: SlotStatus
  /** 학생이 확정됨 (자동·사용자·OCR) */
  resolved: boolean
  resolvedBy: 'auto' | 'user' | 'ocr' | null
  /** 딜량이 확정됨 (숫자를 확실히 읽었거나 사용자가 확인·입력) */
  damageResolved: boolean
  candidates: ScoredCandidate[]
  variants: string[]
  /** 기준 이미지 때문에 아이콘 판정과 다른 학생이 뽑혀 확인을 요청한 칸 */
  refConflict: boolean
  ocrText: string | null
  /** 저장할 때 이 칸의 초상화를 학생 기준 이미지로 추가할지 (사용자가 직접 확인한 칸만) */
  learn: boolean
}

export interface DraftSide {
  role: Role
  outcome: Outcome
  slots: DraftSlot[]
}

export interface Draft {
  left: DraftSide
  right: DraftSide
  /** 칼/방패·Win/Lose 판별이 확실하거나 사용자가 확인함 */
  sidesResolved: boolean
}

export type SideName = 'left' | 'right'

export function draftFromRecognition(r: Recognition): Draft {
  const side = (s: NonNullable<Recognition['left']>): DraftSide => ({
    role: s.role,
    outcome: s.outcome,
    slots: s.slots.map((x) => {
      const resolved = x.status === 'ok' || x.status === 'empty'
      return {
        studentKey: x.pick,
        damage: x.damage,
        status: x.status,
        resolved,
        resolvedBy: resolved ? 'auto' : null,
        damageResolved: x.status === 'empty' || x.damageStatus === 'ok',
        candidates: x.candidates,
        variants: x.variants,
        refConflict: x.refConflict,
        ocrText: null,
        learn: false,
      }
    }),
  })
  return {
    left: side(r.left!),
    right: side(r.right!),
    sidesResolved: r.sidesConfidence >= 0.6 && r.warnings.length === 0,
  }
}

export const needsStudent = (s: DraftSlot) => !s.resolved
export const needsDamage = (s: DraftSlot) => !s.damageResolved
export const needsAttention = (s: DraftSlot) => needsStudent(s) || needsDamage(s)

/** 확인이 필요한 항목 수 (칸마다 학생·딜량 각각, 역할·승패는 1개) */
export function attentionCount(d: Draft): number {
  const slots = [...d.left.slots, ...d.right.slots]
  return slots.filter(needsStudent).length + slots.filter(needsDamage).length + (d.sidesResolved ? 0 : 1)
}

export function toBattleSide(d: DraftSide): BattleSide {
  return { role: d.role, outcome: d.outcome, slots: d.slots.map((s) => ({ studentKey: s.studentKey, damage: s.damage })) }
}

/**
 * 用 OCR 读到的姓名候选匹配学生：取所有候选里的最高分，明显高于第二名时直接确定。
 * 候选：形态确认时只看同一学生的形态，分数不够时看该槽位类型（STRIKER/SPECIAL）的全部学生。
 * ocrText 保存得分最高的候选文本（都未匹配时保存第一个候选），供确认界面显示。
 */
export function resolveByOcr(slot: DraftSlot, texts: string[], students: Map<string, RosterStudent>, squadPool: string[]): DraftSlot {
  const pool = slot.status === 'variant' ? slot.variants : squadPool
  const ocrText = texts[0] ?? null
  const scored = pool
    .map((key) => {
      const s = students.get(key)
      if (!s) return { key, score: 0, text: ocrText }
      // 管理员预设别名只用于搜索、不参与识别（避免错误预设影响所有人的识别结果）
      const names = [s.name, s.baseName, ...(s.searchNames ?? []), ...(s.aliasesOwn === false ? [] : s.aliases)]
      let best = 0
      let bestText = ocrText
      for (const t of texts) {
        const score = bestNameScore(t, names)
        if (score > best || (bestText === null && score > 0)) {
          best = score
          bestText = t
        }
      }
      return { key, score: best, text: bestText ?? ocrText }
    })
    .sort((a, b) => b.score - a.score)
  const [best, second] = scored
  // 기준 이미지 충돌 칸은 OCR만으로 정하지 않는다 (사용자에게 보여 준다)
  if (!slot.refConflict && best && best.score >= 0.8 && (!second || best.score - second.score >= 0.15)) {
    return { ...slot, ocrText: best.text ?? ocrText, studentKey: best.key, resolved: true, resolvedBy: 'ocr' }
  }
  return { ...slot, ocrText }
}

/**
 * 한쪽 역할/승패를 바꾸면 다른 쪽은 반대로 맞춘다.
 * 역할만 고치고 승패는 안 봤을 수 있으므로 확인 여부(sidesResolved)는 바꾸지 않는다 — "맞아요"로만 확인한다.
 */
export function setRole(d: Draft, side: SideName, role: Role): Draft {
  const other: SideName = side === 'left' ? 'right' : 'left'
  return { ...d, [side]: { ...d[side], role }, [other]: { ...d[other], role: role === 'attack' ? 'defense' : 'attack' } }
}

export function setOutcome(d: Draft, side: SideName, outcome: Outcome): Draft {
  const other: SideName = side === 'left' ? 'right' : 'left'
  return { ...d, [side]: { ...d[side], outcome }, [other]: { ...d[other], outcome: outcome === 'win' ? 'lose' : 'win' } }
}

export function updateSlot(d: Draft, side: SideName, index: number, patch: Partial<DraftSlot>): Draft {
  const slots = d[side].slots.map((s, i) => (i === index ? { ...s, ...patch } : s))
  return { ...d, [side]: { ...d[side], slots } }
}

export type Attention = { kind: 'sides' } | { kind: 'student' | 'damage'; side: SideName; index: number }

/** 처음 확인할 곳 (없으면 null) — "확인할 칸으로" 이동용. 역할·승패 확인이 맨 위에 있으므로 먼저 본다 */
export function firstAttention(d: Draft): Attention | null {
  if (!d.sidesResolved) return { kind: 'sides' }
  for (const side of ['left', 'right'] as const) {
    const index = d[side].slots.findIndex(needsAttention)
    if (index >= 0) return { kind: needsStudent(d[side].slots[index]) ? 'student' : 'damage', side, index }
  }
  return null
}
