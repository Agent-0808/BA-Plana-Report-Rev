// 매치업 찾기 (대전 분석): 편성을 넣으면 그 편성과 맞붙은 반대편 편성들의 성적 (사용자 결정 2026-10-20, 시안 B "편성 막대가 위에").
// - 방향: 방덱 → 뚫은 공덱(그 방덱을 공격한 덱의 공격 승률) / 공덱 → 막은 방덱(그 공덱을 막은 덱의 방어 승률)
// - 넣는 법: 큰 칸 6개에 이름·별칭으로(FormationSlot), 내 부대(저장해 둔 편성) 칩, 기록에 나온 덱에서 고르기.
//   칸끼리 끌어 놓거나(마우스, 손가락은 길게 눌러서) 다른 칸의 학생 이름을 고르거나 Alt+←→로 자리를 바꾼다
// - 결과: 내 편·상대 편 기록을 모두 써서(shared/defense.ts findMatchups) 같은 덱 / 배치만 다름 / 비슷한 덱(참고)으로 나눈다.
//   2027-01-02: 参考解法(matchups.json)도 같은 구역에 얹는다 (findMatchupRows): 전적이 있는 덱은 승률 밑에 备注·参考 표시,
//   전적이 없는 参考 덱은 "无战绩" 합성 행으로 구역 맨 앞에. 参考 항목은 승률에 들어가지 않는다.
// 숫자는 "찾은 덱" 입장의 승률이다 (대전 분석의 다른 탭처럼 내 입장이 아니다).
// 휴대폰(시안 05 B): 편성 카드 = 방향 · 부대 칩 한 줄(기록에서 고르기 포함) · STRIKER 4칸 줄 · SPECIAL 2칸 줄 · 지우기/부대 저장.
// 결과는 "같은 방덱 n판 · 그때 뚫은 비율" 한 줄 뒤에 큰 숫자 카드, 빈 구간은 이름과 "없음" 한 줄, 비슷한 덱(참고)은 접어 둔다.

import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, BookOpen, Check, ChevronDown, ChevronRight, ChevronUp, Crosshair, List, ListPlus, Pencil, Plus, Save, Trash2 } from 'lucide-react'
import type { BattleRecord, Role } from '../../../shared/types'
import { battleTime, compositionKey } from '../../../shared/stats'
import { type MatchTier, type MatchupDir, missingStudents, seenDecks, teamOf } from '../../../shared/defense'
import { entryRoleForDir, findMatchupRows, type MatchupDeckRow, type MatchupEntry } from '../../../shared/matchups'
import { SQUAD_LIMITS, type SquadPreset, filledCount, slotsFromKey, slotsKey } from '../../../shared/squads'
import { SLOT_COUNT, STRIKER_COUNT } from '../../../shared/constants'
import { useApp } from '../lib/store'
import { useOwned } from '../lib/owned'
import { usePageState } from '../lib/pageState'
import { PHONE_PAGE, TABLE_PAGE, usePagination } from '../lib/pagination'
import { pct, shortDateTime } from '../lib/format'
import { FormationSlot, SLOT_LABELS, sameSquad, useFormationDrag } from '../components/FormationSlot'
import { useMediaQuery } from '../lib/layout'
import { usePhone } from '../lib/phone'
import { ConfirmDialog, Dialog, InfoTip, OutcomeBadge, Pager, RoleBadge, Segmented, Spinner, StudentChip, StudentIcon, TeamStrip, ToolbarPortal, WinRateCell } from '../components/ui'
import { MatchupEntryDialog } from '../components/MatchupEntryDialog'
import { MatchupEntriesDialog } from '../components/MatchupEntriesDialog'
import { MatchupEntryText } from '../components/MatchupNote'

const EMPTY: Array<string | null> = [null, null, null, null, null, null]
/** 비교를 시작하는 학생 수: 빈칸은 "아무 학생"이 아니라 비교에서 빠지므로, 4명부터 비슷한 덱을 찾을 수 있다 */
const MIN_FILLED = 4

