// 시즌 탭: 시즌마다 기록과 통계를 나눈다. 시즌은 이 기기에만 있는 로컬 데이터다 (만들기·이름 바꾸기·지우기·기록 옮기기).
// 휴대폰은 시즌 줄 대신 위쪽 막대의 시즌 알약 → SeasonSheet (같은 동작)

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRightLeft, Check, ChevronRight, Pencil, Plus, Trash2, Trophy } from 'lucide-react'
import { useApp, type SeasonView } from '../lib/store'
import { ConfirmDialog, Dialog, Spinner } from './ui'
import { openRecap } from '../lib/recap'

/** 시즌 이름 입력 대화상자 상태 */
type NameDialogState = { mode: 'create' | 'rename'; initial: string } | null

/** 시즌 관리 대화상자들 (PC 시즌 줄과 휴대폰 시즌 시트가 같이 쓴다) */
function SeasonDialogs({
  active,
  nameDlg,
  onCloseName,
  moving,
  onCloseMove,
  confirmDelete,
  onCloseDelete,
}: {
  active: SeasonView | null
  nameDlg: NameDialogState
  onCloseName: () => void
  moving: boolean
  onCloseMove: () => void
  confirmDelete: boolean
  onCloseDelete: () => void
}) {
  const { seasons, createSeason, renameSeason, deleteSeason } = useApp()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (nameDlg) setName(nameDlg.initial)
  }, [nameDlg])
  const trimmed = name.trim()
  const valid = trimmed.length > 0 && trimmed.length <= 40
  const submitName = async () => {
    if (!valid || busy || !nameDlg) return
    setBusy(true)
    try {
      const ok = nameDlg.mode === 'create' ? (await createSeason(trimmed)) !== null : active ? await renameSeason(active.id, trimmed) : false
      if (ok) onCloseName()
    } finally {
      setBusy(false)
    }
  }
  const confirmRemove = async () => {
    if (!active || seasons.length <= 1) return
    setBusy(true)
    try {
      await deleteSeason(active.id)
      onCloseDelete()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Dialog
        open={nameDlg !== null}
        title={nameDlg?.mode === 'rename' ? '重命名赛季' : '新建赛季'}
        onClose={onCloseName}
        busy={busy}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={onCloseName} disabled={busy}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void submitName()} disabled={busy || !valid}>
              {busy ? <Spinner /> : nameDlg?.mode === 'rename' ? '重命名' : '创建'}
            </button>
          </>
        }
      >
        <div className="dialog-stack">
          <div className="field">
            <label htmlFor="season-name-input">赛季名称</label>
            <input
              id="season-name-input"
              className="input"
              value={name}
              maxLength={40}
              autoFocus
              disabled={busy}
              placeholder="例如：第 3 赛季"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void submitName()
                }
              }}
            />
            <p className="caption">最多可输入 40 个字符。</p>
          </div>
        </div>
      </Dialog>
      {active && <MoveDialog open={moving} from={active} onClose={onCloseMove} />}
      <ConfirmDialog
        open={confirmDelete && !!active && seasons.length > 1}
        title="删除赛季"
        danger
        confirmLabel="删除"
        message={
          active ? (
            <>
              <p>
                要连同《<strong>{active.name}</strong>》的 <strong className="num">{active.count}</strong> 条记录一起删除吗？此操作无法撤销。
              </p>
              {active.count > 0 && seasons.length > 1 && <p className="caption">如果想保留记录，请改用“迁移”把它们移到其他赛季。</p>}
            </>
          ) : null
        }
        onConfirm={() => void confirmRemove()}
        onClose={onCloseDelete}
      />
    </>
  )
}

