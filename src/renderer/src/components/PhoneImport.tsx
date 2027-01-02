// 가져오기 휴대폰 화면 조각 (사용자 결정 2026-10-21, 시안 mockups/모바일 (10-21)/01 A "한 장씩 넘기며 확인"):
// - ReviewRail: 위 상태 줄 (스크린샷 한 장 = 한 칸, 글자로 상태)
// - PhoneReviewEditor: "나 VS 상대" 한 줄(나 쪽 역할·승패를 누르면 상대는 저절로 반대, 시각·상대는 눌러서 시트) + 칸마다 한 줄
//   "번호 · 스크린샷 조각 → 학생 · 피해량". 확인할 칸만 노랗게 펼쳐 "다른 학생 · 正确". 학생을 누르면 학생 시트(StudentPicker 휴대폰 모양)
// - PhoneImportStart: 처음 화면 (찍을 화면 그림, 3단계, 읽지 못하는 화면, 저장할 시즌, 엄지 자리의 큰 버튼)
// 데이터 처리(인식·저장)는 ImportPage가 하고, 여기서는 그리기와 초안 고치기만 한다.

import { useState, type ReactNode } from 'react'
import { ArrowRight, Camera, Check, Clock, ImagePlus, Save, Shield, Swords, TriangleAlert, X } from 'lucide-react'
import { STRIKER_COUNT } from '../../../shared/constants'
import { EXCLUDED } from '../../../shared/opponents'
import { iconRect } from '../../../engine/layout'
import { type Attention, type Draft, type DraftSlot, type SideName, needsDamage, needsStudent, setOutcome, setRole, updateSlot } from '../lib/draft'
import { fromLocalInput, shortDateTime, toLocalInput } from '../lib/format'
import { useApp } from '../lib/store'
import { Dialog, PanelCrop, StudentIcon } from './ui'
import { SIDES_CONFIRM_ID, BattleNoteField, damageInputId, slotButtonId } from './BattleEditor'
import type { OpponentHintView } from '../lib/opponentHintView'
import { OpponentHintNote } from './OpponentHintNote'
import { StudentPicker, type PickerRequest } from './StudentPicker'
import { OpponentPicker } from './OpponentPicker'
import { DutyStand } from './DutyPhone'

export type RailTone = 'saved' | 'cur' | 'ready' | 'warn' | 'busy' | 'bad'

/** 위 상태 줄: 한 장 = 한 칸 (지금 보는 장은 진하게). 많으면 옆으로 밀린다 */
export function ReviewRail({ items, selectedId, onSelect }: { items: Array<{ id: string; text: string; tone: RailTone }>; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <div className="prail" role="group" aria-label="已导入截图">
      {items.map((x, i) => {
        const cur = x.id === selectedId
        return (
          <button
            key={x.id}
            type="button"
            className={`prail-st ${cur ? 'cur' : x.tone}`}
            aria-current={cur || undefined}
            aria-label={`第 ${i + 1} 张截图：${x.text}`}
            onClick={() => onSelect(x.id)}
          >
            {x.tone === 'saved' && !cur && <Check size={12} strokeWidth={3} aria-hidden />}
            {x.text}
          </button>
        )
      })}
    </div>
  )
}

/** 확인할 곳의 이름 ("나 2번 칸", "역할·승패") */
export const attentionLabel = (a: Attention) => (a.kind === 'sides' ? '角色·胜负' : `${a.side === 'left' ? '我方' : '对手'}${a.index + 1}号位`)

const ROLE_TEXT = { attack: '进攻', defense: '防守' } as const
const OUTCOME_TEXT = { win: '胜利', lose: '失败' } as const

function noteOf(s: DraftSlot): { text: string; warn: boolean } | null {
  if (needsStudent(s)) {
    if (s.refConflict) return { text: '基准图像与图标判定不一致', warn: true }
    if (s.status === 'variant') return { text: '需要确认形态', warn: true }
    return { text: '需要确认学生', warn: true }
  }
  if (s.resolvedBy === 'ocr') return { text: '已按名字确认', warn: false }
  if (s.resolvedBy === 'user') return { text: '已手动确认', warn: false }
  return null
}