/** 휴대폰 큰 승률은 정수 % (시안) */
const pct0 = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`)
const sameSlots = (a: ReadonlyArray<string | null>, b: ReadonlyArray<string | null>) => a.length === b.length && a.every((x, i) => x === b[i])

/** 방향마다 쓰는 말 */
const WORDS: Record<MatchupDir, { target: string; result: string; rate: string; mine: string; theirs: string }> = {
  beatDefense: { target: '防守编成', result: '进攻编成', rate: '突破率', mine: '我方进攻', theirs: '对手进攻' },
  stopAttack: { target: '进攻编成', result: '防守编成', rate: '拦截率', mine: '我方防守', theirs: '对手防守' },
}
/** 부대 역할로 정하는 방향: 공격 부대는 "막은 방덱", 방어 부대는 "뚫은 공덱" (바꿀 수 있다) */
const dirOfRole = (role: Role): MatchupDir => (role === 'attack' ? 'stopAttack' : 'beatDefense')
const roleOfDir = (dir: MatchupDir): Role => (dir === 'stopAttack' ? 'attack' : 'defense')

const tiers = (dir: MatchupDir): Array<{ tier: MatchTier; title: string; desc: string }> => {
  const t = WORDS[dir].target
  return [
    { tier: 'exact', title: `相同的${t}`, desc: `与连 STRIKER 顺序都相同的${t}交手的记录。` },
    { tier: 'sameMembers', title: '学生相同，仅 STRIKER 站位不同', desc: `学生相同但前后顺序不同的${t}。站位不同可能影响结果。` },
    { tier: 'similar', title: `相似的${t}（仅供参考）`, desc: `有 4~5 名学生相同的${t}。由于存在不同学生，不能保证同样有效。` },
  ]
}

export function MatchupTab({
  toolbar,
  incoming,
  consumeIncoming,
  onBack,
}: {
  toolbar: HTMLElement | null
  /** 다른 화면에서 넘겨준 편성 (상대·기록 줄의 "이 방덱을 뚫은 공덱 찾기" / "이 공덱을 막은 방덱 찾기") */
  incoming: { key: string; dir: MatchupDir } | null
  consumeIncoming: () => void
  onBack: (() => void) | null
}) {
  const { seasonBattles, settings, squads, squadsError, setSquads, matchups, setMatchups, activeSeasonId, notify, studentsByKey } = useApp()
  const { owned } = useOwned()
  // 넣은 편성·방향·고른 부대는 화면을 오가도 기억한다 (편성은 시즌과 상관없다)
  const [dir, setDir] = usePageState<MatchupDir>('matchup:dir', 'beatDefense')
  const [slots, setSlots] = usePageState<Array<string | null>>('matchup:slots', EMPTY)
  const [squadId, setSquadId] = usePageState<string | null>('matchup:squad', null)
  const [ownedOnly, setOwnedOnly] = useState(true)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState<'new' | 'edit' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [seenOpen, setSeenOpen] = useState(false)
  // 参考解法: 新建/编辑弹窗, 管理列表, 删除确认
  const [entryDialog, setEntryDialog] = useState<{ mode: 'new'; initial: { role: Role; target: Array<string | null> } } | { mode: 'edit'; entry: MatchupEntry } | null>(null)
  const [entriesOpen, setEntriesOpen] = useState(false)
  const [deletingEntry, setDeletingEntry] = useState<MatchupEntry | null>(null)
  // 휴대폰: 고른 부대의 작업 시트, 비슷한 덱(참고) 펼침
  const [squadMenu, setSquadMenu] = useState(false)
  const [similarOpen, setSimilarOpen] = useState(false)

  useEffect(() => {
    if (!incoming) return
    setSlots(slotsFromKey(incoming.key))
    setDir(incoming.dir)
    setSquadId(null)
    consumeIncoming()
  }, [incoming, setSlots, setDir, setSquadId, consumeIncoming])

  const squad = squads.squads.find((s) => s.id === squadId) ?? null
  const dirty = !!squad && !sameSlots(squad.slots, slots)
  const filled = filledCount(slots)
  const key = slotsKey(slots)
  const result = useMemo(
    () => (filled >= MIN_FILLED ? findMatchupRows(seasonBattles, matchups.items, activeSeasonId, key, dir) : null),
    [seasonBattles, matchups, activeSeasonId, key, dir, filled],
  )
  const seasonEntries = useMemo(
    () => (activeSeasonId ? matchups.items.filter((x) => x.seasonId === activeSeasonId) : []),
    [matchups, activeSeasonId],
  )
  const learnedCount = seasonEntries.filter((x) => x.learned).length
  const words = WORDS[dir]
  const usable = (r: MatchupDeckRow) => !ownedOnly || !owned || missingStudents(r.key, owned).length === 0
  const toggle = (id: string) =>
    setExpanded((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const setSlot = (i: number, k: string | null) => setSlots((cur) => cur.map((x, j) => (j === i ? k : x)))
  // 자리 바꾸기 (같은 구분끼리, 한쪽이 비었으면 옮기기). 화면 읽기 프로그램에는 바뀐 칸을 알린다
  const [announce, setAnnounce] = useState('')
  const swap = (i: number, j: number) => {
    if (i === j || !sameSquad(i, j) || (!slots[i] && !slots[j])) return
    const who = (k: string | null) => (k ? (studentsByKey.get(k)?.name ?? '名册中不存在的学生') : '')
    const [a, b] = [who(slots[i]), who(slots[j])]
    setSlots((cur) => cur.map((x, k) => (k === i ? cur[j] : k === j ? cur[i] : x)))
    // 같은 알림이 이어지면 읽어 주지 않으므로 학생 이름까지 넣고, 그래도 같으면 끝을 살짝 바꾼다
    const msg = [a && `${a}: ${SLOT_LABELS[j]}`, b && `${b}: ${SLOT_LABELS[i]}`].filter(Boolean).join('，') + ' 已调整。'
    setAnnounce((prev) => (prev === msg ? `${msg}\u00a0` : msg))
  }
  const dnd = useFormationDrag(swap)
  // 끄는 동안 편성이 바뀌면(Delete로 빼기, 부대 불러오기 등) 끌기를 그만둔다
  useEffect(() => dnd.cancelDrag(), [slots, dnd.cancelDrag])
  const coarse = useMediaQuery('(pointer: coarse)')
  // 휴대폰(시안 05 B): 결과는 카드, 편성 카드가 화면 위로 지나가면 위에 편성 띠를 붙여 둔다("편성 고치기"로 돌아감)
  const phone = usePhone()
  const topRef = useRef<HTMLElement>(null)
  const [topHidden, setTopHidden] = useState(false)
  useEffect(() => {
    const el = topRef.current
    if (!phone || !el) return setTopHidden(false)
    const io = new IntersectionObserver(([e]) => setTopHidden(!e.isIntersecting), { threshold: 0 })
    io.observe(el)
    return () => io.disconnect()
  }, [phone])
  const loadSquad = (s: SquadPreset) => {
    setSlots([...s.slots])
    setDir(dirOfRole(s.role))
    setSquadId(s.id)
  }
  const clear = () => {
    setSlots(EMPTY)
    setSquadId(null)
  }
  /** 录入参考解法: 对方(被查询)编成自动填当前查询的编成, 角色按当前方向 */
  const openNewEntry = () => {
    if (!activeSeasonId) return
    setEntryDialog({ mode: 'new', initial: { role: entryRoleForDir(dir), target: [...slots] } })
  }
  const openEditEntry = (entry: MatchupEntry) => setEntryDialog({ mode: 'edit', entry })
  const storage = `保存在${window.api.platform === 'web' ? '本浏览器' : '本机'} · 登录后会同步到账号`

  const exact = result?.exact ?? []
  const exactGames = exact.reduce((n, r) => n + r.games, 0)
  const exactWins = exact.reduce((n, r) => n + r.wins, 0)
  const exactLow = exactGames > 0 && exactGames < settings.minGames
  // 세 구간에서 보여 주는 덱 (보유 필터를 지난 것, 같은 덱이 여러 구간에 나오면 한 번)
  const shown = result ? new Set([...result.exact, ...result.sameMembers, ...result.similar].filter(usable).map((r) => r.key)).size : 0
  const anyRows = !!result && (result.exact.length > 0 || result.sameMembers.length > 0 || result.similar.length > 0)
  const slotAt = (i: number) => (
    <FormationSlot
      key={SLOT_LABELS[i]}
      index={i}
      squad={i < STRIKER_COUNT ? 'striker' : 'special'}
      value={slots[i]}
      onChange={(k) => setSlot(i, k)}
      placed={new Map(slots.flatMap((k, j) => (k !== null && j !== i ? [[k, j] as const] : [])))}
      onSwap={(j) => swap(i, j)}
      drag={{ state: dnd.drag, onPointerDown: dnd.onPointerDown, consumeClick: dnd.consumeClick }}
      compact={phone}
    />
  )
  const dirSegment = (
    <Segmented
      label="查找方向"
      value={dir}
      options={[
        { value: 'beatDefense', label: '防守编成 → 突破它的进攻编成' },
        { value: 'stopAttack', label: '进攻编成 → 拦截它的防守编成' },
      ]}
      onChange={(d) => setDir(d)}
    />
  )
  const dragGhost =
    dnd.drag &&
    slots[dnd.drag.from] &&
    createPortal(
      <div ref={dnd.ghostRef} className={`slot-ghost${dnd.drag.touch ? ' touch' : ''}`} style={{ left: dnd.drag.x, top: dnd.drag.y }} aria-hidden>
        <StudentIcon student={studentsByKey.get(slots[dnd.drag.from] ?? '')} size={56} />
      </div>,
      document.body,
    )
  // 휴대폰 구간 이름 (짧게)
  const phoneTitle = (tier: MatchTier) => (tier === 'exact' ? `相同的${words.target}` : tier === 'sameMembers' ? '仅站位不同' : `相似的${words.target}（仅供参考）`)
  const hiddenNote = (n: number) => (n ? `已隐藏 ${n} 个缺少已拥有学生的编成` : '无')

  return (
    <>
      <ToolbarPortal slot={phone ? null : toolbar}>
        <span className="tool-group">
          <label className="check-label">
            <input type="checkbox" checked={!!owned && ownedOnly} disabled={!owned} onChange={(e) => setOwnedOnly(e.target.checked)} />
            仅显示用已拥有学生能组成的编成
            {!owned && <span className="caption"> （在学生名册中勾选已拥有学生后即可使用）</span>}
          </label>
          <InfoTip label="匹配排序">排序时，样本量大的高胜率会排在场数少的 100% 之上。</InfoTip>
        </span>
      </ToolbarPortal>

      {/* 높이 0인 자리에 붙어 있다가 편성 카드가 지나가면 띠를 보인다 (나타날 때 아래 내용이 밀리지 않게) */}
      {phone && (
        <div className="matchup-mini-wrap">
          {topHidden && filled > 0 && (
            <div className="matchup-mini" role="region" aria-label={`要查找的${words.target}`}>
              <TeamStrip strikers={slots.slice(0, STRIKER_COUNT)} specials={slots.slice(STRIKER_COUNT)} size={24} />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => topRef.current?.scrollIntoView({ block: 'start' })}>
                编辑编成
                <ChevronUp size={14} aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
      {phone && onBack && (
        <button type="button" className="btn btn-ghost btn-sm pmx-back" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden />
          返回对手页
        </button>
      )}
      {phone ? (
        <section ref={topRef} className="card pmx-top" aria-label="要查找的编成">
          {dirSegment}
          <div className="chips-row pmx-squads" role="group" aria-label="我的队伍">
            {squads.squads.map((s) => (
              <button key={s.id} type="button" className={`chip-btn ${s.id === squadId ? 'active' : ''}`} aria-pressed={s.id === squadId} onClick={() => loadSquad(s)}>
                <span className={`badge pmx-role ${s.role === 'attack' ? 'badge-attack' : 'badge-defense'}`}>{s.role === 'attack' ? '进攻' : '防守'}</span>
                {s.name}
              </button>
            ))}
            <button type="button" className="chip-btn" onClick={() => setSeenOpen(true)}>
              <List size={14} aria-hidden />
              从记录中选择
            </button>
            <button type="button" className="chip-btn" disabled={!activeSeasonId} onClick={openNewEntry}>
              <Plus size={14} aria-hidden />
              录入参考解法
            </button>
            {learnedCount > 0 && (
              <button type="button" className="chip-btn" onClick={() => setEntriesOpen(true)}>
                <BookOpen size={14} aria-hidden />
                参考解法 <span className="num">{learnedCount}</span>
              </button>
            )}
          </div>
          {squadsError && (
            <p className="notice warn" role="alert">
              {squadsError}
            </p>
          )}
          <div ref={dnd.blockTouchScroll} className="pmx-form" role="group" aria-label={`要查找的${words.target}（STRIKER 4 · SPECIAL 2）`} data-formation data-combo-anchor>
            <div className="pmx-row">
              <span className="pmx-rl striker" aria-hidden>
                STRIKER 1 · 2 · 3 · 4
              </span>
              <div className="pmx-grid">{[0, 1, 2, 3].map(slotAt)}</div>
            </div>
            <div className="pmx-row">
              <span className="pmx-rl special" aria-hidden>
                SPECIAL 1 · 2
              </span>
              <div className="pmx-grid two">{[4, 5].map(slotAt)}</div>
            </div>
          </div>
          <p className="visually-hidden" aria-live="polite">
            {announce}
          </p>
          {dragGhost}
          <div className="pmx-foot">
            <span className="caption">
              {filled < MIN_FILLED ? `放入 ${MIN_FILLED} 人以上即可查找 · 空位不参与比较` : coarse ? '长按并拖动可交换位置' : '拖动可交换位置'}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!filled} onClick={clear}>
              清空
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!squad && (!filled || squads.squads.length >= SQUAD_LIMITS.create)}
              onClick={() => (squad ? setSquadMenu(true) : setSaving('new'))}
            >
              <Save size={14} aria-hidden />
              保存队伍
            </button>
          </div>
        </section>
      ) : (
      <section ref={topRef} className="card matchup-top" aria-label="要查找的编成">
        <div className="matchup-bar">
          {dirSegment}
          <div className="squad-chips" role="group" aria-label="我的队伍">
            <span className="squad-chips-label">
              我的队伍
              <InfoTip label="我的队伍">
                <p>可以把常用的进攻编成/防守编成命名保存，点击即可载入。进攻队伍用于查找“被拦截的防守编成”，防守队伍用于查找“突破它的进攻编成”。</p>
                <p>{storage}。不会展示给其他人。</p>
              </InfoTip>
            </span>
            {squads.squads.map((s) => (
              <button key={s.id} type="button" className="squad-chip" aria-pressed={s.id === squadId} onClick={() => loadSquad(s)}>
                <RoleBadge role={s.role} />
                <span className="squad-chip-name">{s.name}</span>
              </button>
            ))}
            {!squads.squads.length && <span className="caption">暂无</span>}
          </div>
          <div className="matchup-actions">
            <button type="button" className="btn btn-ghost btn-sm" disabled={!activeSeasonId} onClick={openNewEntry}>
              <Plus size={14} aria-hidden />
              录入参考解法
            </button>
            {learnedCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEntriesOpen(true)}>
                <BookOpen size={14} aria-hidden />
                参考解法 <span className="num">{learnedCount}</span>
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSeenOpen(true)}>
              <ListPlus size={14} aria-hidden />
              从记录中的{words.target}选择
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!filled} onClick={clear}>
              清空
            </button>
          </div>
        </div>
        {squadsError && (
          <p className="notice warn" role="alert">
            {squadsError}
          </p>
        )}
        <div ref={dnd.blockTouchScroll} className="formation" role="group" aria-label={`要查找的${words.target}（STRIKER 4 · SPECIAL 2）`} data-formation>
          {SLOT_LABELS.map((_, i) => slotAt(i))}
        </div>
        <p className="visually-hidden" aria-live="polite">
          {announce}
        </p>
        {dragGhost}
        <div className="matchup-foot">
          <p className="caption">
            {filled < MIN_FILLED
              ? `放入 ${MIN_FILLED} 名以上学生即可查找。空位不是“任意学生”，而是不参与比较。`
              : filled < SLOT_COUNT
                ? `只放入了 ${filled} 人。由于空位不参与比较，主要会在“相似的${words.target}”中查找。`
                : `STRIKER 按顺序比较，SPECIAL 不计顺序。`}
            {filled >= 2 && (coarse ? ' 长按学生并拖动，可与其他位置交换。' : ' 将学生拖到其他位置即可交换。')}
          </p>
          <div className="matchup-actions">
            {squad ? (
              <>
                {dirty && (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!filled} onClick={() => setSaving('edit')}>
                    <Save size={14} aria-hidden />
                    将修改后的编成保存到“{squad.name}”
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSaving('edit')}>
                  <Pencil size={14} aria-hidden />
                  修改名称·角色
                </button>
                <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setDeleting(true)}>
                  <Trash2 size={14} aria-hidden />
                  删除队伍
                </button>
              </>
            ) : null}
            <button type="button" className="btn btn-secondary btn-sm" disabled={!filled || squads.squads.length >= SQUAD_LIMITS.create} onClick={() => setSaving('new')}>
              <Save size={14} aria-hidden />保存为新队伍
            </button>
          </div>
        </div>
      </section>
      )}

      {result && phone && (
        <>
          <div className="pmx-sum">
            <span className="pmx-sum-label">
              相同{words.target} <span className="num">{exactGames}</span> 场
            </span>
            <span className="caption pmx-sum-rate">当时{words.rate}</span>
            <b className="num pmx-sum-v">{pct0(exactGames ? exactWins / exactGames : null)}</b>
            <span className="num pmx-sum-ev">
              {exactWins}/{exactGames}
            </span>
            {exactLow && <span className="badge badge-neutral">偏少</span>}
          </div>
          {owned && (
            <div className="chips-row">
              <button type="button" className={`chip-btn ${ownedOnly ? 'active' : ''}`} aria-pressed={ownedOnly} onClick={() => setOwnedOnly((v) => !v)}>
                {ownedOnly && <Check size={14} aria-hidden />}
                仅显示用已拥有学生能组成的编成
              </button>
            </div>
          )}
          {!anyRows ? (
            <section className="card matchup-none" aria-label="查找结果">
              <p>
                本赛季记录中没有与{words.target}交手的{words.result}。
              </p>
              <p className="caption">已经查找到 4~5 名学生相同的{words.target}。我方和对手的记录都会使用。</p>
              <button type="button" className="btn btn-ghost btn-sm" disabled={!activeSeasonId} onClick={openNewEntry}>
                <Plus size={14} aria-hidden />
                录入参考解法
              </button>
            </section>
          ) : (
            <>
              {(['exact', 'sameMembers'] as const).map((tier) => {
                const list = result[tier].filter(usable)
                if (!list.length) return null
                return (
                  <section key={tier} className="pmx-tier" aria-labelledby={`pmx-${tier}`}>
                    <div className="psec-head">
                      <h2 id={`pmx-${tier}`}>{phoneTitle(tier)}</h2>
                      <span className="caption">
                        {dir === 'beatDefense' ? '突破的进攻编成' : '拦截的防守编成'} <span className="num">{list.length}</span>
                      </span>
                      {tier === 'sameMembers' && <InfoTip label="仅站位不同">{tiers(dir)[1].desc}</InfoTip>}
                    </div>
                    <MatchupCards
                      rows={list}
                      tier={tier}
                      dir={dir}
                      owned={owned}
                      minGames={settings.minGames}
                      expanded={expanded}
                      toggle={toggle}
                      onEditEntry={openEditEntry}
                      onDeleteEntry={setDeletingEntry}
                    />
                  </section>
                )
              })}
              <ul className="card pmx-lines" aria-label="其余区间">
                {(['exact', 'sameMembers'] as const).map((tier) =>
                  result[tier].filter(usable).length ? null : (
                    <li key={tier} className="pmx-line">
                      <span className="pmx-line-t">{phoneTitle(tier)}</span>
                      <span className="caption">{hiddenNote(result[tier].length)}</span>
                    </li>
                  ),
                )}
                <li>
                  {result.similar.filter(usable).length ? (
                    <button type="button" className="pmx-line" aria-expanded={similarOpen} aria-controls="pmx-similar" onClick={() => setSimilarOpen((v) => !v)}>
                      <span className="pmx-line-t">{phoneTitle('similar')}</span>
                      <span className="badge badge-primary num">{result.similar.filter(usable).length}</span>
                      <ChevronDown size={16} aria-hidden className={similarOpen ? 'chev open' : 'chev'} />
                    </button>
                  ) : (
                    <span className="pmx-line">
                      <span className="pmx-line-t">{phoneTitle('similar')}</span>
                      <span className="caption">{hiddenNote(result.similar.length)}</span>
                    </span>
                  )}
                </li>
              </ul>
              {similarOpen && result.similar.filter(usable).length > 0 && (
                <section id="pmx-similar" className="pmx-tier" aria-label={phoneTitle('similar')}>
                  <p className="caption">{tiers(dir)[2].desc}</p>
                  <MatchupCards
                    rows={result.similar.filter(usable)}
                    tier="similar"
                    dir={dir}
                    owned={owned}
                    minGames={settings.minGames}
                    expanded={expanded}
                    toggle={toggle}
                    onEditEntry={openEditEntry}
                    onDeleteEntry={setDeletingEntry}
                  />
                </section>
              )}
            </>
          )}
        </>
      )}

      {result && !phone && (
        <>
          <dl className="card kpis matchup-kpis">
            <div>
              <dt>与相同{words.target}交手的场数</dt>
              <dd className="num">{exactGames}</dd>
            </div>
            <div>
              <dt>当时{words.rate}</dt>
              <dd className="num">
                {pct(exactGames ? exactWins / exactGames : null)}{' '}
                <span className="evidence">
                  {exactWins}/{exactGames}
                  {exactLow && <span className="low-sample-tag"> · 偏少</span>}
                </span>
              </dd>
            </div>
            <div>
              <dt>三个区间中找到的{words.result}</dt>
              <dd className="num">{shown}</dd>
            </div>
            {onBack && (
              <div className="target-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
                  <ArrowLeft size={14} aria-hidden />
                  返回对手页
                </button>
              </div>
            )}
          </dl>
          {!anyRows ? (
            // 세 구간 모두 비면 한 장으로
            <section className="card matchup-none" aria-label="查找结果">
              <p>
                本赛季记录中没有与{words.target}交手的{words.result}。
              </p>
              <p className="caption">已经查找到 4~5 名学生相同的{words.target}。我方和对手的记录都会使用。</p>
              <button type="button" className="btn btn-ghost btn-sm" disabled={!activeSeasonId} onClick={openNewEntry}>
                <Plus size={14} aria-hidden />
                录入参考解法
              </button>
            </section>
          ) : (
            tiers(dir).map(({ tier, title, desc }) => {
              const rows = result[tier]
              const list = rows.filter(usable)
              // 빈 구간은 구간 이름과 개수만 한 줄로 (보유 필터로 숨긴 덱이 있으면 그 안내는 남긴다)
              if (!list.length)
                return (
                  <section key={tier} className="tier-empty" aria-labelledby={`mx-${tier}`}>
                    <h2 id={`mx-${tier}`}>{title}</h2>
                    <span className="caption">{rows.length ? `已隐藏 ${rows.length} 个缺少已拥有学生的编成。取消上方选项即可查看。` : '无'}</span>
                  </section>
                )
              return (
                <section key={tier} className={`card defense-section tier-${tier}`} aria-labelledby={`mx-${tier}`}>
                  <h2 id={`mx-${tier}`}>
                    {title} <span className="caption">{desc}</span>
                  </h2>
                  <MatchupTable
                    rows={list}
                    tier={tier}
                    dir={dir}
                    owned={owned}
                    minGames={settings.minGames}
                    expanded={expanded}
                    toggle={toggle}
                    onEditEntry={openEditEntry}
                    onDeleteEntry={setDeletingEntry}
                  />
                </section>
              )
            })
          )}
        </>
      )}
      {!result && !seasonBattles.length && (
        <p className="caption matchup-empty">
          <Crosshair size={14} aria-hidden /> 本赛季还没有保存的战斗。保存战斗后，就能查找与所填编成交手的记录。
        </p>
      )}

      {saving && (
        <SquadDialog
          mode={saving}
          squad={saving === 'edit' ? squad : null}
          slots={slots}
          defaultRole={roleOfDir(dir)}
          onClose={() => setSaving(null)}
          onSaved={(file, id, name) => {
            setSquads(file)
            setSquadId(id)
            setSaving(null)
            notify(`已保存队伍「${name}」。`, 'success')
          }}
        />
      )}
      <Dialog open={squadMenu && !!squad} title={squad ? `队伍「${squad.name}」` : '队伍'} onClose={() => setSquadMenu(false)}>
        <ul className="card pacts">
          <li>
            <button
              type="button"
              className="paction first"
              onClick={() => {
                setSquadMenu(false)
                setSaving('edit')
              }}
            >
              <span className="paction-ic" aria-hidden>
                <Pencil size={18} />
              </span>
              <span className="paction-text">
                <span className="paction-name">{dirty ? '将修改后的编成保存到该队伍' : '编辑该队伍'}</span>
                <span className="caption">{dirty ? '也可以同时修改名称和角色' : '名称 · 角色'}</span>
              </span>
              <ChevronRight size={16} aria-hidden className="paction-chev" />
            </button>
          </li>
          <li>
            <button
              type="button"
              className="paction"
              disabled={!filled || squads.squads.length >= SQUAD_LIMITS.create}
              onClick={() => {
                setSquadMenu(false)
                setSaving('new')
              }}
            >
              <span className="paction-ic" aria-hidden>
                <Save size={18} />
              </span>
              <span className="paction-text">
                <span className="paction-name">保存为新队伍</span>
                <span className="caption">以新名称保存当前编成</span>
              </span>
              <ChevronRight size={16} aria-hidden className="paction-chev" />
            </button>
          </li>
          <li>
            <button
              type="button"
              className="paction danger"
              onClick={() => {
                setSquadMenu(false)
                setDeleting(true)
              }}
            >
              <span className="paction-ic" aria-hidden>
                <Trash2 size={18} />
              </span>
              <span className="paction-text">
                <span className="paction-name">删除队伍</span>
                <span className="caption">编成记录与统计会保留</span>
              </span>
            </button>
          </li>
        </ul>
      </Dialog>
      <ConfirmDialog
        open={deleting && !!squad}
        title="删除队伍"
        message={squad ? `要删除队伍「${squad.name}」吗？编成记录与统计会保留。` : ''}
        confirmLabel="删除"
        danger
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          if (!squad) return
          try {
            setSquads(await window.api.deleteSquad(squad.id))
            setSquadId(null)
            notify(`已删除队伍「${squad.name}」。`, 'success')
          } catch (e) {
            notify(e instanceof Error ? e.message : String(e), 'error')
          }
          setDeleting(false)
        }}
      />
      <SeenDecksDialog
        open={seenOpen}
        dir={dir}
        battles={seasonBattles}
        onClose={() => setSeenOpen(false)}
        onPick={(k) => {
          setSlots(slotsFromKey(k))
          setSquadId(null)
          setSeenOpen(false)
        }}
      />
      {entryDialog && (
        <MatchupEntryDialog
          seasonId={activeSeasonId}
          entry={entryDialog.mode === 'edit' ? entryDialog.entry : null}
          initial={entryDialog.mode === 'new' ? entryDialog.initial : { role: entryDialog.entry.role, target: EMPTY }}
          matchups={matchups}
          onClose={() => setEntryDialog(null)}
          onSaved={(file, more) => {
            setMatchups(file)
            if (more) return
            notify(entryDialog.mode === 'edit' ? '已保存参考解法。' : '已录入参考解法。', 'success')
            setEntryDialog(null)
          }}
          onDeleted={(file) => {
            setMatchups(file)
            notify('已删除参考解法。', 'success')
            setEntryDialog(null)
          }}
        />
      )}
      <MatchupEntriesDialog
        open={entriesOpen}
        entries={seasonEntries.filter((x) => x.learned)}
        onClose={() => setEntriesOpen(false)}
        onEdit={openEditEntry}
        onDelete={(e) => setDeletingEntry(e)}
      />
      <ConfirmDialog
        open={deletingEntry !== null}
        title="删除参考解法"
        message={deletingEntry ? '要删除这套参考解法吗？已有的对局记录与统计不受影响。' : ''}
        confirmLabel="删除"
        danger
        onClose={() => setDeletingEntry(null)}
        onConfirm={async () => {
          const e = deletingEntry
          if (!e) return
          try {
            setMatchups(await window.api.deleteMatchup(e.id))
            notify('已删除参考解法。', 'success')
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error')
          }
          setDeletingEntry(null)
        }}
      />
    </>
  )
}

/** 부대로 저장: 새로 만들기, 또는 고른 부대의 이름·역할·편성 고치기 */
function SquadDialog({
  mode,
  squad,
  slots,
  defaultRole,
  onClose,
  onSaved,
}: {
  mode: 'new' | 'edit'
  squad: SquadPreset | null
  slots: Array<string | null>
  defaultRole: Role
  onClose: () => void
  onSaved: (file: Awaited<ReturnType<typeof window.api.saveSquad>>['file'], id: string, name: string) => void
}) {
  const [name, setName] = useState(squad?.name ?? '')
  const [role, setRole] = useState<Role>(squad?.role ?? defaultRole)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameId = useId()
  const save = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    setError(null)
    try {
      const r = await window.api.saveSquad({ id: mode === 'edit' ? squad?.id : undefined, name, role, slots })
      onSaved(r.file, r.id, name.trim())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title={mode === 'new' ? '保存为新队伍' : `编辑「${squad?.name ?? ''}」`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || !name.trim()}>
            {busy && <Spinner />}
            保存
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <fieldset className="squad-form" disabled={busy}>
          <div className="field">
            <label htmlFor={nameId}>名称</label>
            <input id={nameId} className="input" value={name} maxLength={SQUAD_LIMITS.name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="例如：主力进攻编成" />
          </div>
          <div className="field">
            <span className="field-label">角色</span>
            <Segmented
              label="角色"
              value={role}
              options={[
                { value: 'attack', label: '进攻' },
                { value: 'defense', label: '防守' },
              ]}
              onChange={setRole}
            />
          </div>
          <div className="field">
            <span className="field-label">编成</span>
            <TeamStrip strikers={slots.slice(0, STRIKER_COUNT)} specials={slots.slice(STRIKER_COUNT)} size={36} />
          </div>
          <p className="caption">保存在{window.api.platform === 'web' ? '本浏览器' : '本机'}，登录后会同步到账号（仅名称、角色、编成，不会展示给其他人）。</p>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
        </fieldset>
      </form>
    </Dialog>
  )
}

/** 기록에 나온 덱에서 고르기: 그 역할로 나온 편성(내 편·상대 편 모두), 나온 횟수 많은 순 */
function SeenDecksDialog({ open, dir, battles, onClose, onPick }: { open: boolean; dir: MatchupDir; battles: BattleRecord[]; onClose: () => void; onPick: (key: string) => void }) {
  const role = dir === 'beatDefense' ? 'defense' : 'attack'
  const decks = useMemo(() => (open ? seenDecks(battles, role) : []), [open, battles, role])
  const word = WORDS[dir].target
  return (
    <Dialog open={open} title={`本赛季记录中出现过的${word}`} wide onClose={onClose}>
      {decks.length ? (
        <ul className="faced-grid">
          {decks.map((d) => (
            <li key={d.key}>
              <button type="button" className="faced-card" onClick={() => onPick(d.key)}>
                <span className="fluid-team">
                  <TeamStrip {...teamOf(d.key)} size={26} />
                </span>
                <span className="caption">
                  出现 <span className="num">{d.games}</span> 次 · 我方 <span className="num">{d.mine}</span> · 对手 <span className="num">{d.theirs}</span> · 最后 {shortDateTime(d.lastSeen)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="caption">本赛季记录中还没有出现过的{word}。</p>
      )}
    </Dialog>
  )
}

/** 결과 표: 찾은 덱, 기록(펼치면 근거 전투), 찾은 덱 입장의 승률, 근거(내 편·상대 편), (같은 학생), 마지막, 보유 */
/** 행 아래에 붙는 조합 항목(备注·参考解法): 备注와 来源, 参考 배지·편집·삭제 */
function RowEntries({ entries, onEdit, onDelete }: { entries: MatchupEntry[]; onEdit: (e: MatchupEntry) => void; onDelete: (e: MatchupEntry) => void }) {
  return (
    <ul className="mx-entries">
      {entries.map((e) => (
        <li key={e.id} className="mx-entry">
          {e.learned && <span className="badge badge-primary">参考</span>}
          {e.note || e.source ? (
            <MatchupEntryText note={e.note} source={e.source} />
          ) : (
            <span className="caption">仅标记为参考解法（没有备注）</span>
          )}
          {e.learned && (
            <span className="mx-entry-acts">
              <button type="button" className="btn btn-ghost btn-icon" aria-label="编辑参考解法" title="编辑" onClick={() => onEdit(e)}>
                <Pencil size={14} aria-hidden />
              </button>
              <button type="button" className="btn btn-ghost btn-icon danger-text" aria-label="删除参考解法" title="删除" onClick={() => onDelete(e)}>
                <Trash2 size={14} aria-hidden />
              </button>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function MatchupTable({
  rows,
  tier,
  dir,
  owned,
  minGames,
  expanded,
  toggle,
  onEditEntry,
  onDeleteEntry,
}: {
  rows: MatchupDeckRow[]
  tier: MatchTier
  dir: MatchupDir
  owned: Set<string> | null
  minGames: number
  expanded: Set<string>
  toggle: (id: string) => void
  onEditEntry: (e: MatchupEntry) => void
  onDeleteEntry: (e: MatchupEntry) => void
}) {
  const words = WORDS[dir]
  const showCommon = tier === 'similar'
  const cols = 6 + (showCommon ? 1 : 0)
  const paged = usePagination(rows, TABLE_PAGE, `${tier}:${dir}:${rows.length}:${rows[0]?.key ?? ''}:${rows[rows.length - 1]?.key ?? ''}`)
  const tableId = useId()
  return (
    <>
      <div className="table-wrap">
        <table className="data counter-table" id={tableId}>
          <thead>
            <tr>
              <th>
                {words.result} <span className="num th-count">{rows.length}</span>
              </th>
              <th>记录</th>
              <th>
                {words.rate}
                <InfoTip label={words.rate}>
                  {dir === 'beatDefense'
                    ? '用此进攻编成攻击对方防守编成（及相同区间的防守编成）并获胜的比例。我方和对手的记录都会使用。'
                    : '用此防守编成拦截对方进攻编成（及相同区间的进攻编成）的比例。我方和对手的记录都会使用。'}
                </InfoTip>
              </th>
              <th>依据</th>
              {showCommon && <th className="right">相同学生</th>}
              <th>最后</th>
              <th>可组成</th>
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((r) => {
              const missing = owned ? missingStudents(r.key, owned) : []
              const rowId = `${dir}:${tier}:${r.key}`
              const open = expanded.has(rowId) && r.battles.length > 0
              const panelId = `mx-${dir}-${tier}-${r.key.replace(/[^0-9a-z]/gi, '_')}`
              const learned = r.entries.some((e) => e.learned)
              const noGames = r.games === 0
              return (
                <Fragment key={rowId}>
                  <tr className={open ? 'selected' : ''}>
                    <td>
                      <div className="mx-deck">
                        <TeamStrip {...teamOf(r.key)} size={32} />
                        {learned && <span className="badge badge-primary">参考</span>}
                      </div>
                    </td>
                    <td>
                      {r.battles.length ? (
                        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} aria-controls={panelId} onClick={() => toggle(rowId)}>
                          <ChevronDown size={14} aria-hidden className={open ? 'chev open' : 'chev'} />
                          <span className="num">{r.battles.length}</span> 条
                        </button>
                      ) : (
                        <span className="caption">无战绩</span>
                      )}
                    </td>
                    <td className="rate-cell">
                      {noGames ? <span className="caption">–</span> : <WinRateCell wins={r.wins} games={r.games} minGames={minGames} />}
                    </td>
                    <td className="caption nowrap">
                      {noGames ? (
                        '–'
                      ) : (
                        <>
                          {words.mine} <span className="num">{r.mine}</span> · {words.theirs} <span className="num">{r.theirs}</span>
                        </>
                      )}
                    </td>
                    {showCommon && <td className="right num">{`${r.commonMin === r.commonMax ? r.commonMin : `${r.commonMin}~${r.commonMax}`}/6`}</td>}
                    <td className="num">{r.lastSeen ? shortDateTime(r.lastSeen) : '–'}</td>
                    <td>
                      {!owned ? (
                        <span className="caption">–</span>
                      ) : missing.length ? (
                        <span className="missing-list" aria-label={`未拥有的学生 ${missing.length} 人`}>
                          {missing.map((k) => (
                            <StudentChip key={k} studentKey={k} size={20} showName={false} />
                          ))}
                        </span>
                      ) : (
                        <span className="caption">可用</span>
                      )}
                    </td>
                  </tr>
                  {r.entries.length > 0 && (
                    <tr className="mx-entry-row">
                      <td colSpan={cols}>
                        <RowEntries entries={r.entries} onEdit={onEditEntry} onDelete={onDeleteEntry} />
                      </td>
                    </tr>
                  )}
                  {open && (
                    <tr className="counter-sources">
                      <td colSpan={cols} id={panelId}>
                        <ul className="source-list" aria-label="该战绩的依据战斗">
                          {r.battles.map((b) => {
                            const atk = b.left.role === 'attack' ? b.left : b.right
                            const def = atk === b.left ? b.right : b.left
                            const [res, target] = dir === 'beatDefense' ? [atk, def] : [def, atk]
                            return (
                              <li key={b.id}>
                                <span className="num caption">{shortDateTime(battleTime(b))}</span>
                                <span className="obs-label">{res === b.left ? words.mine : words.theirs}</span>
                                <OutcomeBadge outcome={res.outcome} />
                                <span className="obs-label">交手的{words.target}</span>
                                <TeamStrip {...teamOf(compositionKey(target))} size={22} />
                              </li>
                            )
                          })}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pager {...paged} label={words.result} targetId={tableId} />
    </>
  )
}

/**
 * 휴대폰 결과 카드 (시안 05 B): 편성이 폭을 채우고, 그 아래 한 줄에 큰 승률 · 승/판 · 보유 여부 · 근거(내 편 · 상대 편).
 * 숫자 줄을 누르면 근거 전투가 카드 안에서 펼쳐진다 (PC 표와 같은 펼침 상태를 쓴다)
 */
function MatchupCards({
  rows,
  tier,
  dir,
  owned,
  minGames,
  expanded,
  toggle,
  onEditEntry,
  onDeleteEntry,
}: {
  rows: MatchupDeckRow[]
  tier: MatchTier
  dir: MatchupDir
  owned: Set<string> | null
  minGames: number
  expanded: Set<string>
  toggle: (id: string) => void
  onEditEntry: (e: MatchupEntry) => void
  onDeleteEntry: (e: MatchupEntry) => void
}) {
  const words = WORDS[dir]
  const { studentsByKey } = useApp()
  const paged = usePagination(rows, PHONE_PAGE, `${tier}:${dir}:${rows.length}:${rows[0]?.key ?? ''}:${rows[rows.length - 1]?.key ?? ''}`)
  const listId = useId()
  return (
    <>
      <ul className="card pmx-cards" id={listId} aria-label={`${words.result} ${rows.length}`}>
        {paged.rows.map((r) => {
          const missing = owned ? missingStudents(r.key, owned) : []
          const rowId = `${dir}:${tier}:${r.key}`
          const open = expanded.has(rowId) && r.battles.length > 0
          const panelId = `pmx-${dir}-${tier}-${r.key.replace(/[^0-9a-z]/gi, '_')}`
          const low = r.games > 0 && r.games < minGames
          const first = missing[0] ? (studentsByKey.get(missing[0])?.name ?? '学生') : ''
          const learned = r.entries.some((e) => e.learned)
          const canOpen = r.battles.length > 0
          return (
            <li key={rowId} className={`pmx-card ${open ? 'open' : ''}`}>
              <span className="fluid-team">
                <TeamStrip {...teamOf(r.key)} size={52} />
              </span>
              <button
                type="button"
                className="pmx-card-top"
                aria-expanded={open}
                aria-controls={canOpen ? panelId : undefined}
                disabled={!canOpen}
                onClick={() => toggle(rowId)}
              >
                <span className="pmx-rate num">{pct0(r.games ? r.wins / r.games : null)}</span>
                <span className="pmx-ev num">{r.games ? `${r.wins}/${r.games}` : '无战绩'}</span>
                {learned && <span className="badge badge-primary">参考</span>}
                {owned &&
                  (missing.length ? (
                    <span className="badge badge-warning">
                      缺{first}{missing.length > 1 ? ` 等 ${missing.length} 人` : ''}
                    </span>
                  ) : (
                    <span className="badge badge-win">可组成</span>
                  ))}
                {low && <span className="badge badge-neutral">偏少</span>}
                {r.games > 0 && (
                  <span className="caption pmx-why">
                    我方 <span className="num">{r.mine}</span> · 对手 <span className="num">{r.theirs}</span>
                    {tier === 'similar' && (
                      <>
                        {' '}
                        · 相同学生 <span className="num">{r.commonMin === r.commonMax ? r.commonMin : `${r.commonMin}~${r.commonMax}`}</span>/6
                      </>
                    )}
                  </span>
                )}
                {canOpen && <ChevronDown size={16} aria-hidden className={open ? 'chev open' : 'chev'} />}
              </button>
              {r.entries.length > 0 && (
                <div className="pmx-card-entries">
                  <RowEntries entries={r.entries} onEdit={onEditEntry} onDelete={onDeleteEntry} />
                </div>
              )}
              {open && (
                <ul id={panelId} className="source-list pmx-sources" aria-label={`依据战斗 ${r.battles.length} 条`}>
                  {r.battles.map((b) => {
                    const atk = b.left.role === 'attack' ? b.left : b.right
                    const def = atk === b.left ? b.right : b.left
                    const [res, target] = dir === 'beatDefense' ? [atk, def] : [def, atk]
                    return (
                      <li key={b.id}>
                        <span className="num caption">{shortDateTime(battleTime(b))}</span>
                        <span className="obs-label">{res === b.left ? words.mine : words.theirs}</span>
                        <OutcomeBadge outcome={res.outcome} />
                        <TeamStrip {...teamOf(compositionKey(target))} size={20} />
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
      <Pager {...paged} label={words.result} targetId={listId} />
    </>
  )
}
