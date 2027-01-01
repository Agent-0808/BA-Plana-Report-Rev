// 대전 분석 (이 시즌, 내 기록만):
// - 상대·기록: 왼쪽 상대 목록, 오른쪽 이 시즌 전투 기록(고치기·지우기·원본 보기, 상대 칸에서 바로 연결). 상대를 고르면 그 상대와의
//   전투만 남기고 요약(내가 공격한 판: 이 상대에게 쓸 덱 / 상대가 나를 공격한 판: 공덱별 내 방어 승률)을 붙인다.
//   전체 / 내가 공격 / 내가 방어로 나눠 본다. 덱 추천은 내가 공격한 판(상대 방덱)만 쓴다
// - 매치업 찾기(MatchupTab): 넣은 방덱을 뚫은 공덱 / 넣은 공덱을 막은 방덱을 일치 정도별로, 내 편·상대 편 기록을 모두 써서
// - 내 방덱을 뚫은 덱: 내 방어 기록에서 방덱별 방어 승률과, 만난 공격덱의 승률(만난 판 기준)
// 상대 이름·메모와 연결은 이 기기에만 저장되고 서버·공유 통계로 보내지 않는다. 계산은 모두 기기 안에서 한다.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Crosshair, Images, Table2, Info, Merge, Pencil, Search, Shield, ShieldHalf, Swords, Trash2, TriangleAlert, UserPlus, Users, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { useOwned } from '../lib/owned'
import { useViewMode } from '../lib/viewMode'
import { pct, shortDateTime } from '../lib/format'
import { EXCLUDED, isAnonymousName, resolveLinks, nameKey, OPPONENT_LIMITS, type Opponent } from '../../../shared/opponents'
import {
  defenseDecks,
  missingStudents,
  opponentDeckWeights,
  picksForOpponent,
  summarizeOpponents,
  teamOf,
  type MatchupDir,
  type OpponentSummary,
} from '../../../shared/defense'
import { battleTime, compositionKey } from '../../../shared/stats'
import type { BattleRecord } from '../../../shared/types'
import { ConfirmDialog, Dialog, EmptyState, InfoTip, Pager, ScopeBadge, Segmented, Spinner, TeamStrip, ToolbarPortal, WinRateCell } from '../components/ui'
import { usePageState, useScrollMemory } from '../lib/pageState'
import { TABLE_PAGE, pageOf, usePagination } from '../lib/pagination'
import { EMPTY_BATTLE_FILTER, battleFilterActive, filterBattles, type BattleFilter } from '../lib/battleFilter'
import { OpponentPicker } from '../components/OpponentPicker'
import { BattleTable, OpponentCell, useBattleActions } from '../components/BattleTable'
import { MatchupTab } from './MatchupTab'
import { BreakersPhone, OpponentPickSheet, OpponentsPhone } from './DefensePhone'
import { VaultLockedNotice } from '../components/VaultSettings'
import { usePhone } from '../lib/phone'
import { ChipTabs } from '../components/PhoneParts'
import { OpponentSortDialog } from '../components/OpponentSort'
import { DutyEmptyState } from '../components/Duty'

type Tab = 'opponents' | 'counters' | 'breakers'

const Team = ({ teamKey, size = 24 }: { teamKey: string; size?: number }) => <TeamStrip {...teamOf(teamKey)} size={size} />

const timeLabel = (b: BattleRecord) => `${shortDateTime(battleTime(b))}${!b.playedAt ? ' · 导入时间' : b.playedAtSource === 'file' ? ' · 文件时间' : ''}`

export function DefensePage() {
  const { activeSeasonId, activeSeason } = useApp()
  // 항목·고른 상대는 화면을 오가도 기억한다 (고른 상대는 시즌마다 따로, lib/pageState.ts)
  const [tab, setTab] = usePageState<Tab>('defense:tab', 'opponents')
  const [selected, setSelected] = usePageState<string | null>(activeSeasonId ? `defense:${activeSeasonId}:selected` : null, null)
  /** 상대·기록에서 매치업 찾기로 넘겨줄 편성, 상대 화면에서 왔으면 돌아갈 상대 */
  const [incoming, setIncoming] = useState<{ key: string; dir: MatchupDir } | null>(null)
  const [backTo, setBackTo] = useState<string | null>(null)
  const consumeIncoming = useCallback(() => setIncoming(null), [])
  // 시즌을 실제로 바꾸면 돌아갈 상대를 비운다 (상대는 시즌마다 다르다). 화면에 다시 들어올 때(처음 그릴 때)는 비우지 않는다
  const seasonSeen = useRef(activeSeasonId)
  useEffect(() => {
    if (seasonSeen.current === activeSeasonId) return
    seasonSeen.current = activeSeasonId
    setBackTo(null)
  }, [activeSeasonId])

  // 화면 이름·설명 줄 없이 도구 막대 한 줄: 항목 전환은 막대에 그대로 두고, 항목마다의 찾기·필터·작업은 slot으로 넣는다
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  // 휴대폰(시안 04·05·06): 항목 전환은 칩 줄, 기준 배지는 두지 않는다 (숫자 옆 설명이 대신)
  const phone = usePhone()
  const tabs = phone ? (
    <ChipTabs
      label="对战分析项目"
      value={tab}
      options={[
        { value: 'opponents', label: '对手·记录' },
        { value: 'counters', label: '编成匹配' },
        { value: 'breakers', label: '突破我方防守的编成' },
      ]}
      onChange={setTab}
    />
  ) : (
    <Segmented
      label="对战分析项目"
      value={tab}
      options={[
        { value: 'opponents', label: '对手·记录', icon: <Users size={14} aria-hidden /> },
        { value: 'counters', label: '编成匹配', icon: <Crosshair size={14} aria-hidden /> },
        { value: 'breakers', label: '突破我方防守的编成', icon: <ShieldHalf size={14} aria-hidden /> },
      ]}
      onChange={setTab}
    />
  )
  return (
    <div className="page fill defense-page">
      <h1 className="visually-hidden">对战分析 · {activeSeason?.name}</h1>
      <div className="toolbar">
        {tabs}
        {!phone && <ScopeBadge text={tab === 'counters' ? '按找到的编成视角' : '按我方视角'} detail={SCOPE_DETAIL[tab]} />}
        <div ref={setSlot} className="toolbar-slot" />
      </div>
      {tab === 'opponents' && (
        <OpponentsTab
          toolbar={slot}
          selected={selected}
          setSelected={setSelected}
          onCounter={(key, dir, opponentId) => {
            setIncoming({ key, dir })
            setBackTo(opponentId)
            setTab('counters')
          }}
        />
      )}
      {tab === 'counters' && (
        <MatchupTab
          toolbar={slot}
          incoming={incoming}
          consumeIncoming={consumeIncoming}
          onBack={
            backTo
              ? () => {
                  setSelected(backTo)
                  setBackTo(null)
                  setTab('opponents')
                }
              : null
          }
        />
      )}
      {tab === 'breakers' && <BreakersTab />}
    </div>
  )
}