function PhoneSlot({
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
  const note = noteOf(slot)
  const striker = index < STRIKER_COUNT
  const who = side === 'left' ? '我方' : '对手'
  return (
    <li className={`pslot ${studentWarn || damageWarn ? 'att' : ''}`}>
      <div className="pslot-main">
        <span className={`pslot-ix num ${striker ? '' : 'sp'}`}>
          <span className="visually-hidden">{striker ? 'STRIKER' : 'SPECIAL'} </span>
          {index + 1}
        </span>
        {panelUrl ? <PanelCrop src={panelUrl} rect={iconRect(side, index)} size={32} alt={`截图第 ${index + 1} 号位`} /> : <span className="panel-crop placeholder pslot-crop" />}
        <ArrowRight size={14} aria-hidden className="pslot-to" />
        <button
          id={slotButtonId(side, index)}
          type="button"
          className="pslot-who"
          onClick={onPick}
          aria-label={`更换${who}${index + 1}号位学生（当前：${student?.name ?? '空位'}${studentWarn ? '，需要确认' : ''}）`}
        >
          <StudentIcon student={student} size={32} />
          <span className="pslot-nm">
            <b>{student?.name ?? '空位'}</b>
            {note && !note.warn && <span className="pslot-ok">{note.text}</span>}
          </span>
        </button>
        <label className="visually-hidden" htmlFor={damageInputId(side, index)}>
          {who}{index + 1}号位伤害
        </label>
        <input
          id={damageInputId(side, index)}
          className={`pslot-dmg num ${damageWarn ? 'warn' : ''}`}
          inputMode="numeric"
          value={slot.damage === null ? '' : slot.damage.toLocaleString('ko-KR')}
          placeholder="伤害"
          aria-invalid={damageWarn}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d]/g, '')
            onDamage(v ? Number(v) : null)
          }}
        />
      </div>
      {(studentWarn || damageWarn) && (
        <div className="pslot-fix">
          <span className="pslot-why">
            <TriangleAlert size={14} aria-hidden />
            {studentWarn ? note?.text : slot.damage === null ? '未能识别伤害' : '需要确认伤害'}
          </span>
          {studentWarn && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onPick}>
              选择其他学生
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={onAccept} disabled={studentWarn && !slot.studentKey}>
            <Check size={14} aria-hidden />
            正确
          </button>
        </div>
      )}
    </li>
  )
}

