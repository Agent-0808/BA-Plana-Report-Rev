// 전투 한 건의 양쪽 편성·역할·승패·딜량을 확인하고 고치는 편집기. 가져오기와 기록 수정에서 함께 쓴다.

import { useId, useState } from 'react'
import { ArrowRight, Check, Pencil, Shield, Swords, TriangleAlert } from 'lucide-react'
import type { Outcome, Role } from '../../../shared/types'
import { BATTLE_NOTE_MAX, STRIKER_COUNT } from '../../../shared/constants'
import { iconRect } from '../../../engine/layout'
import { type Attention, type Draft, type DraftSlot, type SideName, needsDamage, needsStudent, setOutcome, setRole, updateSlot } from '../lib/draft'
import { useApp } from '../lib/store'
import { PanelCrop, Segmented, StudentIcon } from './ui'
import { StudentPicker, type PickerRequest } from './StudentPicker'
import { OpponentPicker } from './OpponentPicker'
import { OpponentHintNote } from './OpponentHintNote'
import type { OpponentHintView } from '../lib/opponentHintView'

function studentNote(s: DraftSlot): { text: string; warn: boolean } | null {
  if (needsStudent(s)) {
    if (s.refConflict) return { text: '基准图像与图标判定不一致', warn: true }
    if (s.status === 'variant') return { text: '需要确认形态', warn: true }
    return { text: '需要确认学生', warn: true }
  }
  if (s.resolvedBy === 'ocr') return { text: '已按名字确认', warn: false }
  if (s.resolvedBy === 'user') return { text: '已手动确认', warn: false }
  return null
}

export const slotButtonId = (side: SideName, index: number) => `slot-${side}-${index}`
export const damageInputId = (side: SideName, index: number) => `dmg-${side}-${index}`
export const SIDES_CONFIRM_ID = 'sides-confirm'

/** 备注快捷词: 点一下追加到备注末尾（已有时不重复追加） */
export const NOTE_PRESETS = ['盲打', '对策', '运气好过', '参考解法'] as const

/** 快捷词追加: 空则直接写入，否则另起一行；把超出上限的部分截掉 */
export function appendNotePreset(current: string, word: string): string {
  if (current.includes(word)) return current
  const body = current.trimEnd()
  return (body ? `${body}\n${word}` : word).slice(0, BATTLE_NOTE_MAX)
}

/** 阵容组合备注输入框: 自由文本 + 快捷词 + 字数 (导入确认页的桌面·手机共用) */
export function BattleNoteField({
  value,
  onChange,
  disabled = false,
}: {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="field battle-note-field">
      <label htmlFor={id}>备注</label>
      <textarea
        id={id}
        className="input"
        rows={2}
        value={value}
        maxLength={BATTLE_NOTE_MAX}
        disabled={disabled}
        placeholder=""
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="battle-note-presets" role="group" aria-label="快捷备注">
        {NOTE_PRESETS.map((word) => (
          <button key={word} type="button" className="note-chip" disabled={disabled} onClick={() => onChange(appendNotePreset(value, word))}>
            {word}
          </button>
        ))}
        <span className="caption num battle-note-count" aria-label={`备注长度 ${value.length}/${BATTLE_NOTE_MAX}`}>
          {value.length}/{BATTLE_NOTE_MAX}
        </span>
      </div>
      <p className="caption">备注只保存在本机和备份里，不计入统计。</p>
    </div>
  )
}

/** 확인할 곳으로 초점 옮기기 */
export function focusAttention(a: Attention): void {
  const id = a.kind === 'sides' ? SIDES_CONFIRM_ID : a.kind === 'student' ? slotButtonId(a.side, a.index) : damageInputId(a.side, a.index)
  const el = document.getElementById(id)
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el?.focus({ preventScroll: true })
}

