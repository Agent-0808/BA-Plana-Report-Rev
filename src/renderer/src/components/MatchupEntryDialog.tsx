// 参考解法 录入·编辑弹窗：选我方角色、两侧编成、备注与来源（都可为空）。
// 参考解法条目挂在"被查询的对方编成"下：保存后查询该编成时，作为参考解法显示（不计入胜率）。
import { useId, useMemo, useState } from 'react'
import { Trash2, Upload } from 'lucide-react'
import { draftAl1sExport, parseAl1sExport, type Al1sDraftRow } from '../../../shared/al1s'
import type { Role } from '../../../shared/types'
import { BATTLE_NOTE_MAX, SLOT_COUNT, STRIKER_COUNT } from '../../../shared/constants'
import { entryByMatchup, matchupEntryKey, MATCHUP_LIMITS, type MatchupEntry, type MatchupsFile } from '../../../shared/matchups'
import { filledCount, slotsFromKey, slotsKey } from '../../../shared/squads'
import { useApp } from '../lib/store'
import { usePhone } from '../lib/phone'
import { FormationSlot, SLOT_LABELS, sameSquad } from './FormationSlot'
import { Dialog, Segmented, Spinner } from './ui'

const EMPTY: Array<string | null> = [null, null, null, null, null, null]
/** 대화상자 안에서는 끌어 놓기를 쓰지 않는다 (학생을 고르거나 다른 칸의 학생을 골라 자리 바꾸기) */
const NO_DRAG = { state: null, onPointerDown: () => undefined, consumeClick: () => false }

/** 한쪽 편성 6칸 (4 + 2줄) */
function EntryFormation({
  slots,
  onChange,
  label,
  phone,
}: {
  slots: Array<string | null>
  onChange: (next: Array<string | null>) => void
  label: string
  phone: boolean
}) {
  const setSlot = (i: number, k: string | null) => onChange(slots.map((x, j) => (j === i ? k : x)))
  const swap = (i: number, j: number) => {
    if (i === j || !sameSquad(i, j) || (!slots[i] && !slots[j])) return
    onChange(slots.map((x, k) => (k === i ? slots[j] : k === j ? slots[i] : x)))
  }
  const slot = (i: number) => (
    <FormationSlot
      key={SLOT_LABELS[i]}
      index={i}
      squad={i < STRIKER_COUNT ? 'striker' : 'special'}
      value={slots[i]}
      onChange={(k) => setSlot(i, k)}
      placed={new Map(slots.flatMap((k, j) => (k !== null && j !== i ? [[k, j] as const] : [])))}
      onSwap={(j) => swap(i, j)}
      drag={NO_DRAG}
      compact={phone}
    />
  )
  return (
    <div className="entry-formation" role="group" aria-label={label}>
      <div className="pmx-row">
        <span className="pmx-rl striker" aria-hidden>
          STRIKER 1 · 2 · 3 · 4
        </span>
        <div className="pmx-grid">{[0, 1, 2, 3].map(slot)}</div>
      </div>
      <div className="pmx-row">
        <span className="pmx-rl special" aria-hidden>
          SPECIAL 1 · 2
        </span>
        <div className="pmx-grid two">{[4, 5].map(slot)}</div>
      </div>
    </div>
  )
}

