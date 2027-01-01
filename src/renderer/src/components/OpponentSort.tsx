// 상대 정리: 상대를 정하지 않은 내 전투 기록(공격·방어)을, 저장된 리포트 이미지의 상대 머리 부분(닉네임·대표 학생·배너)을
// 크게 보여 주며 상대에 연결한다.
// 1) 닉네임을 기기 안에서 OCR해 내가 붙인 상대 이름과 맞춰 본다(src/shared/nicknameMatch.ts). 이름과 프로필 그림이 모두 맞는 전투만
//    미리 골라 한 번에 연결하게 하고(되돌리기 가능), 이름만 맞거나 프로필이 다른 전투는 보여 주되 고르지 않는다.
// 2) 남은 기록은 프로필 그림이 비슷한 것끼리 묶어 하나씩(또는 묶음째) 연결한다. 묶음마다 비슷한 이름·닉네임 변경 의심(덱 비교)·
//    새 상대 이름을 제안하지만, 누구인지는 사용자가 정한다. 읽은 글자와 그림 비교 결과는 저장하지 않고 화면을 닫으면 버린다.
// 익명 상대는 프로필이 같아 보여 다른 사람이 한 묶음에 섞일 수 있다: 묶음의 일부만 연결하거나 빼면 남은 기록을 다 정할
// 때까지 그 묶음에 머문다. 모르는 익명은 "분석 제외"(EXCLUDED)로 뺀다.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Info, Link2, Undo2, UserPlus, UserX } from 'lucide-react'
import { useApp } from '../lib/store'
import { clearHeaderFeatures, headerFeatures } from '../lib/headerFeatures'
import { dataUrl } from '../../../preload/api'
import { HEADER_VIEW, PANEL_REF_W, groupSimilar, looksSameProfile, type HeaderFeatures } from '../../../shared/headerMatch'
import { teamOf } from '../../../shared/defense'
import { EXCLUDED, isAnonymousName, nameKey, resolveLinks, type LinkChange, type Opponent } from '../../../shared/opponents'
import { classifySort, matchNickname, type SortHint } from '../../../shared/nicknameMatch'
import { clearNicknameReads, readNickname } from '../lib/nicknameOcr'
import { battleTime, compositionKey } from '../../../shared/stats'
import type { BattleRecord } from '../../../shared/types'
import { shortDateTime } from '../lib/format'
import { Dialog, OutcomeBadge, RoleBadge, Spinner, TeamStrip } from './ui'
import { OpponentPicker } from './OpponentPicker'

/**
 * 저장된 패널 이미지에서 상대 머리 부분만 잘라 보여 준다. width는 최대 너비이고, 칸이 좁으면 비율을 지킨 채 줄어든다
 * (자르는 위치를 모두 비율로 잡는다)
 */
export function HeaderCrop({ image, width, alt }: { image: string; width: number; alt: string }) {
  return (
    <span className="header-crop" style={{ width, aspectRatio: `${HEADER_VIEW.w} / ${HEADER_VIEW.h}` }}>
      <img
        src={dataUrl(image)}
        alt={alt}
        draggable={false}
        style={{
          width: `${(PANEL_REF_W / HEADER_VIEW.w) * 100}%`,
          left: `${(-HEADER_VIEW.x / HEADER_VIEW.w) * 100}%`,
          top: `${(-HEADER_VIEW.y / HEADER_VIEW.h) * 100}%`,
        }}
      />
    </span>
  )
}

/**
 * 한 번에 비교할 최대 기록 수 (최신부터). 묶기는 기록끼리 모두 비교해 기록 수의 제곱만큼 걸리고 화면 스레드에서 돈다.
 * 한 시즌에 보통 수백 건이라 넉넉하고, 이보다 많으면 정리한 뒤 다시 열면 남은 기록을 이어서 묶는다
 */
export const SORT_LIMIT = 500

const recordLabel = (b: BattleRecord) => `${shortDateTime(battleTime(b))} ${b.left.role === 'attack' ? '进攻' : '防守'} ${b.left.outcome === 'win' ? '胜利' : '失败'}`