/** 시즌 관리 버튼 한 벌 (PC 시즌 줄의 동작 단추, 휴대폰 시트가 같이 쓴다) */
function useSeasonActionState() {
  const [nameDlg, setNameDlg] = useState<NameDialogState>(null)
  const [moving, setMoving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  return { nameDlg, setNameDlg, moving, setMoving, confirmDelete, setConfirmDelete }
}

export function SeasonTabs() {
  const { seasons, activeSeasonId, setActiveSeasonId } = useApp()
  const s = useSeasonActionState()
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const active = seasons.find((x) => x.id === activeSeasonId) ?? null

  // 탭 목록 키보드 이동 (좌우 화살표)
  const onTabKey = (e: KeyboardEvent, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const next = (index + (e.key === 'ArrowRight' ? 1 : -1) + seasons.length) % seasons.length
    setActiveSeasonId(seasons[next].id)
    tabRefs.current[next]?.focus()
  }

  return (
    <div className="season-bar">
      {seasons.length ? (
        <div className="season-tabs" role="tablist" aria-label="赛季">
          {seasons.map((x, i) => (
            <div key={x.id} className="season-tab-wrap">
              <button
                ref={(el) => {
                  tabRefs.current[i] = el
                }}
                type="button"
                role="tab"
                aria-selected={x.id === activeSeasonId}
                tabIndex={x.id === activeSeasonId ? 0 : -1}
                className={`season-tab ${x.id === activeSeasonId ? 'active' : ''}`}
                onClick={() => setActiveSeasonId(x.id)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {x.name}
                <span className="num season-count">{x.count}</span>
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="season-empty caption" role="status">
          还没有赛季，请先新建一个赛季。
        </p>
      )}
      <div className="season-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => s.setNameDlg({ mode: 'create', initial: `赛季 ${seasons.length + 1}` })}
          title="新建赛季"
        >
          <Plus size={14} aria-hidden />
          <span className="label-long">新建赛季</span>
        </button>
        {active && (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={`${active.name} 重命名`}
              title="重命名赛季"
              onClick={() => s.setNameDlg({ mode: 'rename', initial: active.name })}
            >
              <Pencil size={15} aria-hidden />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={`${active.name} 的记录迁移到其他赛季`}
              title={seasons.length > 1 ? '将记录迁移到其他赛季' : '没有其他赛季可迁移'}
              onClick={() => s.setMoving(true)}
              disabled={seasons.length <= 1 || active.count === 0}
            >
              <ArrowRightLeft size={15} aria-hidden />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm danger-text"
              aria-label={`${active.name} 删除`}
              title={seasons.length > 1 ? '删除赛季' : '最后一个赛季不能删除，请先新建赛季。'}
              onClick={() => s.setConfirmDelete(true)}
              disabled={seasons.length <= 1}
            >
              <Trash2 size={16} aria-hidden />
            </button>
          </>
        )}
        {active && active.count > 0 && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openRecap(active.id)} title="本赛季回顾">
            <Trophy size={14} aria-hidden />
            回顾
          </button>
        )}
      </div>
      <SeasonDialogs
        active={active}
        nameDlg={s.nameDlg}
        onCloseName={() => s.setNameDlg(null)}
        moving={s.moving}
        onCloseMove={() => s.setMoving(false)}
        confirmDelete={s.confirmDelete}
        onCloseDelete={() => s.setConfirmDelete(false)}
      />
    </div>
  )
}

/** 시즌 바로 고르기 (휴대폰 공유 통계의 빈 화면): 고르면 앱의 지금 시즌이 바뀐다 */
export function OfficialSeasonPicker() {
  const { seasons, setActiveSeasonId } = useApp()
  if (!seasons.length) return null
  return (
    <ul className="card season-choices" aria-label="赛季">
      {seasons.map((s) => (
        <li key={s.id}>
          <button type="button" className="season-choice" onClick={() => setActiveSeasonId(s.id)}>
            <span className="season-choice-name">{s.name}</span>
            <span className="caption">
              我的记录 <span className="num">{s.count}</span> 场
            </span>
            <ChevronRight size={18} aria-hidden className="season-choice-check" />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** 휴대폰 위쪽 막대의 시즌 알약 글자 (로컬 시즌은 이름 그대로) */
export const seasonPillLabel = (s: SeasonView): string => s.name

/** 휴대폰: 시즌 알약을 누르면 나오는 시트. 로컬 시즌 목록을 고르고(고르면 닫힌다), 시즌 만들기·이름·옮기기·지우기 */
export function SeasonSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { seasons, activeSeasonId, setActiveSeasonId } = useApp()
  const s = useSeasonActionState()
  const active = seasons.find((x) => x.id === activeSeasonId) ?? null
  return (
    <>
      <Dialog open={open} title="赛季" onClose={onClose}>
        <div className="season-sheet">
          <p className="caption">保存记录、查看统计所使用的赛季。</p>
          {seasons.length > 0 && (
            <section className="season-sheet-group" aria-label="赛季">
              <ul className="season-choices">
                {seasons.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      className={`season-choice ${x.id === activeSeasonId ? 'active' : ''}`}
                      aria-pressed={x.id === activeSeasonId}
                      onClick={() => {
                        setActiveSeasonId(x.id)
                        onClose()
                      }}
                    >
                      <span className="season-choice-name">{x.name}</span>
                      <span className="caption">
                        <span className="num">{x.count}</span> 场
                      </span>
                      {x.id === activeSeasonId && <Check size={18} aria-hidden className="season-choice-check" />}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!seasons.length && (
            <p className="caption" role="status">
              还没有赛季，请先新建一个赛季。
            </p>
          )}
          <div className="season-sheet-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onClose()
                s.setNameDlg({ mode: 'create', initial: `赛季 ${seasons.length + 1}` })
              }}
            >
              <Plus size={16} aria-hidden />
              新建赛季
            </button>
            {active && active.count > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  onClose()
                  openRecap(active.id)
                }}
              >
                <Trophy size={16} aria-hidden />
                {active.name} 回顾
              </button>
            )}
            {active && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    onClose()
                    s.setNameDlg({ mode: 'rename', initial: active.name })
                  }}
                >
                  <Pencil size={16} aria-hidden />
                  {active.name} 重命名
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => { onClose(); s.setMoving(true) }} disabled={seasons.length <= 1 || active.count === 0}>
                  <ArrowRightLeft size={16} aria-hidden />
                  {active.name} 记录迁移到其他赛季
                </button>
                <button
                  type="button"
                  className="btn btn-ghost danger-text"
                  onClick={() => {
                    onClose()
                    s.setConfirmDelete(true)
                  }}
                  disabled={seasons.length <= 1}
                >
                  <Trash2 size={16} aria-hidden />
                  {active.name} 删除
                </button>
              </>
            )}
          </div>
        </div>
      </Dialog>
      <SeasonDialogs
        active={active}
        nameDlg={s.nameDlg}
        onCloseName={() => s.setNameDlg(null)}
        moving={s.moving}
        onCloseMove={() => s.setMoving(false)}
        confirmDelete={s.confirmDelete}
        onCloseDelete={() => s.setConfirmDelete(false)}
      />
    </>
  )
}