function SlotRow({
  panelUrl,
  side,
  index,
  slot,
  onPick,
  onAccept,
  onDamage,
}: {
  panelUrl: string | null
  side: SideName
  index: number
  slot: DraftSlot
  onPick: () => void
  onAccept: () => void
  onDamage: (v: number | null) => void
}) {
  const { studentsByKey } = useApp()
  const student = slot.studentKey ? studentsByKey.get(slot.studentKey) : undefined
  const studentWarn = needsStudent(slot)
  const damageWarn = needsDamage(slot)
  const note = studentNote(slot)
  const squad = index < STRIKER_COUNT ? 'STRIKER' : 'SPECIAL'
  return (
    <li className={`slot-row ${studentWarn || damageWarn ? 'attention' : ''}`}>
      <span className={`slot-index ${index < STRIKER_COUNT ? 'striker' : 'special'}`} title={squad}>
        <span className="visually-hidden">{squad} </span>
        {index + 1}
      </span>
      {panelUrl ? (
        <PanelCrop src={panelUrl} rect={iconRect(side, index)} size={40} alt={`截图第 ${index + 1} 号位`} />
      ) : (
        <span className="panel-crop placeholder" />
      )}
      <ArrowRight size={14} aria-hidden className="muted" />
      <button
        id={slotButtonId(side, index)}
        type="button"
        className="slot-student"
        onClick={onPick}
        aria-label={`更换第 ${index + 1} 号位学生（当前：${student?.name ?? '空位'}${studentWarn ? '，需要确认' : ''}）`}
      >
        <StudentIcon student={student} size={40} />
        <span className="slot-student-text">
          <span className="slot-name">{student?.name ?? '空位'}</span>
          {note && (
            <span className={`slot-status ${note.warn ? 'warn' : ''}`}>
              {note.warn && <TriangleAlert size={12} aria-hidden />}
              {note.text}
            </span>
          )}
        </span>
        <Pencil size={14} aria-hidden className="slot-edit-icon" />
      </button>
      {(studentWarn || damageWarn) && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onAccept} disabled={studentWarn && !slot.studentKey}>
          <Check size={14} aria-hidden />
          正确
        </button>
      )}
      <span className="slot-damage-field">
        <label className="visually-hidden" htmlFor={damageInputId(side, index)}>
          第 {index + 1} 号位伤害
        </label>
        <input
          id={damageInputId(side, index)}
          className={`input num slot-damage ${damageWarn ? 'warn' : ''}`}
          inputMode="numeric"
          value={slot.damage ?? ''}
          placeholder="伤害"
          aria-invalid={damageWarn}
          aria-describedby={damageWarn ? `dmg-note-${side}-${index}` : undefined}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d]/g, '')
            onDamage(v ? Number(v) : null)
          }}
        />
        {damageWarn && (
          <span id={`dmg-note-${side}-${index}`} className="slot-status warn damage-note">
            <TriangleAlert size={12} aria-hidden />
            {slot.damage === null ? '未能识别数字' : '请确认数字'}
          </span>
        )}
      </span>
    </li>
  )
}