/** 확인 화면 편집기 (휴대폰) */
export function PhoneReviewEditor({
  draft,
  panelUrl,
  onChange,
  readOnly = false,
  playedAt,
  playedAtSource,
  onPlayedAt,
  opponent,
  note,
  onNote,
}: {
  draft: Draft
  panelUrl: string | null
  onChange: (d: Draft) => void
  readOnly?: boolean
  playedAt: string | null
  playedAtSource?: string | null
  onPlayedAt: (iso: string | null) => void
  opponent: {
    seasonId: string | null
    value: string | null
    onChange: (id: string | null) => void
    hint?: OpponentHintView
    /** 새 상대를 만드는 동안 true (가져오기가 저장을 잠근다) */
    onAddingChange?: (adding: boolean) => void
  }
  /** 阵容备注输入框的值（空字符串表示没有备注） */
  note: string
  onNote: (note: string) => void
}) {
  const { studentsByKey, roster, opponents } = useApp()
  const [picker, setPicker] = useState<{ side: SideName; index: number; req: PickerRequest } | null>(null)
  const [timeOpen, setTimeOpen] = useState(false)
  const [oppOpen, setOppOpen] = useState(false)
  /** 상대 제안의 "다른 사람이면 새 상대로": 시트의 상대 칸에 읽은 닉네임을 채운다 (채우면 바로 비운다) */
  const [prefill, setPrefill] = useState<{ name: string } | null>(null)
  const closeOpp = () => {
    setOppOpen(false)
    setPrefill(null)
  }
  const left = draft.left
  const right = draft.right

  const openPicker = (side: SideName, index: number) => {
    const slot = draft[side].slots[index]
    const isVariant = slot.status === 'variant' && slot.variants.length > 0
    const base = slot.studentKey ? studentsByKey.get(slot.studentKey)?.baseName : undefined
    const squad = index < STRIKER_COUNT ? 'striker' : 'special'
    const sameBase = base ? roster.students.filter((s) => s.baseName === base && s.squad === squad).map((s) => s.key) : []
    const suggestions = isVariant ? slot.variants : slot.candidates.length ? slot.candidates.map((c) => c.key).slice(0, 6) : sameBase
    const note = noteOf(slot)
    setPicker({
      side,
      index,
      req: {
        title: `${side === 'left' ? '我方' : '对手'} · ${index + 1}号位学生`,
        squad,
        current: slot.studentKey,
        suggestions,
        suggestionLabel: isVariant || !slot.candidates.length ? `${base ?? ''}形态` : '相似候选',
        ocrText: slot.ocrText,
        crop: panelUrl ? { src: panelUrl, rect: iconRect(side, index) } : undefined,
        warn: note?.warn ? note.text : null,
      },
    })
  }

  const oppName =
    opponent.value === EXCLUDED ? '排除分析' : opponent.value ? (opponents.opponents.find((o) => o.id === opponent.value)?.name ?? null) : null
  const hint = opponent.hint
  /** 제안 한 줄: 고를 상대(여럿이면 첫 상대 외 n), 없으면 읽은 닉네임으로 새 상대 */
  const suggested =
    hint?.kind !== 'hint' || hint.auto
      ? null
      : hint.picks.length
        ? `${hint.picks[0].name}${hint.picks.length > 1 ? ` 等 ${hint.picks.length} 人` : ''}`
        : hint.read
          ? `新对手「${hint.read.name}」`
          : null
  const oppLine: ReactNode =
    hint?.kind === 'reading' ? (
      <span className="caption">正在识别昵称…</span>
    ) : oppName ? (
      <>
        {hint?.kind === 'hint' && hint.auto && <span className="badge badge-win">自动</span>}
        <span className="pface-name">{oppName}</span>
      </>
    ) : suggested ? (
      <>
        <span className="badge badge-warning">建议</span>
        <span className="pface-name">{suggested}</span>
      </>
    ) : (
      <span className="pface-name">选择对手</span>
    )

  const side = (name: SideName) => {
    const d = draft[name]
    return (
      <section className="pslots-sec" aria-label={name === 'left' ? '我方（截图中的自己）' : '对手'}>
        <div className="psec-head pslots-head">
          <h2>{name === 'left' ? '我方' : '对手'}</h2>
          <span className="caption">
            {ROLE_TEXT[d.role]} · {OUTCOME_TEXT[d.outcome]}
          </span>
          {name === 'left' && <span className="caption pslots-dmg-h">伤害</span>}
        </div>
        <ol className="card pslots">
          {d.slots.map((slot, i) => (
            <PhoneSlot
              key={i}
              panelUrl={panelUrl}
              side={name}
              index={i}
              slot={slot}
              onPick={() => openPicker(name, i)}
              onAccept={() =>
                onChange(
                  updateSlot(draft, name, i, {
                    resolved: true,
                    resolvedBy: slot.resolved ? slot.resolvedBy : 'user',
                    damageResolved: true,
                    learn: slot.learn || !slot.resolved,
                  }),
                )
              }
              onDamage={(v) => onChange(updateSlot(draft, name, i, { damage: v, damageResolved: true }))}
            />
          ))}
        </ol>
      </section>
    )
  }

  return (
    <fieldset className="preview-editor" disabled={readOnly} aria-busy={readOnly || undefined}>
      <legend className="visually-hidden">确认战斗内容</legend>
      {/* 나 VS 상대: 나 쪽 역할·승패를 누르면 바뀌고 상대는 저절로 반대 */}
      <div className={`card pface ${draft.sidesResolved ? '' : 'att'}`}>
        <div className="pface-half">
          <span className="pface-who">我方</span>
          <span className="pface-badges">
            <button
              type="button"
              className={`badge pface-badge ${left.role === 'attack' ? 'badge-attack' : 'badge-defense'}`}
              aria-label={`我方角色：${ROLE_TEXT[left.role]}，点击切换为${left.role === 'attack' ? '防守' : '进攻'}`}
              onClick={() => onChange(setRole(draft, 'left', left.role === 'attack' ? 'defense' : 'attack'))}
            >
              {left.role === 'attack' ? <Swords size={14} aria-hidden /> : <Shield size={14} aria-hidden />}
              {ROLE_TEXT[left.role]}
            </button>
            <button
              type="button"
              className={`badge pface-badge ${left.outcome === 'win' ? 'badge-win' : 'badge-lose'}`}
              aria-label={`我方结果：${OUTCOME_TEXT[left.outcome]}，点击切换为${left.outcome === 'win' ? '失败' : '胜利'}`}
              onClick={() => onChange(setOutcome(draft, 'left', left.outcome === 'win' ? 'lose' : 'win'))}
            >
              {OUTCOME_TEXT[left.outcome]}
            </button>
          </span>
          <button type="button" className="pface-sub time" onClick={() => setTimeOpen(true)} aria-label={`战斗时间：${playedAt ? shortDateTime(playedAt) : '未设置'}，点击修改`}>
            <Clock size={14} aria-hidden className="muted" />
            <span className="num">{playedAt ? shortDateTime(playedAt) : '设置时间'}</span>
          </button>
        </div>
        <div className="pface-mid" aria-hidden>
          <span className="pface-vs">VS</span>
        </div>
        <div className="pface-half opp">
          <span className="pface-who">对手</span>
          <span className="pface-badges">
            <span className={`badge ${right.role === 'attack' ? 'badge-attack' : 'badge-defense'}`}>
              {right.role === 'attack' ? <Swords size={14} aria-hidden /> : <Shield size={14} aria-hidden />}
              {ROLE_TEXT[right.role]}
            </span>
            <span className={`badge ${right.outcome === 'win' ? 'badge-win' : 'badge-lose'}`}>{OUTCOME_TEXT[right.outcome]}</span>
          </span>
          <button type="button" className="pface-sub" onClick={() => setOppOpen(true)} aria-label={`对手：${oppName ?? '未指定'}，点击修改`}>
            {oppLine}
          </button>
        </div>
      </div>
      {!draft.sidesResolved && (
        <div className="notice warn pface-fix" role="status">
          <TriangleAlert size={14} aria-hidden />
          <span>未能准确识别攻防或胜负，请确认是否正确。</span>
          <button id={SIDES_CONFIRM_ID} type="button" className="btn btn-secondary btn-sm" onClick={() => onChange({ ...draft, sidesResolved: true })}>
            <Check size={14} aria-hidden />
            正确
          </button>
        </div>
      )}
      {side('left')}
      {side('right')}
      <BattleNoteField value={note} onChange={onNote} disabled={readOnly} />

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
      <Dialog
        open={timeOpen}
        title="战斗时间"
        onClose={() => setTimeOpen(false)}
        footer={
          <button type="button" className="btn btn-primary pfilter-go" onClick={() => setTimeOpen(false)}>
            确定
          </button>
        }
      >
        <div className="pfilter-form">
          <input
            className="input"
            type="datetime-local"
            aria-label="战斗时间"
            value={toLocalInput(playedAt)}
            onChange={(e) => onPlayedAt(fromLocalInput(e.target.value))}
          />
          <p className="caption">
            {!playedAt ? '留空则按导入时间排序。' : playedAtSource === 'file' ? '这是截图文件的修改时间，如有出入请修改。' : '这是手动修改的时间。'}
          </p>
        </div>
      </Dialog>
      <Dialog
        open={oppOpen}
        title="对手"
        onClose={closeOpp}
        footer={
          <button type="button" className="btn btn-primary pfilter-go" onClick={closeOpp}>
            确定
          </button>
        }
      >
        <div className="pfilter-form">
          <OpponentPicker
            seasonId={opponent.seasonId}
            value={opponent.value}
            onChange={opponent.onChange}
            disabled={readOnly}
            onAddingChange={opponent.onAddingChange}
            prefill={prefill}
            onPrefilled={() => setPrefill(null)}
          />
          {hint && hint.kind !== 'reading' && (
            <OpponentHintNote
              hint={hint}
              seasonId={opponent.seasonId}
              disabled={readOnly}
              onChange={opponent.onChange}
              onPrefill={(name) => setPrefill({ name })}
              onAddingChange={opponent.onAddingChange}
            />
          )}
          <p className="caption">对手名称和备注仅保存在本机。</p>
        </div>
      </Dialog>
    </fieldset>
  )
}