/** 한 시즌의 기록을 모두 다른 로컬 시즌 하나로 옮긴다 */
function MoveDialog({ open, from, onClose }: { open: boolean; from: SeasonView; onClose: () => void }) {
  const { seasons, refreshData, setActiveSeasonId, notify } = useApp()
  const targets = useMemo(() => seasons.filter((s) => s.id !== from.id), [seasons, from.id])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const target = picked && targets.some((s) => s.id === picked) ? picked : (targets[0]?.id ?? '')

  const close = () => {
    setPicked(null)
    onClose()
  }
  const move = async () => {
    const to = targets.find((s) => s.id === target)
    if (!to) return
    setBusy(true)
    try {
      const n = await window.api.moveSeasonBattles(from.id, to.id)
      await refreshData()
      setActiveSeasonId(to.id)
      notify(`已将 ${n} 条记录迁移到《${to.name}》。`, 'success')
      close()
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      title="将记录迁移到其他赛季"
      onClose={close}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void move()} disabled={busy || !target}>
            {busy ? <Spinner /> : <ArrowRightLeft size={16} aria-hidden />}
            迁移
          </button>
        </>
      }
    >
      <div className="dialog-stack">
        <p>
                          将《<strong>{from.name}</strong>》的全部 <strong className="num">{from.count}</strong> 条记录迁移到下面的赛季。
        </p>
        <div className="field">
          <label htmlFor="move-target">目标赛季</label>
          <select id="move-target" className="select" value={target} onChange={(e) => setPicked(e.target.value)} disabled={busy}>
            {targets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}（{s.count} 场）
              </option>
            ))}
          </select>
        </div>
        <p className="caption">如果只想迁移部分记录，可以在迁移后到“对战分析”的战斗记录中逐条修改所属赛季。</p>
      </div>
    </Dialog>
  )
}