/** 대전 분석의 숫자는 모두 내 입장이다 (조합 통계·학생 리포트의 "양쪽 편성"과 다르다) */
const SCOPE_DETAIL: Record<Tab, string> = {
  opponents: '胜负与胜率均以我方为准。我方进攻的场次记录与对手防守编成交手的情况，我方防守的场次记录与对手进攻编成交手的情况。',
  counters: '下方表格的胜率按找到的编成视角计算：突破所填防守编成的比例，或拦截所填进攻编成的比例。我方和对手的记录都会使用。',
  breakers: '显示我方防守编成的防守胜率，以及进攻该防守编成的编成获胜的比例（对方胜率 = 我方被突破的比例）。',
}

// ── 상대·기록 ─────────────────────────────────────────
// 왼쪽은 상대 목록, 오른쪽은 이 시즌 전투 기록 표(넓은 창에서 나란히, 좁으면 위아래). 상대를 고르지 않으면 모든 전투,
// 고르면 그 상대와의 전투만 남기고 표 위에 상대 요약(승패·이 상대에게 쓸 덱·공덱별 내 방어 승률)을 붙인다.
// 상대를 정하지 않은 전투는 기록 표의 상대 칸에서 바로 연결한다(이미지 없는 전투도). 상대 찾기·정렬은 왼쪽에만, 볼 판은 양쪽에.

type OpponentSort = 'recent' | 'games' | 'changes' | 'name'
const OPPONENT_LAYOUTS = ['list', 'ledger'] as const
/** 볼 판: 전체, 내가 공격한 판(상대 방덱), 상대가 나를 공격한 판(상대 공덱) */
type OpponentView = 'all' | 'attack' | 'defense'
const byName = (a: OpponentSummary, b: OpponentSummary) => a.opponent.name.localeCompare(b.opponent.name, 'ko')
const gamesIn = (s: OpponentSummary, view: OpponentView) => (view === 'all' ? s.games : s[view].games)
const changesIn = (s: OpponentSummary, view: OpponentView) => (view === 'all' ? s.attack.changes + s.defense.changes : s[view].changes)
const lastIn = (s: OpponentSummary, view: OpponentView) => (view === 'all' ? s.lastSeen : (s[view].observations[0]?.time ?? null))
function opponentSorter(sort: OpponentSort, view: OpponentView): (a: OpponentSummary, b: OpponentSummary) => number {
  switch (sort) {
    case 'recent':
      return (a, b) => (lastIn(b, view) ?? '').localeCompare(lastIn(a, view) ?? '') || byName(a, b)
    case 'games':
      return (a, b) => gamesIn(b, view) - gamesIn(a, view) || byName(a, b)
    case 'changes':
      return (a, b) => changesIn(b, view) - changesIn(a, view) || gamesIn(b, view) - gamesIn(a, view) || byName(a, b)
    case 'name':
      return byName
  }
}

/** 기록 표가 상대 목록 아래로 내려가 있으면(좁은 창) 고른 뒤 기록 쪽으로 내려간다 */
function revealRecords() {
  requestAnimationFrame(() => {
    const list = document.querySelector('.opp-list-pane')
    const pane = document.querySelector('.opp-records-pane')
    if (list && pane && pane.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 1) pane.scrollIntoView({ block: 'start' })
  })
}