/** 방금 한 일 (되돌리기): 묶음 하나를 연결·뺌, 또는 자동 분류 한 번 */
type Last = { kind: 'group'; ids: string[]; index: number; excluded: boolean } | { kind: 'auto'; changes: LinkChange[] }

/** 자동 분류 목록에 넣는 경우 (나머지는 묶음 화면의 제안으로) */
const AUTO_KINDS = new Set(['confirmed', 'nameOnly', 'conflict'])
const REASON: Record<string, { label: string; tone: string }> = {
  confirmed: { label: '名字与档案一致', tone: 'badge-win' },
  nameOnly: { label: '仅名字一致 · 无可对比档案', tone: 'badge-neutral' },
  conflict: { label: '名字相同，但档案不一致', tone: 'badge-warning' },
}

export function OpponentSortDialog({ open, battles, seasonId, onClose }: { open: boolean; battles: BattleRecord[]; seasonId: string; onClose: () => void }) {
  const { opponents, setOpponents, battles: allBattles } = useApp()
  const withImage = useMemo(() => battles.filter((b) => b.image), [battles])
  /** 연 순간의 원본 있는 기록 (최신 먼저). 연결해 목록에서 빠져도 묶음 순서가 흔들리지 않게 이것으로 묶는다 */
  const [snapshot, setSnapshot] = useState<BattleRecord[]>([])
  const [features, setFeatures] = useState<Map<string, HeaderFeatures | null> | null>(null)
  const [progress, setProgress] = useState(0)
  /** 닉네임을 읽고 상대 이름·프로필과 맞춰 본 결과 (전투 → 제안). 화면을 닫으면 버린다 */
  const [hints, setHints] = useState<Map<string, SortHint> | null>(null)
  const [readProgress, setReadProgress] = useState(0)
  /** 자동 분류 목록에서 연결할 전투 (이름·프로필이 모두 맞는 것만 처음부터 골라 둔다) */
  const [autoOn, setAutoOn] = useState<Set<string>>(new Set())
  /** 자동 분류를 보는 중인지, 묶음을 정리하는 중인지. 묶음은 자동 분류를 끝낸 순간 남은 기록으로 묶는다 */
  const [phase, setPhase] = useState<'auto' | 'groups'>('auto')
  const [groupIds, setGroupIds] = useState<string[] | null>(null)
  const [index, setIndex] = useState(0)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [target, setTarget] = useState<string | null>(null)
  /** 크게 보여 줄 기록 (정하지 않으면 묶음의 첫 기록) */
  const [viewId, setViewId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** 새 상대를 만드는 중: 연결·이동을 잠근다 */
  const [adding, setAdding] = useState(false)
  /** 제안의 "다른 사람이면 새 상대로": "이 묶음의 상대" 칸에 읽은 닉네임을 채운다 */
  const [prefill, setPrefill] = useState<{ name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [linked, setLinked] = useState(0)
  /** 이번에 익명이라 뺀 기록 수 */
  const [skipped, setSkipped] = useState(0)
  /** 화면 읽기 프로그램에 알릴 마지막 결과 (늘 있는 status 영역으로 읽힌다) */
  const [status, setStatus] = useState('')
  /** 방금 한 일 (되돌리기). 이 화면은 다른 화면을 막는 대화상자라, 다음에 무엇이든 연결하면 바뀐다 */
  const [last, setLast] = useState<Last | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  /** 사용자가 묶음을 옮겼을 때만 제목으로 포커스를 옮긴다 (처음 열 때는 대화상자 기본 포커스) */
  const moved = useRef(false)
  const locked = busy || adding

  // 열 때마다: 이미지를 비교해 묶음을 만들고, 닉네임을 읽어 상대 이름·프로필과 맞춰 본다 (모두 이 화면을 여는 동안만 쓴다)
  useEffect(() => {
    if (!open) return
    let alive = true
    const list = [...withImage].sort((a, b) => battleTime(b).localeCompare(battleTime(a))).slice(0, SORT_LIMIT)
    setSnapshot(list)
    setFeatures(null)
    setHints(null)
    setProgress(0)
    setReadProgress(0)
    setPhase('auto')
    setGroupIds(null)
    setIndex(0)
    setLinked(0)
    setSkipped(0)
    setLast(null)
    setStatus('')
    void (async () => {
      const map = new Map<string, HeaderFeatures | null>()
      for (const [i, b] of list.entries()) {
        map.set(b.id, await headerFeatures(b.image!))
        if (!alive) return
        setProgress(i + 1)
      }
      if (!alive) return
      setFeatures(map)
      // 이 시즌 상대마다 연결된 전투 이미지의 프로필 특징 (상대마다 최근 6장)
      const seasonOpponents = opponents.opponents.filter((o) => o.seasonId === seasonId && !isAnonymousName(o.name))
      const { byBattle } = resolveLinks(opponents, allBattles)
      const profiles = new Map<string, HeaderFeatures[]>()
      for (const b of [...allBattles].sort((x, y) => battleTime(y).localeCompare(battleTime(x)))) {
        const o = byBattle.get(b.id)
        if (!o || o.seasonId !== seasonId || !b.image || isAnonymousName(o.name)) continue
        const have = profiles.get(o.id) ?? []
        if (have.length >= 6) continue
        const f = await headerFeatures(b.image)
        if (!alive) return
        if (f) profiles.set(o.id, [...have, f])
      }
      const withImages = new Set([...profiles].filter(([, v]) => v.length).map(([k]) => k))
      // 닉네임 OCR (차례로, 기기 안에서만)
      const out = new Map<string, SortHint>()
      for (const [i, b] of list.entries()) {
        const reads = await readNickname(b.image!)
        if (!alive) return
        setReadProgress(i + 1)
        const match = matchNickname(reads ?? [], seasonOpponents)
        const f = map.get(b.id)
        const like = f ? seasonOpponents.filter((o) => (profiles.get(o.id) ?? []).some((g) => looksSameProfile(f, g))) : []
        out.set(b.id, classifySort(match, like, withImages))
      }
      if (!alive) return
      setHints(out)
      setAutoOn(new Set([...out].filter(([, h]) => h.kind === 'confirmed').map(([id]) => id)))
      if (![...out.values()].some((h) => AUTO_KINDS.has(h.kind))) {
        setGroupIds(list.map((b) => b.id))
        setPhase('groups')
      }
    })()
    return () => {
      alive = false
      // 비교에 쓴 특징과 읽은 글자는 이 화면을 닫으면 버린다
      clearHeaderFeatures()
      clearNicknameReads()
    }
    // 연 순간의 목록으로 묶는다 (연결하면 목록에서 빠지지만 묶음 순서는 그대로 둔다)
  }, [open])

  const byId = useMemo(() => new Map(battles.map((b) => [b.id, b])), [battles])
  // 큰 묶음부터 (같은 크기면 최신 기록이 있는 묶음부터)
  const groups = useMemo(() => (features && groupIds ? groupSimilar(groupIds, features).sort((a, b) => b.length - a.length) : []), [features, groupIds])
  const group = (groups[index] ?? []).filter((id) => byId.has(id))
  const noImage = battles.filter((b) => !b.image)
  /** 연 뒤에 연결하지 않고 넘긴(뺐거나 건너뛴) 원본 있는 기록 */
  const left = snapshot.filter((b) => byId.has(b.id)).length
  const ready = !!features && !!hints
  const done = ready && phase === 'groups' && index >= groups.length
  const shownId = viewId && group.includes(viewId) ? viewId : group[0]
  const shown = shownId ? byId.get(shownId) : undefined
  const picked = group.filter((id) => !excluded.has(id))
  /** 자동 분류 목록: 상대별로, 아직 연결하지 않은 전투만 */
  const autoGroups = useMemo(() => {
    const out = new Map<string, { opponent: Opponent; items: Array<{ battle: BattleRecord; hint: SortHint }> }>()
    if (!hints) return []
    for (const b of snapshot) {
      const h = hints.get(b.id)
      if (!h || !AUTO_KINDS.has(h.kind) || !byId.has(b.id) || !('opponent' in h)) continue
      const g = out.get(h.opponent.id) ?? { opponent: h.opponent, items: [] }
      g.items.push({ battle: b, hint: h })
      out.set(h.opponent.id, g)
    }
    return [...out.values()].sort((a, b) => b.items.length - a.items.length)
  }, [hints, snapshot, byId])
  const autoPicked = autoGroups.flatMap((g) => g.items.filter((x) => autoOn.has(x.battle.id)).map((x) => ({ battle: x.battle, opponent: g.opponent })))

  /** 고른 상대·뺀 기록·크게 볼 기록을 비운다 (묶음을 옮기거나, 묶음의 일부를 정해 남은 기록을 이어서 정할 때) */
  const resetPicks = () => {
    setTarget(null)
    setPrefill(null)
    setExcluded(new Set())
    setViewId(null)
    setError(null)
  }
  // 묶음을 옮기면 비우고, 옮긴 것이 사용자면 제목으로 포커스를 옮긴다
  useEffect(() => {
    resetPicks()
    if (moved.current) {
      moved.current = false
      requestAnimationFrame(() => headingRef.current?.focus())
    }
  }, [index, phase])

  const go = (next: number) => {
    moved.current = true
    setIndex(next)
  }
  /** 자동 분류를 끝내고 남은 기록으로 묶음을 만든다 */
  const toGroups = (excludeIds: Set<string> = new Set()) => {
    moved.current = true
    setGroupIds(snapshot.filter((b) => byId.has(b.id) && !excludeIds.has(b.id)).map((b) => b.id))
    setIndex(0)
    setPhase('groups')
  }

  const applyAuto = async () => {
    if (!autoPicked.length) return
    const changes: LinkChange[] = autoPicked.map((x) => ({ battleId: x.battle.id, target: x.opponent.id, expect: null }))
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.applyLinks(changes)
      setOpponents(res.file)
      setLinked((n) => n + res.applied.length)
      // 실제로 바꾼 전투만 되돌리기 대상으로 (건너뛴 전투의 원래 연결은 건드리지 않는다)
      const done = new Set(res.applied)
      setLast(done.size ? { kind: 'auto', changes: changes.filter((c) => done.has(c.battleId)) } : null)
      setStatus(`已通过昵称关联 ${res.applied.length} 条记录。${res.skipped ? `其余 ${res.skipped} 条在此期间发生变化，已保持不变。` : ''}`)
      toGroups(new Set(changes.map((c) => c.battleId)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const linkGroup = async () => {
    if (!target || !picked.length) return
    const ids = picked
    const out = target === EXCLUDED
    setBusy(true)
    setError(null)
    try {
      setOpponents(await window.api.linkBattles(ids, target))
      const name = opponents.opponents.find((o) => o.id === target)?.name ?? '所选对手'
      if (out) setSkipped((n) => n + ids.length)
      else setLinked((n) => n + ids.length)
      setLast({ kind: 'group', ids, index, excluded: out })
      const rest = group.length - ids.length
      setStatus(
        `${ids.length} 条记录${out ? '已标记为匿名并从对手分析中排除' : `已关联到「${name}」`}。${rest ? `本分组中剩余 ${rest} 条也请继续指定。` : ''}`,
      )
      // 묶음에 정하지 않은 기록이 남았으면 (다른 사람이 섞였을 수 있다) 그 묶음에 머문다
      if (rest) {
        resetPicks()
        requestAnimationFrame(() => headingRef.current?.focus())
      } else go(index + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    if (!last) return
    setBusy(true)
    setError(null)
    try {
      if (last.kind === 'auto') {
        // 그사이 바뀐 전투는 건드리지 않는다 (이 화면 안에서는 다음 연결을 하면 되돌리기가 사라지므로 보통 모두 되돌아간다)
        const res = await window.api.applyLinks(last.changes.map((c) => ({ battleId: c.battleId, target: c.expect, expect: c.target })))
        setOpponents(res.file)
        setLinked((n) => n - res.applied.length)
        setStatus(`已撤销通过昵称关联的 ${res.applied.length} 条记录。${res.skipped ? `其余 ${res.skipped} 条在此期间发生变化或被删除，已保持不变。` : ''}`)
        setAutoOn(new Set(res.applied))
        moved.current = true
        setPhase('auto')
      } else {
        setOpponents(await window.api.linkBattles(last.ids, null))
        if (last.excluded) setSkipped((n) => n - last.ids.length)
        else setLinked((n) => n - last.ids.length)
        setStatus(`已撤销刚刚${last.excluded ? '排除' : '关联'}的 ${last.ids.length} 条记录。`)
        if (last.index === index) resetPicks()
        else go(last.index)
      }
      setLast(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** 이 시즌에 이 이름의 상대가 이미 있다 (같은 시즌에 같은 이름은 둘 수 없다) */
  const nameTaken = (name: string) => opponents.opponents.some((o) => o.seasonId === seasonId && nameKey(o.name) === nameKey(name))

  /** 읽은 닉네임으로 새 상대를 만들어 이 묶음의 상대로 고른다 */
  const addFromRead = async (name: string) => {
    setAdding(true)
    setError(null)
    try {
      const res = await window.api.saveOpponent({ seasonId, name })
      setOpponents(res.file)
      setTarget(res.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAdding(false)
    }
  }

  const undoButton = last && (
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void undo()} disabled={locked}>
      <Undo2 size={14} aria-hidden />
      {last.kind === 'auto' ? `撤销通过昵称关联的 ${last.changes.length} 条` : `撤销刚刚${last.excluded ? '排除的记录' : '关联的记录'}`}
    </button>
  )
  const nav = (
    <div className="sort-nav">
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(Math.max(0, Math.min(index, groups.length) - 1))} disabled={index === 0 || locked}>
        <ChevronLeft size={14} aria-hidden />
        上一组
      </button>
      {undoButton}
      {!done && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(index + 1)} disabled={locked}>
          跳过
          <ChevronRight size={14} aria-hidden />
        </button>
      )}
    </div>
  )
  const hint = shownId ? hints?.get(shownId) : undefined

  return (
    <Dialog open={open} title="对照图片整理对手" wide busy={busy} onClose={onClose}>
      <div className="sort-dialog">
        <p className="caption">
          显示已保存报告中对手的档案区域，并在本机用文字识别昵称，与你设置的对手名称进行比对。档案图像（代表学生、铭牌）
          相近的记录会归为一组。识别出的文字和图像比对结果在关闭此页面后即丢弃，不会保存或发送；只有你创建的对手名称与关联会保留在
          本机（及备份）中。若要撤销，请在关闭此页面或下次关联前操作。
        </p>
        <p className="caption">
          匿名对手因档案看起来相同，不同的人可能会被混在同一组。请勾选认识的人并关联到该对手；不认识的匿名对手请选择“排除分析”
          （仅在对手分析中排除，编成与胜负仍计入统计）。应用不会猜测匿名对手是谁。
        </p>
        {withImage.length > SORT_LIMIT && (
          <p className="caption">
            在有原图的 {withImage.length} 条记录中，仅比对最近 {SORT_LIMIT} 条。整理后重新打开，会继续显示剩余记录。
          </p>
        )}
        <p className="visually-hidden" role="status" aria-atomic="true">
          {status}
        </p>
        {!features ? (
          <Spinner label={`正在比对图片 ${progress}/${snapshot.length || withImage.length}`} />
        ) : !hints ? (
          <Spinner label={`正在识别昵称 ${readProgress}/${snapshot.length}`} />
        ) : phase === 'auto' ? (
          <section className="auto-sort" aria-labelledby="auto-sort-head">
            <h3 id="auto-sort-head" ref={headingRef} tabIndex={-1} className="sort-heading">
              通过昵称找到的对手
            </h3>
            <p className="caption">
              这些战斗的昵称与你设置的对手名称相同。这里只列出了名字和档案都匹配的记录；仅名字匹配或档案不同的战斗，请自行确认并
              勾选。
            </p>
            {autoGroups.map((g) => (
              <div key={g.opponent.id} className="auto-group">
                <h4 className="auto-group-head">
                  {g.opponent.name} <span className="num caption">{g.items.length} 条</span>
                </h4>
                <ul className="sort-list" aria-label={`按「${g.opponent.name}」找到的战斗`}>
                  {g.items.map(({ battle: b, hint: h }) => {
                    const on = autoOn.has(b.id)
                    const reason = REASON[h.kind]
                    return (
                      <li key={b.id} className={on ? '' : 'off'}>
                        <label className="check-label">
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={locked}
                            onChange={() =>
                              setAutoOn((cur) => {
                                const next = new Set(cur)
                                if (next.has(b.id)) next.delete(b.id)
                                else next.add(b.id)
                                return next
                              })
                            }
                          />
                          <span className="visually-hidden">
                            将{recordLabel(b)}的记录关联到{g.opponent.name}
                          </span>
                        </label>
                        <HeaderCrop image={b.image!} width={220} alt="" />
                        <span className="sort-meta">
                          <span className="num caption">{shortDateTime(battleTime(b))}</span>
                          <span className="sort-badges">
                            <RoleBadge role={b.left.role} />
                            <OutcomeBadge outcome={b.left.outcome} />
                            <span className={`badge ${reason.tone}`}>{reason.label}</span>
                          </span>
                        </span>
                        <TeamStrip {...teamOf(compositionKey(b.right))} size={22} />
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
            <div className="sort-assign">
              <button type="button" className="btn btn-ghost" onClick={() => toGroups()} disabled={locked}>
                不关联，改用分组整理
              </button>
              {undoButton}
              <button type="button" className="btn btn-primary" onClick={() => void applyAuto()} disabled={locked || !autoPicked.length}>
                {busy ? <Spinner /> : <Link2 size={16} aria-hidden />}
                关联 {autoPicked.length} 条
              </button>
            </div>
            {error && (
              <p className="notice warn" role="alert">
                {error}
              </p>
            )}
          </section>
        ) : done ? (
          <div className="sort-done">
            <h3 ref={headingRef} tabIndex={-1} className="sort-heading">
              已查看全部分组
            </h3>
            <p>
              这次已关联 <strong className="num">{linked}</strong> 条。
              {skipped > 0 && ` 另有 ${skipped} 条匿名记录已排除。`}
              {left > 0 && ` 还有 ${left} 条被排除或跳过的记录未关联，重新打开后会继续显示剩余记录。`}
              {noImage.length > 0 && ` 有 ${noImage.length} 条记录没有原图，请到“对战分析”的战斗记录中手动选择对手。`}
            </p>
            {nav}
            <button type="button" className="btn btn-primary" onClick={onClose} disabled={busy}>
              关闭
            </button>
            {error && (
              <p className="notice warn" role="alert">
                {error}
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="sort-head">
              <h3 ref={headingRef} tabIndex={-1} className="sort-heading">
                分组 <span className="num">{index + 1}</span>/<span className="num">{groups.length}</span>
              </h3>
              <span className="caption">
                本分组 <span className="num">{group.length}</span> 条
                {linked > 0 && (
                  <>
                    {' '}
                    · 已关联 <span className="num">{linked}</span> 条
                  </>
                )}
                {skipped > 0 && (
                  <>
                    {' '}
                    · 已排除 <span className="num">{skipped}</span> 条
                  </>
                )}
              </span>
            </div>
            {nav}
            <div className="sort-body">
              {shown ? (
                <HeaderCrop image={shown.image!} width={520} alt={`${recordLabel(shown)} 记录的对手档案`} />
              ) : (
                <p className="caption">本分组已全部关联。请点击“跳过”前往下一组。</p>
              )}
              <ul className="sort-list" aria-label="本分组的战斗记录">
                {group.map((id) => {
                  const b = byId.get(id)!
                  const on = !excluded.has(id)
                  const label = recordLabel(b)
                  return (
                    <li key={id} className={on ? '' : 'off'}>
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={locked}
                          onChange={() =>
                            setExcluded((cur) => {
                              const next = new Set(cur)
                              if (next.has(id)) next.delete(id)
                              else next.add(id)
                              return next
                            })
                          }
                        />
                        <span className="visually-hidden">在关联中包含{label}的记录</span>
                      </label>
                      <button
                        type="button"
                        className="crop-button"
                        aria-pressed={id === shownId}
                        aria-label={`在上方放大查看${label}记录的档案`}
                        onClick={() => setViewId(id)}
                      >
                        <HeaderCrop image={b.image!} width={220} alt="" />
                      </button>
                      <span className="sort-meta">
                        <span className="num caption">{shortDateTime(battleTime(b))}</span>
                        <span className="sort-badges">
                          <RoleBadge role={b.left.role} />
                          <OutcomeBadge outcome={b.left.outcome} />
                        </span>
                      </span>
                      <TeamStrip {...teamOf(compositionKey(b.right))} size={22} />
                    </li>
                  )
                })}
              </ul>
            </div>
            {shown && hint && (
              <SortHintBox
                hint={hint}
                battle={shown}
                disabled={locked}
                nameTaken={nameTaken}
                onPick={setTarget}
                onAdd={(name) => void addFromRead(name)}
                onPrefill={(name) => setPrefill({ name })}
              />
            )}
            <div className="sort-assign">
              <OpponentPicker
                seasonId={seasonId}
                value={target}
                onChange={setTarget}
                disabled={busy}
                label="本分组的对手"
                onAddingChange={setAdding}
                prefill={prefill}
                onPrefilled={() => setPrefill(null)}
              />
              <button type="button" className="btn btn-primary" onClick={() => void linkGroup()} disabled={!target || locked || !picked.length}>
                {busy ? <Spinner /> : target === EXCLUDED ? <UserX size={16} aria-hidden /> : <Link2 size={16} aria-hidden />}
                {target === EXCLUDED ? `排除 ${picked.length} 条` : `关联 ${picked.length} 条`}
              </button>
            </div>
            {error && (
              <p className="notice warn" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}

/**
 * 묶음 화면의 제안: 닉네임·프로필로 찾은 상대 후보를 눌러 "이 묶음의 상대"로 고른다 (고르기만 하고 연결은 사용자가 한다).
 * 후보를 제안할 때도 읽은 닉네임으로 새 상대를 고를 수 있다. 같은 이름의 상대가 있으면 "이 묶음의 상대" 칸에 이름을 채워
 * 구분할 말을 덧붙이게 한다 (같은 시즌에 같은 이름은 둘 수 없다)
 */
function SortHintBox({
  hint,
  battle,
  disabled,
  nameTaken,
  onPick,
  onAdd,
  onPrefill,
}: {
  hint: SortHint
  battle: BattleRecord
  disabled: boolean
  nameTaken: (name: string) => boolean
  onPick: (id: string) => void
  onAdd: (name: string) => void
  onPrefill: (name: string) => void
}) {
  const pick = (o: Opponent) => (
    <button key={o.id} type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={() => onPick(o.id)}>
      选择「{o.name}」
    </button>
  )
  /** 읽은 닉네임으로 새 상대 (같은 이름이 있거나 오독일 수 있는 비슷한 이름이면 칸에 채우기만) */
  const fromRead = (name: string | null, confirm = false) =>
    !name ? null : nameTaken(name) || confirm ? (
      <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => onPrefill(name)}>
        <UserPlus size={14} aria-hidden />
        {nameTaken(name) ? '如果是其他人，作为新对手' : '确认名称并作为新对手'}
      </button>
    ) : (
      <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={() => onAdd(name)}>
        <UserPlus size={14} aria-hidden />
        选择新对手「{name}」
      </button>
    )
  switch (hint.kind) {
    case 'confirmed':
    case 'nameOnly':
    case 'conflict':
      return (
        <div className="notice sort-hint" role="note">
          <Info size={14} aria-hidden />
          <div>
            <p>
              昵称与 <strong>{hint.opponent.name}</strong> 相同。
              {hint.kind === 'conflict' && ' 不过档案（代表学生、铭牌）与该对手的其他记录不一致，可能是同名的其他人。'}
              {hint.kind === 'nameOnly' && ' 该对手没有可对比的档案记录，因此只比对了名字。'}
            </p>
            <div className="sort-hint-actions">
              {pick(hint.opponent)}
              {fromRead(hint.read)}
            </div>
          </div>
        </div>
      )
    case 'ambiguous':
      return (
        <div className="notice sort-hint" role="note">
          <Info size={14} aria-hidden />
          <div>
            <p>有多个同名对手，请查看图片后选择。</p>
            <div className="sort-hint-actions">
              {hint.opponents.map(pick)}
              {fromRead(hint.read)}
            </div>
          </div>
        </div>
      )
    case 'near':
      return (
        <div className="notice sort-hint" role="note">
          <Info size={14} aria-hidden />
          <div>
            <p>昵称与该对手相似（可能识别有误）。</p>
            <div className="sort-hint-actions">
              {hint.opponents.map(pick)}
              {fromRead(hint.read, true)}
            </div>
          </div>
        </div>
      )
    case 'renamed':
      return (
        <div className="notice warn sort-hint" role="note">
          <Info size={14} aria-hidden />
          <div>
            <p>
              没有昵称匹配的对手，但存在档案（代表学生、铭牌）相似的对手。对方可能改过昵称；使用相同图像的其他玩家也很多，请结合
              编成判断。
            </p>
            {hint.opponents.map((o) => (
              <DeckCompare key={o.id} battle={battle} opponent={o} action={pick(o)} />
            ))}
            {hint.read && <div className="sort-hint-actions">{fromRead(hint.read)}</div>}
          </div>
        </div>
      )
    case 'new':
      return (
        <div className="notice sort-hint" role="note">
          <Info size={14} aria-hidden />
          <div>
            <p>
              没有与识别昵称 <strong>{hint.name}</strong> 相同的对手。
            </p>
            <div className="sort-hint-actions">{fromRead(hint.name)}</div>
          </div>
        </div>
      )
    case 'anonymous':
      return (
        <div className="notice sort-hint" role="note">
          <Info size={14} aria-hidden />
          <div>
            <p>这是匿名对手。如果知道是谁，请选择该对手；如果不认识，请选择“排除分析”。</p>
            <div className="sort-hint-actions">
              <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={() => onPick(EXCLUDED)}>
                <UserX size={14} aria-hidden />
                作为匿名排除
              </button>
            </div>
          </div>
        </div>
      )
    case 'none':
      return null
  }
}

/** 닉네임 변경 의심: 이 전투의 상대 덱과, 의심 상대가 같은 쪽(방덱/공덱)으로 써 온 최근 덱 (서로 다른 3종, 시각과 함께) */
function DeckCompare({ battle, opponent, action }: { battle: BattleRecord; opponent: Opponent; action: ReactNode }) {
  const { battles, opponents } = useApp()
  const role = battle.left.role
  const side = role === 'attack' ? '防守编成' : '进攻编成'
  const theirs = useMemo(() => {
    const { byBattle } = resolveLinks(opponents, battles)
    const seen = new Set<string>()
    const out: Array<{ key: string; time: string }> = []
    for (const b of [...battles].sort((x, y) => battleTime(y).localeCompare(battleTime(x)))) {
      if (byBattle.get(b.id)?.id !== opponent.id || b.left.role !== role) continue
      const key = compositionKey(b.right)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ key, time: battleTime(b) })
      if (out.length >= 3) break
    }
    return out
  }, [battles, opponents, opponent, role])
  const mine = compositionKey(battle.right)
  return (
    <div className="deck-compare">
      <div className="deck-compare-head">
        <strong>{opponent.name}</strong>
        {action}
      </div>
      <div className="deck-compare-row">
        <span className="obs-label">本场 {side}</span>
        <TeamStrip {...teamOf(mine)} size={22} />
      </div>
      {theirs.length ? (
        theirs.map((d) => (
          <div key={d.key} className="deck-compare-row">
            <span className="obs-label">{d.key === mine ? `相同的${side}` : `使用过的${side}`}</span>
            <TeamStrip {...teamOf(d.key)} size={22} />
            <span className="num caption">{shortDateTime(d.time)}</span>
          </div>
        ))
      ) : (
        <p className="caption">该对手还没有使用{side}的记录。</p>
      )}
    </div>
  )
}