export function BattleEditor({
  draft,
  panelUrl,
  onChange,
  readOnly = false,
  opponent,
}: {
  draft: Draft
  panelUrl: string | null
  onChange: (d: Draft) => void
  /** 저장 중에는 고친 내용이 저장본과 어긋나지 않도록 잠근다 */
  readOnly?: boolean
  /** 상대 고르기 (내가 공격한 전투일 때만 보인다). 상대 기록은 이 기기에만 */
  opponent?: {
    seasonId: string | null
    value: string | null
    onChange: (id: string | null) => void
    /** 가져오기의 상대 제안 (닉네임·프로필, src/renderer/src/lib/opponentHintView.ts) */
    hint?: OpponentHintView
    /** 상대 칸에서 새 상대를 만드는 동안 true (가져오기가 저장을 잠근다) */
    onAddingChange?: (adding: boolean) => void
  }
}) {
  const [picker, setPicker] = useState<{ side: SideName; index: number; req: PickerRequest } | null>(null)
  /** 상대 제안의 "다른 사람이면 새 상대로": 상대 칸에 읽은 닉네임을 채운다 */
  const [prefill, setPrefill] = useState<{ name: string } | null>(null)
  const { studentsByKey, roster } = useApp()

  const openPicker = (side: SideName, index: number) => {
    const slot = draft[side].slots[index]
    const isVariant = slot.status === 'variant' && slot.variants.length > 0
    const base = slot.studentKey ? studentsByKey.get(slot.studentKey)?.baseName : undefined
    const squad = index < STRIKER_COUNT ? 'striker' : 'special'
    // 저장된 기록을 고칠 때처럼 인식 후보가 없으면, 지금 학생의 이격들을 먼저 보여 준다
    const sameBase = base ? roster.students.filter((s) => s.baseName === base && s.squad === squad).map((s) => s.key) : []
    const suggestions = isVariant ? slot.variants : slot.candidates.length ? slot.candidates.map((c) => c.key).slice(0, 6) : sameBase
    setPicker({
      side,
      index,
      req: {
        title: `${side === 'left' ? '左侧' : '右侧'}第 ${index + 1} 号位学生`,
        squad,
        current: slot.studentKey,
        suggestions,
        suggestionLabel: isVariant || !slot.candidates.length ? `${base ?? ''}形态` : '相似候选',
        ocrText: slot.ocrText,
        crop: panelUrl ? { src: panelUrl, rect: iconRect(side, index) } : undefined,
      },
    })
  }

  const sideCard = (side: SideName) => {
    const d = draft[side]
    const sideLabel = side === 'left' ? '左侧' : '右侧'
    return (
      <section className="side-card" aria-label={side === 'left' ? '左侧（截图中的自己）' : '右侧（对手）'}>
        <header className="side-card-head">
          <h3>{side === 'left' ? '左侧 · 我方' : '右侧 · 对手'}</h3>
          <Segmented<Role>
            label={`${sideLabel}角色`}
            value={d.role}
            onChange={(r) => onChange(setRole(draft, side, r))}
            options={[
              { value: 'attack', label: '进攻', icon: <Swords size={14} aria-hidden /> },
              { value: 'defense', label: '防守', icon: <Shield size={14} aria-hidden /> },
            ]}
          />
          <Segmented<Outcome>
            label={`${sideLabel}结果`}
            value={d.outcome}
            onChange={(o) => onChange(setOutcome(draft, side, o))}
            options={[
              { value: 'win', label: '胜利' },
              { value: 'lose', label: '失败' },
            ]}
          />
        </header>
        {side === 'right' && opponent && (
          <div className="side-card-opponent">
            <OpponentPicker
              seasonId={opponent.seasonId}
              value={opponent.value}
              onChange={opponent.onChange}
              disabled={readOnly}
              onAddingChange={opponent.onAddingChange}
              prefill={prefill}
              onPrefilled={() => setPrefill(null)}
            />
            {opponent.hint && (
              <OpponentHintNote
                hint={opponent.hint}
                seasonId={opponent.seasonId}
                disabled={readOnly}
                onChange={opponent.onChange}
                onPrefill={(name) => setPrefill({ name })}
                onAddingChange={opponent.onAddingChange}
              />
            )}
          </div>
        )}
        <ol className="slot-list">
          {d.slots.map((slot, i) => (
            <SlotRow
              key={i}
              panelUrl={panelUrl}
              side={side}
              index={i}
              slot={slot}
              onPick={() => openPicker(side, i)}
              onAccept={() =>
                onChange(
                  updateSlot(draft, side, i, {
                    resolved: true,
                    resolvedBy: slot.resolved ? slot.resolvedBy : 'user',
                    damageResolved: true,
                    // 학생을 직접 확인한 칸만 기준 이미지로 남긴다
                    learn: slot.learn || !slot.resolved,
                  }),
                )
              }
              onDamage={(v) => onChange(updateSlot(draft, side, i, { damage: v, damageResolved: true }))}
            />
          ))}
        </ol>
      </section>
    )
  }

  return (
    <fieldset className="battle-editor-wrap" disabled={readOnly} aria-busy={readOnly || undefined}>
      <legend className="visually-hidden">确认战斗内容</legend>
      {!draft.sidesResolved && (
        <div className="notice warn sides-confirm" role="status">
          <TriangleAlert size={14} aria-hidden />
          <span>未能准确识别攻防图标或 Win/Lose 文字，请确认下方的角色和结果是否正确。</span>
          <button id={SIDES_CONFIRM_ID} type="button" className="btn btn-secondary btn-sm" onClick={() => onChange({ ...draft, sidesResolved: true })}>
            <Check size={14} aria-hidden />
            正确
          </button>
        </div>
      )}
      <div className="battle-editor">
        {sideCard('left')}
        {sideCard('right')}
      </div>
      <StudentPicker
        request={readOnly ? null : (picker?.req ?? null)}
        onClose={() => setPicker(null)}
        onPick={(key) => {
          if (!picker) return
          onChange(
            updateSlot(draft, picker.side, picker.index, {
              studentKey: key,
              resolved: true,
              resolvedBy: 'user',
              status: key ? draft[picker.side].slots[picker.index].status : 'empty',
              learn: !!key,
              refConflict: false,
            }),
          )
          setPicker(null)
        }}
      />
    </fieldset>
  )
}