export function MatchupEntryDialog({
  seasonId,
  entry,
  initial,
  matchups,
  onClose,
  onSaved,
  onDeleted,
}: {
  /** 새 항목을 저장할 시즌 (수정할 때는 entry.seasonId 를 쓴다) */
  seasonId: string | null
  /** 要修改的参考解法条目。新建时为 null */
  entry: MatchupEntry | null
  /** 새로 만들 때 초기값: 내 역할과, 현재 조회 중인 상대(被查询) 편성 */
  initial: { role: Role; target: Array<string | null> }
  /** 现有参考解法：用于判断粘贴导入的草稿是否已存在 */
  matchups: MatchupsFile
  onClose: () => void
  /** more=true 表示还有下一条草稿待审查，调用方应保持弹窗打开 */
  onSaved: (file: MatchupsFile, more: boolean) => void
  onDeleted: (file: MatchupsFile) => void
}) {
  const phone = usePhone()
  const { studentsByKey } = useApp()
  const noteId = useId()
  const sourceId = useId()
  const importId = useId()
  const [role, setRole] = useState<Role>(entry?.role ?? initial.role)
  const [target, setTarget] = useState<Array<string | null>>(() => (entry ? slotsFromKey(entry.theirsKey) : [...initial.target]))
  const [answer, setAnswer] = useState<Array<string | null>>(() => (entry ? slotsFromKey(entry.mineKey) : EMPTY))
  const [note, setNote] = useState(entry?.note ?? '')
  const [source, setSource] = useState(entry?.source ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // al1s 粘贴导入：解析出的草稿逐条填入本表单，用户可修改后再保存
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Al1sDraftRow[]>([])
  const [draftIdx, setDraftIdx] = useState(0)

  const saveSeason = entry?.seasonId ?? seasonId
  const words = role === 'attack' ? { target: '防守编成', answer: '进攻编成' } : { target: '进攻编成', answer: '防守编成' }
  const ready = filledCount(target) > 0 && filledCount(answer) > 0
  const partial = filledCount(target) < SLOT_COUNT || filledCount(answer) < SLOT_COUNT
  const usable = useMemo(() => drafts.filter((r) => !r.error), [drafts])
  const skippedCount = drafts.length - usable.length
  const current = usable[draftIdx]
  const hasMore = !entry && usable.length > 0 && draftIdx < usable.length - 1
  const existingByKey = useMemo(() => entryByMatchup(matchups), [matchups])
  const existing =
    ready && saveSeason
      ? existingByKey.get(matchupEntryKey({ seasonId: saveSeason, role, mineKey: slotsKey(answer), theirsKey: slotsKey(target) }))
      : undefined

  const applyDraft = (row: Al1sDraftRow) => {
    setRole(row.role)
    setTarget([...row.targetSlots])
    setAnswer([...row.answerSlots])
    setNote(row.note ?? '')
    setSource(row.source ?? '')
    setError(null)
  }

  const loadDrafts = (raw: string) => {
    setImportText(raw)
    if (!raw.trim()) {
      setDrafts([])
      setDraftIdx(0)
      setImportError(null)
      return
    }
    try {
      const rows = draftAl1sExport(parseAl1sExport(raw), [...studentsByKey.values()])
      setDrafts(rows)
      setDraftIdx(0)
      setImportError(rows.some((r) => !r.error) ? null : '没有可载入的结果。')
      const first = rows.find((r) => !r.error)
      if (first) applyDraft(first)
      setImportOpen(false)
    } catch (e) {
      setDrafts([])
      setDraftIdx(0)
      setImportError(e instanceof Error ? e.message : String(e))
    }
  }

  const goto = (idx: number) => {
    const row = usable[idx]
    if (!row) return
    setDraftIdx(idx)
    applyDraft(row)
    setError(null)
  }

  const save = async () => {
    if (busy || !ready || !saveSeason) return
    setBusy(true)
    setError(null)
    try {
      const ref = { seasonId: saveSeason, role, mineKey: slotsKey(answer), theirsKey: slotsKey(target) }
      const file = entry
        ? await window.api.saveMatchup({ ...ref, id: entry.id, note, source })
        : // 새로 만들 때 빈 备注·来源는 보내지 않는다: 같은 조합에 이미 备注·来源이 있으면 덮어쓰지 않는다
          await window.api.saveMatchup({ ...ref, learned: true, ...(note.trim() ? { note } : {}), ...(source.trim() ? { source } : {}) })
      if (hasMore) {
        // 逐条审查：保存当前条后自动填入下一条草稿，弹窗保持打开
        onSaved(file, true)
        setDraftIdx(draftIdx + 1)
        applyDraft(usable[draftIdx + 1])
        setBusy(false)
      } else {
        onSaved(file, false)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!entry || busy) return
    setBusy(true)
    setError(null)
    try {
      onDeleted(await window.api.deleteMatchup(entry.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      wide
      title={entry ? '编辑参考解法' : '录入参考解法'}
      onClose={onClose}
      busy={busy}
      headerAction={
        !entry ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setImportOpen((v) => !v)}>
            <Upload size={14} aria-hidden />
            从 al1s 导入
          </button>
        ) : undefined
      }
      footer={
        <>
          {entry?.learned &&
            (confirmDelete ? (
              <button type="button" className="btn btn-ghost danger-text entry-dialog-del" disabled={busy} onClick={() => void remove()}>
                {busy && <Spinner />}
                确认删除
              </button>
            ) : (
              <button type="button" className="btn btn-ghost danger-text entry-dialog-del" disabled={busy} onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} aria-hidden />
                删除
              </button>
            ))}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          {!(confirmDelete && entry?.learned) && (
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || !ready || !saveSeason}>
              {busy && <Spinner />}
              {hasMore ? '保存并继续下一条' : '保存'}
            </button>
          )}
        </>
      }
    >
      <fieldset className="squad-form matchup-entry-form" disabled={busy}>
        {!entry && importOpen && (
          <div className="field entry-import-box">
            <label htmlFor={importId}>al1s 导出内容（JSON）</label>
            <textarea
              id={importId}
              className="input import-textarea"
              rows={3}
              value={importText}
              spellCheck={false}
              placeholder='{"kind":"al1s-matchups", ...}'
              onChange={(e) => loadDrafts(e.target.value)}
            />
            {importError && (
              <p className="field-error" role="alert">
                {importError}
              </p>
            )}
            <p className="caption">
              粘贴后自动解析并逐条填入下方表单，找不到的学生对应位置留空，请手动补选；也可以不粘贴，直接手动填写。
            </p>
          </div>
        )}
        {!entry && usable.length > 0 && (
          <div className="entry-draft-bar">
            <span className="caption">
              al1s 导入 · 第 <span className="num">{draftIdx + 1}</span> / <span className="num">{usable.length}</span> 条（原第 {current?.index} 条）
              {skippedCount > 0 && ` · 已跳过 ${skippedCount} 条（重复或结构异常）`}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy || draftIdx === 0} onClick={() => goto(draftIdx - 1)}>
              上一条
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !hasMore} onClick={() => goto(draftIdx + 1)}>
              下一条
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportOpen(true)}>
              重新粘贴
            </button>
          </div>
        )}
        {!entry && current?.missing.length ? (
          <div className="notice warn" role="status">
            <strong>以下名字在名册里找不到，对应位置已留空，请手动选择：</strong>
            <ul className="entry-missing">
              {current.missing.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {existing && <p className="caption">这套阵容组合已有参考解法，保存会更新它的备注与来源。</p>}
        <div className="field">
          <span className="field-label">我方解法角色</span>
          <Segmented
            label="我方解法角色"
            value={role}
            options={[
              { value: 'attack', label: '进攻' },
              { value: 'defense', label: '防守' },
            ]}
            onChange={setRole}
          />
          <p className="caption">
            {role === 'attack'
              ? '用我方的进攻编成，去打对方的防守编成。'
              : '用我方的防守编成，去拦对方的进攻编成。'}
          </p>
        </div>
        <div className="entry-sides">
          <div className="field">
            <span className="field-label">对方的{words.target}（被查询）</span>
            <EntryFormation slots={target} onChange={setTarget} label={`对方的${words.target}`} phone={phone} />
          </div>
          <div className="field">
            <span className="field-label">我方的{words.answer}（解法）</span>
            <EntryFormation slots={answer} onChange={setAnswer} label={`我方的${words.answer}`} phone={phone} />
          </div>
        </div>
        <p className="caption">
          {!ready
            ? '两侧编成各放入至少 1 名学生后才能保存。'
            : partial
              ? '没有填满 6 格也能保存，但填满后更容易在查询结果中匹配显示。'
              : `保存后，查询对方的这套${words.target}时，这里记录的参考解法会显示在结果里（仅供参考，不计入胜率）。`}
        </p>
        <div className="field">
          <label htmlFor={noteId}>备注（可空）</label>
          <textarea
            id={noteId}
            className="input"
            rows={3}
            value={note}
            maxLength={BATTLE_NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
          />
          <span className="caption num">
            {note.length}/{BATTLE_NOTE_MAX}
          </span>
        </div>
        <div className="field">
          <label htmlFor={sourceId}>来源（可空）</label>
          <input
            id={sourceId}
            className="input"
            value={source}
            maxLength={MATCHUP_LIMITS.source}
            placeholder="链接或出处"
            onChange={(e) => setSource(e.target.value)}
          />
        </div>
        <p className="caption">备注和来源只保存在本机和备份里，不会发送到服务器。</p>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </fieldset>
    </Dialog>
  )
}