function OpponentsTab({
  toolbar,
  selected,
  setSelected,
  onCounter,
}: {
  /** 화면 위 도구 막대의 이 항목 칸 */
  toolbar: HTMLElement | null
  selected: string | null
  setSelected: (id: string | null) => void
  /** 기록 줄에서 매치업 찾기로: 공격 판은 상대 방덱을 뚫은 공덱, 방어 판은 상대 공덱을 막은 방덱 */
  onCounter: (key: string, dir: MatchupDir, opponentId: string | null) => void
}) {
  const { seasonBattles, battles, opponents, setOpponents, activeSeasonId, notify, seasons, setActiveSeasonId } = useApp()
  const phone = usePhone()
  // 휴대폰: 상대 고르기 시트 (미정 전투는 다음 미정 전투로 이어서)
  const [picking, setPicking] = useState<BattleRecord | null>(null)
  const pickActions = useBattleActions()
  const { byBattle, pending } = useMemo(() => resolveLinks(opponents, battles), [opponents, battles])
  const seasonName = (id: string) => seasons.find((s) => s.id === id)?.name ?? '其他赛季'
  const summaries = useMemo(
    () =>
      summarizeOpponents(
        opponents.opponents.filter((o) => o.seasonId === activeSeasonId),
        seasonBattles,
        byBattle,
      ).sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') || a.opponent.name.localeCompare(b.opponent.name, 'ko')),
    [opponents, activeSeasonId, seasonBattles, byBattle],
  )
  const seasonPending = pending.filter((p) => p.battle.seasonId === activeSeasonId || p.opponent.seasonId === activeSeasonId)
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.battle.id)), [pending])
  const excludedIds = useMemo(() => new Set(opponents.excluded), [opponents])
  /** 이 시즌의 전투, 최신 먼저 (내가 공격한 판과 상대가 나를 공격한 판 모두 상대에 연결한다) */
  const seasonFights = useMemo(() => [...seasonBattles].sort((a, b) => battleTime(b).localeCompare(battleTime(a))), [seasonBattles])
  const unlinked = useMemo(
    () => seasonFights.filter((b) => !byBattle.has(b.id) && !pendingIds.has(b.id) && !excludedIds.has(b.id)),
    [seasonFights, byBattle, pendingIds, excludedIds],
  )
  // 찾기·정렬·볼 판은 시즌과 상관없이, 상대 미정만·기록 거르기는 시즌마다 기억한다 (lib/pageState.ts)
  const [view, setView] = usePageState<OpponentView>('defense:view', 'all')
  const [onlyUnlinked, setOnlyUnlinked] = usePageState(`defense:${activeSeasonId}:only-unlinked`, false)
  const [dialog, setDialog] = useState<Opponent | 'new' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [query, setQuery] = usePageState('defense:opp-query', '')
  const [sort, setSort] = usePageState<OpponentSort>('defense:opp-sort', 'recent')
  const [filter, setFilter] = usePageState<BattleFilter>(`defense:${activeSeasonId}:filter`, EMPTY_BATTLE_FILTER)
  const [sorting, setSorting] = useState(false)
  // 배치: 상대 목록 + 기록(A) / 전투 장부(B: 기록 표를 전체 폭으로, 상대는 위에서 골라 거른다). 이 기기에 기억한다
  const [layout, setLayout] = useViewMode('opponents', OPPONENT_LAYOUTS)
  // 상대 정리를 닫으면 연 단추로 포커스를 돌려준다. 모두 연결해 단추가 사라졌으면 "新对手"로
  const sortButton = useRef<HTMLButtonElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const closeSorting = () => {
    setSorting(false)
    requestAnimationFrame(() => (sortButton.current ?? newButton.current)?.focus())
  }
  const detail = summaries.find((s) => s.opponent.id === selected) ?? null
  const rows = useMemo(() => {
    const q = nameKey(query)
    const list = summaries
      .filter((s) => !q || nameKey(s.opponent.name).includes(q) || nameKey(s.opponent.note).includes(q))
      // 공격·방어만 볼 때는 그 판이 있는 상대만 (막 만든 상대는 전체에서 보인다)
      .filter((s) => view === 'all' || s[view].games > 0)
    return list.sort(opponentSorter(sort, view))
  }, [summaries, query, sort, view])
  /** 오른쪽 기록 표: 볼 판, 고른 상대(또는 상대 미정만), 기록 거르기(학생·승패·기간) */
  const { studentsByKey } = useApp()
  const fights = useMemo(
    () =>
      filterBattles(
        seasonFights.filter(
          (b) =>
            (view === 'all' || b.left.role === view) &&
            (detail ? byBattle.get(b.id)?.id === detail.opponent.id : !onlyUnlinked || (!byBattle.has(b.id) && !pendingIds.has(b.id) && !excludedIds.has(b.id))),
        ),
        filter,
        studentsByKey,
      ),
    [seasonFights, view, detail, onlyUnlinked, byBattle, pendingIds, excludedIds, filter, studentsByKey],
  )
  /** 기록 거르기 전의 수 (거른 결과가 없을 때 안내) */
  const fightsBeforeFilter = useMemo(
    () =>
      battleFilterActive(filter)
        ? seasonFights.filter(
            (b) =>
              (view === 'all' || b.left.role === view) &&
              (detail ? byBattle.get(b.id)?.id === detail.opponent.id : !onlyUnlinked || (!byBattle.has(b.id) && !pendingIds.has(b.id) && !excludedIds.has(b.id))),
          ).length
        : fights.length,
    [filter, seasonFights, view, detail, onlyUnlinked, byBattle, pendingIds, excludedIds, fights.length],
  )
  // 상대 목록 나눠 보기: 찾기·정렬·볼 판이 바뀌면 1쪽. 고른 상대가 다른 쪽에 있으면 그 쪽으로 옮긴다
  const oppPaged = usePagination(rows, TABLE_PAGE, `${query}|${sort}|${view}`, `defense:${activeSeasonId}:opp-page`)
  // 따로 스크롤하는 두 창의 위치도 시즌마다 기억한다
  const listScroll = useScrollMemory(`defense:${activeSeasonId}:list-scroll`)
  const recordsScroll = useScrollMemory(`defense:${activeSeasonId}:${layout}:records-scroll`)
  const lastSelected = useRef(selected)
  useEffect(() => {
    // 고른 상대가 바뀔 때만 (화면에 다시 들어올 때나 사용자가 쪽을 넘길 때는 옮기지 않는다)
    if (lastSelected.current === selected) return
    lastSelected.current = selected
    const at = selected ? rows.findIndex((r) => r.opponent.id === selected) : -1
    if (at >= 0 && pageOf(at, TABLE_PAGE) !== oppPaged.page) oppPaged.setPage(pageOf(at, TABLE_PAGE))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])
  const select = (id: string | null) => {
    setSelected(id)
    if (id) {
      setOnlyUnlinked(false)
      revealRecords()
    }
  }
  // 고른 상대를 풀면 그 상대의 행으로 포커스를 돌린다 (행이 검색에서 빠졌으면 검색칸으로, 전투 장부에서는 상대 선택 상자로)
  const clearSelection = () => {
    const id = selected
    setSelected(null)
    requestAnimationFrame(() => {
      if (layout === 'ledger') return document.getElementById('opp-filter')?.focus()
      const row = id ? document.querySelector<HTMLButtonElement>(`.opp-list-pane .row-button[data-opponent="${id}"]`) : null
      ;(row ?? document.getElementById('opp-search'))?.focus()
    })
  }
  // 고른 상대가 지금 검색·보기 조건에 없으면 요약 위에 알린다 (다른 상대를 대신 고르지 않는다)
  const filteredOut = !!detail && !rows.some((r) => r.opponent.id === detail.opponent.id)

  const link = async (battleId: string, opponentId: string | null) => {
    setBusy(battleId)
    try {
      setOpponents(await window.api.linkBattle(battleId, opponentId))
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }

  if (!activeSeasonId) {
    return (
      <EmptyState icon={<Users size={40} />} title="请选择赛季">
        对手会按赛季（分组）分别记录。
      </EmptyState>
    )
  }

  const opponentCell = (b: BattleRecord) => {
    if (byBattle.has(b.id)) return <OpponentCell battle={b} />
    if (pendingIds.has(b.id))
      return (
        <span className="opponent-tag warn" title="这是关联对手后又迁移到其他赛季的战斗，请通过上方通知确认。">
          需要确认
        </span>
      )
    // 미정이거나 익명이라 뺀 전투: 그 칸에서 바로 고른다
    return (
      <OpponentPicker
        seasonId={activeSeasonId}
        value={excludedIds.has(b.id) ? EXCLUDED : null}
        disabled={busy === b.id}
        onChange={(id) => void link(b.id, id)}
        label={`${shortDateTime(battleTime(b))} 战斗的对手`}
        hideLabel
      />
    )
  }

  const pendingNotice = seasonPending.length > 0 && (
    <div className="notice warn pending-notice" role="status">
          <TriangleAlert size={14} aria-hidden />
          <div>
            <p>关联对手后又把战斗迁移到了其他赛季。请解除关联，或前往战斗所在的赛季修改记录。</p>
            <ul className="pending-list">
              {seasonPending.map((p) => (
                <li key={p.battle.id}>
                  <span className="num">{timeLabel(p.battle)}</span>
                  <span>
                    {p.opponent.name} · 战斗属于 <strong>{seasonName(p.battle.seasonId)}</strong>，对手属于 <strong>{seasonName(p.opponent.seasonId)}</strong>
                  </span>
                  <Team teamKey={compositionKey(p.battle.right)} size={20} />
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy === p.battle.id} onClick={() => void link(p.battle.id, null)}>
                    {busy === p.battle.id && <Spinner />}
                    解除关联
                  </button>
                  {p.battle.seasonId !== activeSeasonId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActiveSeasonId(p.battle.seasonId)}>
                      前往战斗所在赛季
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
  )

  // 휴대폰: 상대 목록 → 상대 화면(A) / 상대 카드 → 타임라인(C). 상태·계산은 여기 그대로, 그리기만 DefensePhone
  if (phone)
    return (
      <>
        <VaultLockedNotice />
        <OpponentsPhone
          ctl={{
            activeSeasonId,
            summaries,
            rows,
            oppPaged,
            detail,
            fights,
            fightsBeforeFilter,
            seasonFights,
            unlinked,
            view,
            setView,
            query,
            setQuery,
            sort,
            setSort,
            filter,
            setFilter,
            onlyUnlinked,
            setOnlyUnlinked,
            select: setSelected,
            opponentName: (b) => byBattle.get(b.id)?.name ?? (excludedIds.has(b.id) ? '匿名 · 已排除' : pendingIds.has(b.id) ? '需要确认' : null),
            pickOpponent: setPicking,
            linkedOpponentId: (b) => byBattle.get(b.id)?.id ?? null,
            onEdit: (s) => setDialog(s.opponent),
            onNew: () => setDialog('new'),
            onSortImages: () => setSorting(true),
            onCounter,
            filterBar: <BattleFilterBar filter={filter} setFilter={setFilter} shown={fights.length} total={fightsBeforeFilter} />,
            picksFull: (s) => <OpponentPicks summary={s} />,
            defenseDecks: (s) => <DefenseDecks summary={s} />,
            anonNotice: (s) => (isAnonymousName(s.opponent.name) ? <AnonymousOpponentNotice summary={s} onDone={() => setSelected(null)} /> : null),
            pendingNotice,
          }}
        />
        {sorting && <OpponentSortDialog open={sorting} battles={unlinked} seasonId={activeSeasonId} onClose={closeSorting} />}
        {dialog && (
          <OpponentDialog
            opponent={dialog === 'new' ? null : dialog}
            seasonId={activeSeasonId}
            others={summaries.map((s) => s.opponent).filter((o) => dialog === 'new' || o.id !== dialog.id)}
            onClose={() => setDialog(null)}
            onDeleted={() => setSelected(null)}
            onSaved={(id) => setSelected(id)}
          />
        )}
        <OpponentPickSheet
          battle={picking}
          queue={picking && unlinked.some((b) => b.id === picking.id) ? fights.filter((b) => unlinked.some((u) => u.id === b.id)) : []}
          picker={(b) => (
            <OpponentPicker
              seasonId={activeSeasonId}
              value={byBattle.get(b.id)?.id ?? (excludedIds.has(b.id) ? EXCLUDED : null)}
              disabled={busy === b.id}
              onChange={(id) => void link(b.id, id)}
              label="对手"
              inline
            />
          )}
          onView={(b) => pickActions.view(b)}
          onMove={setPicking}
          onClose={() => setPicking(null)}
        />
        {pickActions.dialogs}
      </>
    )

  return (
    <>
      <VaultLockedNotice />
      {/* 도구 막대에는 화면 전체에 걸리는 것만 (볼 판, 오른쪽 끝에 배치). 목록에만 걸리는 찾기·정렬·새 상대는 목록 칸 머리로,
          기록에만 걸리는 상대 미정 정리와 거르기는 기록 칸 위로 (사용자 결정 2026-10-20, 시안 A) */}
      <ToolbarPortal slot={toolbar}>
        <Segmented
          label="查看场次"
          value={view}
          options={[
            { value: 'all', label: '全部' },
            { value: 'attack', label: '我方进攻', icon: <Swords size={14} aria-hidden /> },
            { value: 'defense', label: '我方防守', icon: <Shield size={14} aria-hidden /> },
          ]}
          onChange={setView}
        />
        <div className="toolbar-actions">
          <Segmented
            label="布局"
            value={layout}
            options={[
              { value: 'list', label: '对手列表', icon: <Users size={16} aria-hidden />, iconOnly: true },
              { value: 'ledger', label: '战斗台账', icon: <Table2 size={16} aria-hidden />, iconOnly: true },
            ]}
            onChange={setLayout}
          />
        </div>
      </ToolbarPortal>

      {pendingNotice}

      <div className="opp-records-wrap">
        <div className={`opp-records ${layout === 'ledger' ? 'ledger' : ''}`}>
          {layout === 'list' && (
            <section className="opp-list-pane" aria-label="对手列表">
              <div className="opp-list-card">
                <div className="list-head">
                  <div className="field list-search">
                    <label htmlFor="opp-search" className="visually-hidden">
                      查找对手
                    </label>
                    <div className="input-with-icon">
                      <Search size={16} aria-hidden />
                      <input id="opp-search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="查找对手 · 名称或备注" />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="opp-sort" className="visually-hidden">
                      排序
                    </label>
                    <select id="opp-sort" className="select" value={sort} onChange={(e) => setSort(e.target.value as OpponentSort)}>
                      <option value="recent">最近</option>
                      <option value="games">观测最多</option>
                      <option value="changes">变化最多</option>
                      <option value="name">按名称</option>
                    </select>
                  </div>
                  <button type="button" ref={newButton} className="btn btn-secondary" onClick={() => setDialog('new')}>
                    <UserPlus size={16} aria-hidden />新对手
                  </button>
                </div>
                <div className="table-wrap" ref={listScroll}>
                  <table className="data opp-table" id="opp-table">
                    <thead>
                      <tr>
                        <th className="col-name">
                          对手 <span className="num th-count">{rows.length}</span>
                        </th>
                        {view === 'all' ? (
                          <>
                            <th className="right col-num">我方进攻</th>
                            <th className="right col-num">我方防守</th>
                          </>
                        ) : (
                          <>
                            <th className="right col-num">观测</th>
                            <th className="right col-num">{view === 'attack' ? '防守编成变化' : '进攻编成变化'}</th>
                          </>
                        )}
                        <th className="col-team">{view === 'attack' ? '最近防守编成' : view === 'defense' ? '最近进攻编成' : '最近编成'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {oppPaged.rows.map((s) => {
                        const open = s.opponent.id === selected
                        return (
                          <tr key={s.opponent.id} className={open ? 'selected' : ''}>
                            <td>
                              <button
                                type="button"
                                className="row-button"
                                data-opponent={s.opponent.id}
                                aria-pressed={open}
                                onClick={() => select(open ? null : s.opponent.id)}
                              >
                                <strong className="opponent-name-inline" title={s.opponent.name}>
                                  {s.opponent.name}
                                </strong>
                                {s.opponent.note && (
                                  <span className="caption opponent-note-inline" title={s.opponent.note}>
                                    {s.opponent.note}
                                  </span>
                                )}
                              </button>
                            </td>
                            {view === 'all' ? (
                              <>
                                <td className="right num">{s.attack.games}</td>
                                <td className="right num">{s.defense.games}</td>
                              </>
                            ) : (
                              <>
                                <td className="right num">{s[view].games}</td>
                                <td className="right num">
                                  {s[view].games > 1 ? s[view].changes : '–'}
                                  {s[view].orderUncertain && s[view].games > 1 && <span className="qualifier"> 估算</span>}
                                </td>
                              </>
                            )}
                            <td>
                              <LatestTeam summary={s} view={view} />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {!rows.length && (
                    <p className="table-empty muted">
                      {summaries.length
                        ? '没有找到对手。'
                        : view !== 'all'
                          ? `${view === 'attack' ? '我方进攻过的' : '对手进攻过我的'}对局还没有关联对手。`
                           : '还没有对手。请在右侧战斗记录的对手栏中选择，或新建名称。'}
                    </p>
                  )}
                </div>
              </div>
              <Pager {...oppPaged} label="对手列表" targetId="opp-table" />
            </section>
          )}

          <section className="opp-records-pane" aria-label={detail ? `与${detail.opponent.name}的战斗` : '本赛季战斗记录'}>
            {/* 요약과 거르기는 위에 두고, 넓은 창에서는 아래 표만 칸 안에서 스크롤한다 */}
            <div className="opp-records-top">
              {detail ? (
                <OpponentSummaryCard
                  summary={detail}
                  view={view}
                  filteredOut={filteredOut}
                  onShowAll={() => {
                    setQuery('')
                    setView('all')
                    const id = detail.opponent.id
                    requestAnimationFrame(() =>
                      (document.querySelector<HTMLButtonElement>(`.opp-list-pane .row-button[data-opponent="${id}"]`) ?? document.getElementById('opp-search'))?.focus(),
                    )
                  }}
                  onEdit={() => setDialog(detail.opponent)}
                  onClose={clearSelection}
                  onLinkUnlinked={
                    unlinked.length
                      ? () => {
                          setSelected(null)
                          setOnlyUnlinked(true)
                        }
                      : null
                  }
                />
              ) : null}
              {(unlinked.length > 0 || onlyUnlinked) && (
                <div className="notice warn notice-action unlinked-bar" role="group" aria-label="未指定对手的战斗">
                  <span>
                    {unlinked.length ? (
                      <>
                        未指定对手的战斗 <strong className="num">{unlinked.length}</strong> 条
                      </>
                    ) : (
                      '没有未指定对手的战斗'
                    )}
                  </span>
                  {/* 상대를 고른 채로 누르면 고른 상대를 풀고 상대 미정 전투로 간다 */}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-pressed={onlyUnlinked && !detail}
                    onClick={() => {
                      if (detail) {
                        setSelected(null)
                        setOnlyUnlinked(true)
                      } else setOnlyUnlinked((v) => !v)
                    }}
                  >
                    仅看未定
                  </button>
                  {unlinked.some((b) => b.image) && (
                    <button type="button" ref={sortButton} className="btn btn-secondary btn-sm" onClick={() => setSorting(true)}>
                      <Images size={14} aria-hidden />
                      对照图片整理对手 <span className="num caption">{unlinked.filter((b) => b.image).length}</span>
                    </button>
                  )}
                </div>
              )}
              <BattleFilterBar
                filter={filter}
                setFilter={setFilter}
                shown={fights.length}
                total={fightsBeforeFilter}
                lead={
                  layout === 'ledger' && (
                    <>
                      <div className="field">
                        <label htmlFor="opp-filter">对手</label>
                        <select id="opp-filter" className="select ledger-opp" value={selected ?? ''} onChange={(e) => setSelected(e.target.value || null)}>
                          <option value="">全部对手</option>
                          {[...summaries].sort(byName).map((s) => (
                            <option key={s.opponent.id} value={s.opponent.id}>
                              {s.opponent.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button type="button" ref={newButton} className="btn btn-secondary btn-sm" onClick={() => setDialog('new')}>
                        <UserPlus size={14} aria-hidden />新对手
                      </button>
                    </>
                  )
                }
              />
            </div>
            {fights.length ? (
              <BattleTable
                rows={fights}
                scrollRef={recordsScroll}
                pageKey={`defense:${activeSeasonId}:fights`}
                resetKey={`${view}|${selected ?? ''}|${onlyUnlinked}|${JSON.stringify(filter)}`}
                label={detail ? `与${detail.opponent.name}的战斗` : '本赛季战斗记录'}
                portrait={28}
                firstHeader={
                  <>
                    战斗 <span className="num th-count">{fights.length}</span>
                  </>
                }
                showOpponent={!detail}
                renderOpponent={opponentCell}
                extraActions={(b) => {
                  const what = b.left.role === 'attack' ? '查找突破此防守编成的进攻编成' : '查找拦截此进攻编成的防守编成'
                  return (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label={what}
                      title={what}
                      onClick={() => onCounter(compositionKey(b.right), b.left.role === 'attack' ? 'beatDefense' : 'stopAttack', byBattle.get(b.id)?.id ?? null)}
                    >
                      <Crosshair size={16} aria-hidden />
                    </button>
                  )
                }
                }
              />
            ) : (
              <p className="caption">
                {battleFilterActive(filter) && fightsBeforeFilter > 0
                  ? '没有符合筛选条件的战斗。请更改或清除条件。'
                  : detail
                    ? '没有与该对手及条件相符的战斗。'
                    : onlyUnlinked
                      ? '没有未指定对手的战斗。'
                       : '本赛季还没有保存的战斗。请在“导入”中保存截图。'}
              </p>
            )}
          </section>
        </div>
      </div>

      {sorting && <OpponentSortDialog open={sorting} battles={unlinked} seasonId={activeSeasonId} onClose={closeSorting} />}

      {dialog && (
        <OpponentDialog
          opponent={dialog === 'new' ? null : dialog}
          seasonId={activeSeasonId}
          others={summaries.map((s) => s.opponent).filter((o) => dialog === 'new' || o.id !== dialog.id)}
          onClose={() => setDialog(null)}
          onDeleted={() => setSelected(null)}
          onSaved={(id) => setSelected(id)}
        />
      )}
    </>
  )
}

/** 목록의 "최근 편성": 보는 판의 가장 최근 상대 편성 (전체면 공·방 표시와 함께) */
function LatestTeam({ summary, view }: { summary: OpponentSummary; view: OpponentView }) {
  const o = view === 'all' ? summary.observations[0] : summary[view].observations[0]
  if (!o) return <span className="caption">暂无</span>
  return (
    <span className="latest-team">
      {view === 'all' && <span className="caption">{o.myRole === 'attack' ? '防守编成' : '进攻编成'}</span>}
      <Team teamKey={o.theirKey} size={22} />
    </span>
  )
}

/**
 * 기록 창 위의 거르기 줄: 학생(어느 편이든, 이름·별칭), 승패(내 입장), 기간(표에 보이는 날짜, 양 끝 포함).
 * 도구 막대가 이미 차 있어 기록 창 머리에 둔다. 조건이 있으면 몇 건 중 몇 건인지와 지우기를 보여 준다
 */
function BattleFilterBar({
  filter,
  setFilter,
  shown,
  total,
  lead,
}: {
  filter: BattleFilter
  setFilter: (f: BattleFilter) => void
  shown: number
  total: number
  /** 거르기 앞에 둘 것 (전투 장부의 상대 고르기·新对手) */
  lead?: ReactNode
}) {
  const active = battleFilterActive(filter)
  const set = (p: Partial<BattleFilter>) => setFilter({ ...filter, ...p })
  return (
    <div className="battle-filter" role="group" aria-label="筛选战斗记录">
      {lead}
      <div className="field toolbar-search">
        <label htmlFor="bf-student" className="visually-hidden">
          按学生筛选
        </label>
        <div className="input-with-icon">
          <Search size={16} aria-hidden />
          <input id="bf-student" className="input" value={filter.query} onChange={(e) => set({ query: e.target.value })} placeholder="按学生筛选 · 任意阵营" />
        </div>
      </div>
      <div className="field">
        <label htmlFor="bf-outcome">胜负</label>
        <select id="bf-outcome" className="select" value={filter.outcome} onChange={(e) => set({ outcome: e.target.value as BattleFilter['outcome'] })}>
          <option value="all">全部</option>
          <option value="win">我方胜利</option>
          <option value="lose">我方失败</option>
        </select>
      </div>
      <div className="field battle-filter-dates">
        <label htmlFor="bf-from">期间</label>
        <input id="bf-from" className="input" type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => set({ from: e.target.value })} aria-label="开始日期" />
        <span aria-hidden>–</span>
        <input id="bf-to" className="input" type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => set({ to: e.target.value })} aria-label="结束日期" />
      </div>
      {active && (
        <>
          <span className="status-note" role="status">
            <span className="num">{total}</span> 条中显示 <span className="num">{shown}</span> 条
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilter(EMPTY_BATTLE_FILTER)}>
            清除条件
          </button>
        </>
      )}
    </div>
  )
}

/** 고른 상대의 요약: 승패, 이 상대에게 쓸 덱(내가 공격한 판), 공덱별 내 방어 승률(상대가 나를 공격한 판). 전투 하나하나는 아래 기록 표에 */
function OpponentSummaryCard({
  summary,
  view,
  filteredOut,
  onShowAll,
  onEdit,
  onClose,
  onLinkUnlinked,
}: {
  summary: OpponentSummary
  view: OpponentView
  /** 지금 검색·보기 조건에서 빠진 상대 */
  filteredOut: boolean
  onShowAll: () => void
  onEdit: () => void
  onClose: () => void
  /** 상대를 정하지 않은 전투만 보여 주기 (연결할 전투가 있을 때) */
  onLinkUnlinked: (() => void) | null
}) {
  const { attack, defense } = summary
  const showAttack = view !== 'defense' && attack.games > 0
  const showDefense = view !== 'attack' && defense.games > 0
  return (
    <div className="card opponent-summary" aria-labelledby="opp-records-head">
      {filteredOut && (
        <div className="notice notice-action" role="status">
          <Info size={14} aria-hidden />
          <span>该对手不在当前搜索或查看条件中。</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onShowAll}>
            清除条件
          </button>
        </div>
      )}
      {isAnonymousName(summary.opponent.name) && <AnonymousOpponentNotice summary={summary} onDone={onClose} />}
      <div className="detail-head">
        <h2 id="opp-records-head">{summary.opponent.name}</h2>
        <div className="detail-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}>
            <Pencil size={14} aria-hidden />
            编辑
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={14} aria-hidden />
            查看全部战斗
          </button>
        </div>
      </div>
      {summary.opponent.note && <p className="opponent-note">{summary.opponent.note}</p>}
      <p className="evidence">
        我方进攻 <span className="num">{attack.games}</span> 次（<span className="num">{attack.wins}</span> 胜 <span className="num">{attack.games - attack.wins}</span> 负
        {attack.games > 1 && (
          <>
            ，防守编成变化 <span className="num">{attack.changes}</span> 次{attack.orderUncertain && <span className="qualifier"> 估算</span>}
          </>
        )}
        ） · 对手进攻 <span className="num">{defense.games}</span> 次（我方防守 <span className="num">{defense.wins}</span> 胜{' '}
        <span className="num">{defense.games - defense.wins}</span> 负
        {defense.games > 1 && (
          <>
            ，进攻编成变化 <span className="num">{defense.changes}</span> 次{defense.orderUncertain && <span className="qualifier"> 估算</span>}
          </>
        )}
        )
      </p>
      {summary.orderUncertain && summary.games > 1 && (
        <p className="caption">
          <span className="qualifier">顺序与变化次数为估算</span> 有部分记录不知道战斗时间（使用的是导入时间）。在下方战斗记录中修正时间后会更准确。
        </p>
      )}
      {summary.games === 0 ? (
        <div className="notice notice-action">
          <span>还没有关联到该对手的战斗。在未指定对手的战斗中于对手栏选择该对手即可关联。</span>
          {onLinkUnlinked && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onLinkUnlinked}>
              查看未定对手的战斗
            </button>
          )}
        </div>
      ) : (
        (showAttack || showDefense) && (
          <div className={`summary-sections${showAttack && showDefense ? ' both' : ''}`}>
            {showAttack && (
              <section className="summary-section" aria-label="对阵该对手可用的编成">
                <OpponentPicks summary={summary} />
              </section>
            )}
            {showDefense && <DefenseDecks summary={summary} />}
          </div>
        )
      )}
    </div>
  )
}

/** 상대가 나를 공격한 판: 상대가 쓴 공덱별 내 방어 승률 */
function DefenseDecks({ summary }: { summary: OpponentSummary }) {
  const { settings } = useApp()
  const { defense } = summary
  const decks = useMemo(() => {
    const map = new Map<string, { key: string; games: number; wins: number }>()
    for (const o of defense.observations) {
      const d = map.get(o.theirKey) ?? { key: o.theirKey, games: 0, wins: 0 }
      d.games++
      if (o.win) d.wins++
      map.set(o.theirKey, d)
    }
    return [...map.values()].sort((a, b) => b.games - a.games)
  }, [defense])
  return (
    <section className="summary-section" aria-labelledby={`${summary.opponent.id}-defense`}>
      <h3 id={`${summary.opponent.id}-defense`} className="section-title">
        <Shield size={16} aria-hidden />
        对手进攻编成 <span className="caption">对手进攻我方的对局</span>
      </h3>
      <p className="caption">对手会根据要进攻的对象（我方防守编成）选择进攻编成，因此变化次数是观测之间的差异。</p>
      <table className="data pick-decks">
        <thead>
          <tr>
            <th>对手进攻编成</th>
            <th>我方防守（胜/场）</th>
          </tr>
        </thead>
        <tbody>
          {decks.map((d) => (
            <tr key={d.key}>
              <td>
                <Team teamKey={d.key} size={20} />
              </td>
              <td className="rate-cell">
                <WinRateCell wins={d.wins} games={d.games} minGames={settings.minGames} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/**
 * 이름이 "익명"인 예전 상대(이 규칙 전에 만든 것): 여러 사람이 섞였을 수 있으니 이름을 바꾸거나,
 * 연결한 전투를 모두 "익명이라 뺌"으로 옮기고 상대를 지우게 한다
 */
function AnonymousOpponentNotice({ summary, onDone }: { summary: OpponentSummary; onDone: () => void }) {
  const { setOpponents } = useApp()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = summary.observations.map((o) => o.battle.id)
  const convert = async () => {
    setBusy(true)
    setError(null)
    try {
      if (ids.length) setOpponents(await window.api.linkBattles(ids, EXCLUDED))
      setOpponents(await window.api.deleteOpponent(summary.opponent.id))
      setConfirming(false)
      onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="notice warn anon-notice">
      <p>
        这是名字为“匿名”的对手。匿名可能混合了多个人，因此该对手的防守编成记录与推荐不太可靠。新的进攻不会关联到该对手。如果知道是谁，
        请在“编辑”中修改名称；如果不知道是谁，请把相关进攻作为匿名排除并删除该对手。
      </p>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirming(true)} disabled={busy}>
        将 {ids.length} 条战斗作为匿名排除并删除对手
      </button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title="作为匿名排除并删除对手"
        message={`将关联到该对手的 ${ids.length} 条战斗改为“排除分析”，并删除对手“${summary.opponent.name}”及其备注。战斗记录本身会保留。`}
        confirmLabel="排除并删除"
        danger
        onConfirm={() => void convert()}
        onClose={() => setConfirming(false)}
      />
    </div>
  )
}

/**
 * 이 상대에게 쓸 덱: 상대가 쓴 방덱마다(최근일수록 비중 크게) 그 방덱과 완전히 같은 방덱을 상대로 한 내 공격 기록으로 낸
 * 보수적 추천 지수 순. 이번 시즌에 근거가 없으면 모든 시즌 기록으로 (시즌마다 메타가 다를 수 있다고 알린다)
 */
function OpponentPicks({ summary }: { summary: OpponentSummary }) {
  const { battles, seasonBattles, settings } = useApp()
  const { owned } = useOwned()
  const seasonPicks = useMemo(() => picksForOpponent(summary.attack.observations, seasonBattles), [summary, seasonBattles])
  const allPicks = useMemo(() => picksForOpponent(summary.attack.observations, battles), [summary, battles])
  const seasonHas = seasonPicks.some((p) => p.coverage > 0)
  const [scope, setScope] = useState<'season' | 'all' | null>(null)
  const used = scope ?? (seasonHas ? 'season' : 'all')
  const [ownedOnly, setOwnedOnly] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const picks = (used === 'season' ? seasonPicks : allPicks).filter((p) => p.coverage > 0 || p.nearGames > 0)
  const shown = picks.filter((p) => !ownedOnly || !owned || missingStudents(p.key, owned).length === 0).slice(0, 8)
  const decks = opponentDeckWeights(summary.attack.observations)
  return (
    <section className="picks" aria-labelledby={`${summary.opponent.id}-picks`}>
      <h4 id={`${summary.opponent.id}-picks`}>对阵该对手可用的编成</h4>
      <p className="caption">
        这是根据我方进攻与该对手使用过的 ${decks.length} 种防守编成中完全相同的编成交手的记录排序得出的。排序分数按每个防守编成的获胜比例计算，场数越少权重越低，
        再按该对手使用该防守编成的比重（越近权重越大）加权求和。它不是胜率，没有交手过的防守编成按 0 计算。
        {summary.attack.orderUncertain && ' 观测顺序为估算值，因此比重也是估算值。'}
      </p>
      <div className="picks-options">
        <Segmented
          label="参考记录"
          value={used}
          options={[
            { value: 'season', label: '本赛季' },
            { value: 'all', label: '全部赛季' },
          ]}
          onChange={setScope}
        />
        <label className="check-label">
          <input type="checkbox" checked={!!owned && ownedOnly} disabled={!owned} onChange={(e) => setOwnedOnly(e.target.checked)} />
          仅已拥有学生
        </label>
      </div>
      {used === 'all' && (
        <p className="caption">
          <span className="qualifier">包含其他赛季记录</span> 不同赛季的地形与环境可能不同，未必同样有效。
        </p>
      )}
      {shown.length ? (
        <ol className="pick-list">
          {shown.map((p, rank) => {
            const isOpen = open === p.key
            const tried = p.perDeck.filter((d) => d.games > 0).length
            const panel = `pick-${summary.opponent.id}-${p.key.replace(/[^0-9a-z]/gi, '_')}`
            return (
              <li key={p.key} className="pick-item">
                <div className="pick-main">
                  <span className="pick-rank num">第 {rank + 1} 名</span>
                  <Team teamKey={p.key} size={24} />
                  <button type="button" className="btn btn-ghost btn-sm" aria-expanded={isOpen} aria-controls={panel} onClick={() => setOpen(isOpen ? null : p.key)}>
                    <ChevronDown size={14} aria-hidden className={isOpen ? 'chev open' : 'chev'} />
                    按防守编成
                  </button>
                </div>
                {/* 판단에 쓰는 점수와 근거량은 크게, 해석 보조는 작게 */}
                <div className="pick-stats">
                  {p.coverage > 0 ? (
                    <>
                      <p className="pick-score">
                        <span className="caption">排序分数</span>
                        <span>
                          <strong className="key-num">{Math.round(p.index * 100)}</strong>
                          <span className="caption">/100</span>
                        </span>
                        <span className="qualifier">非胜率</span>
                      </p>
                      <p className="evidence">
                        依据 <span className="num">{p.battles}</span> 场（<span className="num">{p.wins}</span> 胜 <span className="num">{p.battles - p.wins}</span> 负） · 已验证{' '}
                        <span className="num">{tried}</span>/<span className="num">{decks.length}</span> 种（按近期比重{' '}
                        <span className="num">{Math.round(p.coverage * 100)}%</span>)
                      </p>
                    </>
                  ) : (
                    <p className="qualifier strong">无完全相同的防守编成依据</p>
                  )}
                  {p.nearGames > 0 && (
                    <p className="evidence">
                      <span className="qualifier">参考</span> 对阵仅站位不同的防守编成 <span className="num">{p.nearWins}</span>/
                      <span className="num">{p.nearGames}</span>
                    </p>
                  )}
                </div>
                {isOpen && (
                  <table id={panel} className="data pick-decks">
                    <thead>
                      <tr>
                        <th>对手防守编成</th>
                        <th className="right">比重</th>
                        <th>使用此编成</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.perDeck.map((d) => (
                        <tr key={d.defenseKey}>
                          <td>
                            <Team teamKey={d.defenseKey} size={20} />
                          </td>
                          <td className="right num">{Math.round(d.weight * 100)}%</td>
                          <td className="rate-cell">
                            {d.games ? <WinRateCell wins={d.wins} games={d.games} minGames={settings.minGames} /> : <span className="caption">无记录</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="caption">
          {picks.length
            ? `已隐藏 ${picks.length} 个缺少已拥有学生的编成。`
            : used === 'season'
              ? '本赛季没有与对手完全相同的防守编成交手的记录。可以切换到“全部赛季”查看。'
               : '还没有与对手完全相同的防守编成交手的我方记录。'}
        </p>
      )}
    </section>
  )
}

function OpponentDialog({
  opponent,
  seasonId,
  others,
  onClose,
  onSaved,
  onDeleted,
}: {
  opponent: Opponent | null
  seasonId: string
  others: Opponent[]
  onClose: () => void
  onSaved: (id: string) => void
  onDeleted: () => void
}) {
  const { setOpponents } = useApp()
  const [name, setName] = useState(opponent?.name ?? '')
  const [note, setNote] = useState(opponent?.note ?? '')
  const [mergeInto, setMergeInto] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await f()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      const res = await window.api.saveOpponent({ id: opponent?.id, seasonId, name, note })
      setOpponents(res.file)
      onSaved(res.id)
    })
  return (
    <>
      <Dialog
        open
        title={opponent ? '编辑对手' : '新对手'}
        busy={busy}
        onClose={onClose}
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
        <fieldset className="dialog-stack" disabled={busy}>
          {error && (
            <p className="notice warn" role="alert">
              {error}
            </p>
          )}
          <div className="field">
            <label htmlFor="opp-name">名称</label>
            <input id="opp-name" className="input" value={name} maxLength={OPPONENT_LIMITS.name} onChange={(e) => setName(e.target.value)} autoFocus />
            <p className="caption">填一个自己能认出的名字即可，仅保存在本机。</p>
          </div>
          <div className="field">
            <label htmlFor="opp-note">备注</label>
            <textarea id="opp-note" className="input" rows={3} value={note} maxLength={OPPONENT_LIMITS.note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {opponent && others.length > 0 && (
            <div className="field">
              <label htmlFor="opp-merge">与同一人合并</label>
              <div className="inline-row">
                <select id="opp-merge" className="select" value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
                  <option value="">选择要合并的对手</option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!mergeInto}
                  onClick={() =>
                    void run(async () => {
                      setOpponents(await window.api.mergeOpponents(opponent.id, mergeInto))
                      onSaved(mergeInto)
                    })
                  }
                >
                  <Merge size={16} aria-hidden />
                  合并
                </button>
              </div>
              <p className="caption">将这名对手的记录与备注移到所选对手，并删除当前对手。</p>
            </div>
          )}
          {opponent && (
            <button type="button" className="btn btn-ghost danger-text align-start" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={16} aria-hidden />删除此对手
            </button>
          )}
        </fieldset>
      </Dialog>
      {opponent && (
        <ConfirmDialog
          open={confirmDelete}
          title={`要删除对手「${opponent.name}」吗？`}
          danger
          confirmLabel="删除"
          message="只会删除对手名称、备注及关联，战斗记录会保留。"
          onConfirm={() =>
            void run(async () => {
              setOpponents(await window.api.deleteOpponent(opponent.id))
              onDeleted()
            })
          }
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </>
  )
}

// ── 내 방덱을 뚫은 덱 ───────────────────────────────────
function BreakersTab() {
  const { seasonBattles, settings } = useApp()
  const phone = usePhone()
  const decks = useMemo(() => defenseDecks(seasonBattles), [seasonBattles])
  const [pick, setPick] = useState<string | null>(null)
  const deck = decks.find((d) => d.key === pick) ?? decks[0] ?? null
  const attackers = usePagination(deck?.attackers ?? [], TABLE_PAGE, deck?.key ?? '')
  if (!deck) {
    return (
      <DutyEmptyState icon={<ShieldHalf size={40} />} title="本赛季没有防守记录">
        保存防守报告后，可以查看我方各防守编成的防守胜率以及突破它们的进攻编成。
      </DutyEmptyState>
    )
  }
  // 휴대폰: 내 방덱 목록 → 상세 화면 (시안 06 B)
  if (phone) return <BreakersPhone decks={decks} />
  const lost = deck.games - deck.wins
  return (
    <div className="md-layout">
      <section className="card md-list" aria-label="我方防守编成">
        <div className="md-list-head">
          <span className="strong">
            我方防守编成 <span className="num th-count">{decks.length}</span>
          </span>
          <span className="caption">我方防守胜率</span>
        </div>
        <ul className="md-items">
          {decks.map((d) => (
            <li key={d.key}>
              <button type="button" className="md-item" aria-pressed={d.key === deck.key} aria-controls="breaker-detail" onClick={() => setPick(d.key)}>
                <Team teamKey={d.key} size={40} />
                <WinRateCell wins={d.wins} games={d.games} minGames={settings.minGames} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section id="breaker-detail" className="md-detail" aria-label="遇到此防守编成的进攻编成">
        <div className="card md-head">
          <span className="fluid-team">
            <Team teamKey={deck.key} size={56} />
          </span>
          <dl className="kpis">
            <div>
              <dt>我方防守胜率</dt>
              <dd className="num">
                {pct(deck.games ? deck.wins / deck.games : null)}{' '}
                <span className="evidence">
                  {deck.wins}/{deck.games}
                </span>
              </dd>
            </div>
            <div>
              <dt>被突破场数</dt>
              <dd className="num">{lost}</dd>
            </div>
            <div>
              <dt>遇到的进攻编成</dt>
              <dd className="num">{deck.attackers.length}</dd>
            </div>
          </dl>
        </div>
        <div className="table-wrap">
          <table className="data" id="breakers-table">
            <thead>
              <tr>
                <th>
                  进攻编成 <span className="num th-count">{deck.attackers.length}</span>
                </th>
                <th>
                  对方胜率（= 我方被突破比例）
                  <InfoTip label="对方胜率">与该防守编成交手的对局中进攻方获胜的比例。越靠上表示越容易突破此防守编成。</InfoTip>
                </th>
                <th className="right">最后</th>
              </tr>
            </thead>
            <tbody>
              {attackers.rows.map((a) => (
                <tr key={a.key}>
                  <td>
                    <Team teamKey={a.key} size={40} />
                  </td>
                  <td className="rate-cell">
                    <WinRateCell wins={a.wins} games={a.games} minGames={settings.minGames} />
                  </td>
                  <td className="right num">{shortDateTime(a.lastSeen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager {...attackers} label="进攻编成" targetId="breakers-table" />
      </section>
    </div>
  )
}