/** 처음 화면: 찍을 화면 그림 · 3단계 · 읽지 못하는 화면, 저장할 시즌, 엄지 자리의 큰 버튼 */
export function PhoneImportStart({
  targetName,
  notices,
  remaining,
  onResume,
  onPick,
}: {
  targetName: string
  notices: ReactNode
  /** 확인하다 나온 장 수 (있으면 "이어서 확인") */
  remaining: number
  onResume: () => void
  onPick: () => void
}) {
  return (
    <div className="pimp-start">
      <section className="card pimp-guide" aria-labelledby="pimp-guide-h">
        <div className="pimp-frame" aria-hidden>
          {/* 전투 리포트 모양 그림 (실제 스크린샷은 다른 사람 닉네임이 보여 쓰지 않는다) */}
          <span className="pimp-illust">
            <span className="pimp-illust-half win">
              <b>Win</b>
              <span className="pimp-bars">
                <i style={{ height: '62%' }} />
                <i style={{ height: '44%' }} />
                <i style={{ height: '56%' }} />
                <i style={{ height: '70%' }} />
                <i style={{ height: '6%' }} />
                <i style={{ height: '6%' }} />
              </span>
            </span>
            <span className="pimp-illust-vs">VS</span>
            <span className="pimp-illust-half lose">
              <b>Lose</b>
              <span className="pimp-bars">
                <i style={{ height: '22%' }} />
                <i style={{ height: '34%' }} />
                <i style={{ height: '18%' }} />
                <i style={{ height: '88%' }} />
                <i className="sp" style={{ height: '48%' }} />
                <i className="sp" style={{ height: '64%' }} />
              </span>
            </span>
          </span>
          <span className="pimp-tag">
            <Camera size={14} />去截取这个画面
          </span>
        </div>
        <h2 id="pimp-guide-h">请先截取战斗报告</h2>
        <ol className="pimp-steps">
          <li>
            <b>1</b>
            <span>
              在战术对抗赛记录中打开<strong>战斗报告详情</strong>
            </span>
          </li>
          <li>
            <b>2</b>
            <span>关闭 Discord 覆盖层后截图</span>
          </li>
          <li>
            <b>3</b>
            <span>
              在这里一次选择多张截图
              <span className="caption">单次最多 50 张 · 按选择顺序逐张确认</span>
            </span>
          </li>
        </ol>
        <div className="pimp-bad">
          <span className="pimp-bad-h">以下画面无法识别</span>
          <span className="pimp-bad-i">
            <X size={14} aria-hidden />
            被覆盖层或通知遮挡的报告画面
          </span>
          <span className="pimp-bad-i">
            <X size={14} aria-hidden />
            报告列表画面，或截取不完整的画面
          </span>
        </div>
      </section>
      <div className="pimp-target">
        <Save size={14} aria-hidden className="muted" />
        <span className="pimp-target-k">保存到赛季</span>
        <b>{targetName}</b>
        <span className="pimp-target-hint caption">在上方药丸按钮中切换</span>
      </div>
      {notices}
      {remaining > 0 && (
        <button type="button" className="btn btn-secondary pimp-resume" onClick={onResume}>
          继续确认 <span className="num">{remaining}</span> 张
          <ArrowRight size={16} aria-hidden />
        </button>
      )}
      {/* 빈 곳에 당번이 선다 (모자라면 빈 칸) */}
      <DutyStand />
      <button type="button" className="btn btn-primary pimp-pick" onClick={onPick}>
        <ImagePlus size={20} aria-hidden />
        从相册中选择截图
      </button>
      <p className="caption pimp-pc">在 PC 上也可以拖放或按 Ctrl+V 粘贴</p>
    </div>
  )
}
