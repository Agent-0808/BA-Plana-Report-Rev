// 조합 통계: 스트라이커 4명은 순서까지, 스페셜 2명은 순서 없이 같은 조합으로 묶는다.
// 보기는 둘: 표(세 승률을 한 줄에서 비교)와 카드(편성을 크게 보고 알아보기). 고른 보기는 이 기기에 기억한다.
// 휴대폰(사용자 결정 2026-10-21, 시안 mockups/모바일 (10-21)/02 A): 순위 목록 하나. 위의 进攻·防守·전체 스위치가 역할 거르기와
// 크게 볼 승률을 함께 정하고, 나머지 조건은 칩 한 줄 → 필터·정렬 시트. 줄을 누르면 그 자리에서 세 승률·기대 설명·근거 전투.

import { Fragment, useId, useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, FileSpreadsheet, Layers, LayoutGrid, Search, Shield, SlidersHorizontal, Swords, Table2, X } from 'lucide-react'
import { EXPECT_SOLID, SIDE_LABEL, SIDE_RATE_HINT, compositionKey, compositionStats, expectedGap, expectedLevel, sidesOf, winRate, type CompositionStats, type ExpectedWL, type SideFilter, type WinLoss } from '../../../shared/stats'
import { normalizeName } from '../../../shared/fuzzy'
import { useApp } from '../lib/store'
import { pct, shortDateTime } from '../lib/format'
import { useViewMode } from '../lib/viewMode'
import { Dialog, ExpectedLegend, ExpectedRate, InfoTip, NumberStepper, Pager, Segmented, SortHeader, TeamNames, TeamStrip, WinRateCell, type SortDir } from '../components/ui'
import { usePageState } from '../lib/pageState'
import { CARD_PAGE, PHONE_PAGE, TABLE_PAGE, usePagination } from '../lib/pagination'
import { usePhone } from '../lib/phone'
import { StatsShareSwitch, canShare } from '../components/StatsShare'
import { exportMyCompositions } from '../lib/exportTables'
import { EvidenceButton } from '../components/Evidence'
import type { BattleRecord } from '../../../shared/types'
import { DutyEmptyState } from '../components/Duty'

/** 고른 편에 이 조합이 나온 전투 (조합 통계가 센 전투). 함수는 (편, 조합)마다 하나로 (근거 목록 메모이즈가 매번 다시 돌지 않게) */
const compositionMatchers = new Map<string, (b: BattleRecord) => boolean>()
const hasComposition = (key: string, sides: SideFilter) => {
  let f = compositionMatchers.get(`${sides}:${key}`)
  if (!f) {
    f = (b: BattleRecord) => sidesOf(b, sides).some((s) => compositionKey(s) === key)
    compositionMatchers.set(`${sides}:${key}`, f)
  }
  return f
}
const SIDE_FILE: Record<SideFilter, string> = { both: '', mine: '-我方', theirs: '-对手' }


type SortKey = 'attackRate' | 'attackGames' | 'defenseRate' | 'defenseGames' | 'totalRate' | 'totalGames' | 'lastSeen' | 'attackGap' | 'defenseGap' | 'totalGap'
type RoleFilter = 'all' | 'attack' | 'defense'
const VIEWS = ['table', 'cards'] as const
/** 도구 막대의 정렬 (모두 큰 값부터). 카드 보기에는 머리글이 없고, 기대 대비는 표 머리글에도 없어 여기서 고른다 */
const SORTS: Array<{ value: SortKey; label: string }> = [
  { value: 'totalGames', label: '场数最多' },
  { value: 'totalRate', label: '总胜率最高' },
  { value: 'attackRate', label: '进攻胜率最高' },
  { value: 'defenseRate', label: '防守胜率最高' },
  { value: 'totalGap', label: '总预期差最大' },
  { value: 'attackGap', label: '进攻预期差最大' },
  { value: 'defenseGap', label: '防守预期差最大' },
  { value: 'lastSeen', label: '最近出现' },
]

/** 휴대폰 정렬: 네 가지 × 위의 역할 스위치 (PC의 정렬 키로 바꿔 같은 상태를 쓴다) */
type SortKind = 'games' | 'rate' | 'gap' | 'recent'
const KIND_LABEL: Record<SortKind, string> = { games: '场数最多', rate: '胜率最高', gap: '超出预期最多', recent: '最近出现' }
const KIND_SHORT: Record<SortKind, string> = { games: '场数', rate: '胜率', gap: '预期差', recent: '最近' }
const sortKind = (k: SortKey): SortKind => (k === 'lastSeen' ? 'recent' : k.endsWith('Gap') ? 'gap' : k.endsWith('Rate') ? 'rate' : 'games')
const roleKey = (role: RoleFilter) => (role === 'all' ? 'total' : role)
const sortKeyFor = (kind: SortKind, role: RoleFilter): SortKey =>
  kind === 'recent' ? 'lastSeen' : (`${roleKey(role)}${kind === 'games' ? 'Games' : kind === 'rate' ? 'Rate' : 'Gap'}` as SortKey)
const ROLE_RATE: Record<RoleFilter, string> = { attack: '进攻胜率', defense: '防守胜率', all: '总胜率' }
/** 목록 머리의 한 줄 설명 (누구 입장의 승률인지) */
const SIDE_CAP: Record<SideFilter, string> = { both: '该编成所在阵营获胜的比例', mine: '我方使用时我方获胜的比例', theirs: '对手使用时对手获胜的比例' }

/** 기대 대비 정렬값: 근거가 충분한 조합이 먼저, 근거가 적은 조합, 셀 수 없는 조합 순. 같은 단계 안에서는 판당 차이 */
const gapSort = (e: ExpectedWL, minGames: number): number => {
  const level = expectedLevel(e, minGames)
  return level === 'none' ? -10 : (expectedGap(e) ?? 0) - (level === 'weak' ? 4 : 0)
}

const sortValue = (c: CompositionStats, k: SortKey, minGames: number): number | string => {
  switch (k) {
    case 'attackRate':
      return winRate(c.attack) ?? -1
    case 'attackGames':
      return c.attack.games
    case 'defenseRate':
      return winRate(c.defense) ?? -1
    case 'defenseGames':
      return c.defense.games
    case 'totalRate':
      return winRate(c.total) ?? -1
    case 'totalGames':
      return c.total.games
    case 'lastSeen':
      return c.lastSeen
    case 'attackGap':
      return gapSort(c.expected.attack, minGames)
    case 'defenseGap':
      return gapSort(c.expected.defense, minGames)
    case 'totalGap':
      return gapSort(c.expected.total, minGames)
  }
}

export function CompositionsPage() {
  const { seasonBattles, settings, saveSettings, studentsByKey, activeSeason, cloud } = useApp()
  // 화면을 오가도 기억한다 (펼친 조합·쪽은 시즌마다, lib/pageState.ts)
  const [sortKey, setSortKey] = usePageState<SortKey>('comp:sort', 'totalGames')
  const [dir, setDir] = usePageState<SortDir>('comp:dir', 'desc')
  const [query, setQuery] = usePageState('comp:query', '')
  const [role, setRole] = usePageState<RoleFilter>('comp:role', 'all')
  const [sides, setSides] = usePageState<SideFilter>('comp:sides', 'both')
  const [hideLow, setHideLow] = usePageState('comp:hide-low', false)
  const [expanded, setExpanded] = usePageState<string | null>(`comp:${activeSeason?.id ?? ''}:expanded`, null)
  const [view, setView] = useViewMode('compositions', VIEWS)
  const phone = usePhone()
  const [filterOpen, setFilterOpen] = useState(false)

  const stats = useMemo(() => compositionStats(seasonBattles, sides), [seasonBattles, sides])

  /** 역할 말고 다른 조건(학생 찾기·표본 숨기기)까지 거른 조합 (휴대폰 역할 스위치의 칸 숫자도 여기서) */
  const matched = useMemo(() => {
    const q = normalizeName(query.trim())
    const containsStudent = (c: CompositionStats) =>
      !q ||
      [...c.strikers, ...c.specials].some((k) => {
        const s = studentsByKey.get(k)
        return s && [s.name, ...s.aliases].some((n) => normalizeName(n).includes(q))
      })
    return stats.filter(containsStudent).filter((c) => !hideLow || c.total.games >= settings.minGames)
  }, [stats, query, hideLow, settings.minGames, studentsByKey])
  const roleCounts = useMemo(
    () => ({ all: matched.length, attack: matched.filter((c) => c.attack.games > 0).length, defense: matched.filter((c) => c.defense.games > 0).length }),
    [matched],
  )

  const rows = useMemo(() => {
    return matched
      .filter((c) => (role === 'all' ? true : c[role].games > 0))
      .sort((a, b) => {
        const x = sortValue(a, sortKey, settings.minGames)
        const y = sortValue(b, sortKey, settings.minGames)
        const cmp = x < y ? -1 : x > y ? 1 : b.total.games - a.total.games
        // 같은 값이면 조합 키로 (쪽을 넘겨도 순서가 흔들리지 않게)
        return (dir === 'asc' ? cmp : -cmp) || a.key.localeCompare(b.key)
      })
  }, [matched, role, settings.minGames, sortKey, dir])
  // 나눠 보기: 조건·정렬·보기가 바뀌면 1쪽 (조합을 고치거나 지울 때는 그대로). 휴대폰은 한 쪽을 짧게
  const paged = usePagination(
    rows,
    phone ? PHONE_PAGE : view === 'cards' ? CARD_PAGE : TABLE_PAGE,
    `${query}|${role}|${sides}|${hideLow}|${settings.minGames}|${sortKey}|${dir}|${phone ? 'phone' : view}`,
    `comp:${activeSeason?.id ?? ''}:page`,
  )

  const rateHint = (
    <>
      <p>{SIDE_RATE_HINT[sides]}.</p>
      <p>
        <strong>预期</strong>：胜率下方一行
      </p>
      <ExpectedLegend />
    </>
  )

  const onSort = (k: SortKey) => {
    if (k === sortKey) setDir(dir === 'asc' ? 'desc' : 'asc')
    else {
      setSortKey(k)
      setDir('desc')
    }
  }

  if (!seasonBattles.length) {
    return (
      <DutyEmptyState icon={<Layers size={40} />} title={`${activeSeason?.name ?? '本赛季'}还没有记录`}>
        在“导入”页面保存战斗报告截图后，各编成的胜率会汇总到这里。
      </DutyEmptyState>
    )
  }

  const exportCsv = () => exportMyCompositions(rows, studentsByKey, `${activeSeason?.name ?? '赛季'}${SIDE_FILE[sides]}`)

  // ── 휴대폰 (시안 02 A) ──
  if (phone) {
    const kind = sortKind(sortKey)
    const pickRole = (next: RoleFilter) => {
      setRole(next)
      setSortKey(sortKeyFor(kind, next))
      setDir('desc')
    }
    const pickKind = (next: SortKind) => {
      setSortKey(sortKeyFor(next, role))
      setDir('desc')
    }
    const changed = sides !== 'both' || hideLow || query.trim() !== ''
    const reset = () => {
      setSides('both')
      setHideLow(false)
      setQuery('')
      pickKind('games')
    }
    const first = paged.page * paged.size
    return (
      <div className="page">
        <h1 className="visually-hidden">编成统计</h1>
        <div className="pscreen">
          <div className="pmetric">
            <Segmented
              label="角色（主要查看的胜率）"
              value={role}
              options={[
                { value: 'attack', label: '进攻', icon: <Swords size={14} aria-hidden />, count: roleCounts.attack },
                { value: 'defense', label: '防守', icon: <Shield size={14} aria-hidden />, count: roleCounts.defense },
                { value: 'all', label: '全部', count: roleCounts.all },
              ]}
              onChange={pickRole}
            />
          </div>
          <div className="chips-row" role="group" aria-label="条件（点击筛选并排序）">
            <button type="button" className={`chip-btn ${changed ? 'active' : ''}`} onClick={() => setFilterOpen(true)}>
              <SlidersHorizontal size={14} aria-hidden />
              筛选
            </button>
            <button type="button" className="chip-btn" onClick={() => setFilterOpen(true)}>
              阵营 <strong>{SIDE_LABEL[sides]}</strong>
              <ChevronDown size={14} aria-hidden />
            </button>
            <button type="button" className="chip-btn" onClick={() => setFilterOpen(true)}>
              最少 <strong className="num">{settings.minGames} 场</strong>
              <ChevronDown size={14} aria-hidden />
            </button>
            <button type="button" className="chip-btn" onClick={() => setFilterOpen(true)}>
              排序 <strong>{KIND_SHORT[kind]}</strong>
              <ChevronDown size={14} aria-hidden />
            </button>
            {query.trim() ? (
              <button type="button" className="chip-btn active" aria-label={`清除学生筛选「${query.trim()}」`} onClick={() => setQuery('')}>
                <Search size={14} aria-hidden />
                {query.trim()}
                <X size={14} aria-hidden />
              </button>
            ) : (
              <button type="button" className="chip-btn" onClick={() => setFilterOpen(true)}>
                <Search size={14} aria-hidden />
                按学生查找
              </button>
            )}
          </div>
          <p className="pcomp-cap caption">
            <span>
              <strong>{ROLE_RATE[role]}</strong> · {SIDE_CAP[sides]}
            </span>
            <span>总场数</span>
          </p>
          {rows.length ? (
            <ol className="card prows pcomps" id="comp-phone" aria-label={`共 ${rows.length} 个编成，${KIND_LABEL[kind]}`}>
              {paged.rows.map((c, i) => (
                <li key={c.key}>
                  <PhoneCompRow
                    c={c}
                    rank={first + i + 1}
                    role={role}
                    sides={sides}
                    minGames={settings.minGames}
                    open={expanded === c.key}
                    onToggle={() => setExpanded(expanded === c.key ? null : c.key)}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="caption">没有符合条件的编成。</p>
          )}
          <Pager {...paged} label="编成" targetId="comp-phone" />
        </div>

        <Dialog
          open={filterOpen}
          title="筛选与排序"
          onClose={() => setFilterOpen(false)}
          headerAction={
            <button type="button" className="btn btn-ghost btn-sm psheet-reset" onClick={reset} disabled={!changed && kind === 'games'}>
              重置
            </button>
          }
          footer={
            <>
              <button type="button" className="btn btn-secondary" disabled={!rows.length} aria-label="导出为 CSV" onClick={exportCsv}>
                <FileSpreadsheet size={16} aria-hidden />
                CSV
              </button>
              <button type="button" className="btn btn-primary pfilter-go" onClick={() => setFilterOpen(false)}>
                查看 <span className="num">{rows.length}</span> 个编成
              </button>
            </>
          }
        >
          <div className="pfilter-form">
            <div className="input-with-icon">
              <Search size={16} aria-hidden />
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="按学生查找 · 名字或别名" aria-label="按学生查找" />
            </div>
            <div className="pfilter-field">
              <span className="pfilter-label">阵营</span>
              <Segmented
                label="阵营"
                value={sides}
                options={(Object.keys(SIDE_LABEL) as SideFilter[]).map((s) => ({ value: s, label: SIDE_LABEL[s] }))}
                onChange={setSides}
              />
              <p className="caption">{SIDE_RATE_HINT[sides]}.</p>
            </div>
            <div className="pfilter-line">
              <span className="pfilter-line-text">
                <label className="pfilter-label" htmlFor="comp-min-phone">
                  最少场数
                </label>
                <span className="caption">低于该场数会标注“偏少” · 全站通用</span>
              </span>
              <NumberStepper id="comp-min-phone" label="最少场数" value={settings.minGames} min={1} max={99} onChange={(minGames) => void saveSettings({ ...settings, minGames })} />
            </div>
            <label className="pfilter-line">
              <span className="pfilter-line-text">
                <span className="pfilter-label">隐藏样本较少的编成</span>
                <span className="caption">总场数少于最少场数的编成</span>
              </span>
              <input type="checkbox" className="pswitch" role="switch" checked={hideLow} onChange={(e) => setHideLow(e.target.checked)} />
            </label>
            <div className="pfilter-field">
              <span className="pfilter-label">
                排序 <span className="caption">按上方选择的{ROLE_RATE[role].replace('胜率', '')} · 从高到低</span>
              </span>
              <div className="pchoices grid" role="radiogroup" aria-label="排序">
                {(Object.keys(KIND_LABEL) as SortKind[]).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k} className={`pchoice ${kind === k ? 'active' : ''}`} onClick={() => pickKind(k)}>
                    {kind === k && <Check size={14} aria-hidden />}
                    {KIND_LABEL[k]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Dialog>
      </div>
    )
  }

  return (
    <div className="page fill">
      {/* 화면 이름은 왼쪽 메뉴가 알려 주므로 제목은 화면 낭독기에만 (도구 막대 한 줄로 높이를 아낀다) */}
      <h1 className="visually-hidden">编成统计</h1>
      <div className="toolbar">
        <Segmented
          label="视图"
          value={view}
          options={[
            { value: 'table', label: '表格', icon: <Table2 size={14} aria-hidden /> },
            { value: 'cards', label: '卡片', icon: <LayoutGrid size={14} aria-hidden /> },
          ]}
          onChange={setView}
        />
        <div className="field toolbar-search">
          <label htmlFor="comp-search" className="visually-hidden">
            按学生查找
          </label>
          <div className="input-with-icon">
            <Search size={16} aria-hidden />
            <input id="comp-search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="按学生查找 · 名字或别名" />
          </div>
        </div>
        <div className="field">
          <label htmlFor="comp-role">角色</label>
          <select id="comp-role" className="select" value={role} onChange={(e) => setRole(e.target.value as RoleFilter)}>
            <option value="all">全部</option>
            <option value="attack">作为进攻使用的编成</option>
            <option value="defense">作为防守使用的编成</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="comp-sides">阵营</label>
          <select id="comp-sides" className="select" value={sides} onChange={(e) => setSides(e.target.value as SideFilter)}>
            {(Object.keys(SIDE_LABEL) as SideFilter[]).map((s) => (
              <option key={s} value={s}>
                {SIDE_LABEL[s]}
              </option>
            ))}
          </select>
          <InfoTip label="阵营">每场战斗都有我方和对手两方。可选择统计双方、我方或对手哪一方的编成。</InfoTip>
        </div>
        <div className="field">
          <label htmlFor="comp-min">最少场数</label>
          <NumberStepper id="comp-min" label="最少场数" value={settings.minGames} min={1} max={99} onChange={(minGames) => void saveSettings({ ...settings, minGames })} />
        </div>
        <label className="check">
          <input type="checkbox" checked={hideLow} onChange={(e) => setHideLow(e.target.checked)} />
          隐藏样本较少的编成
        </label>
        <div className="field">
          <label htmlFor="comp-sort">排序</label>
          <select
            id="comp-sort"
            className="select"
            value={sortKey}
            onChange={(e) => {
              setSortKey(e.target.value as SortKey)
              setDir('desc')
            }}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="toolbar-actions">
          {view === 'cards' && (
            <>
              <span className="status-note">编成 {rows.length}</span>
              <InfoTip label="胜率与预期">{rateHint}</InfoTip>
            </>
          )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!rows.length}
              aria-label="导出为 CSV"
              onClick={exportCsv}
            >
              <FileSpreadsheet size={14} aria-hidden />
              <span>
              导出 <span className="label-long">CSV</span>
            </span>
            </button>
            {canShare(!!cloud?.user, cloud?.status, activeSeason) && <StatsShareSwitch season={activeSeason} />}
        </div>
      </div>

      {view === 'cards' ? (
        <>
          <CompositionCards rows={paged.rows} minGames={settings.minGames} sides={sides} />
          <Pager {...paged} label="编成" targetId="comp-cards" />
        </>
      ) : (
        <div className="table-wrap">
          <table className="data" id="comp-table">
            <thead>
              <tr>
                <th>
                  编成 <span className="num th-count">{rows.length}</span> <span className="caption">STRIKER 1→4 · SPECIAL</span>
                  <InfoTip label="编成">
                    每场战斗会记录 1 个进攻编成和 1 个防守编成。STRIKER 4 人按站位顺序区分，SPECIAL 2 人不计顺序、视为同一编成。
                  </InfoTip>
                </th>
                <SortHeader label="进攻胜率" sortKey="attackRate" current={sortKey} dir={dir} onSort={onSort} hint={rateHint} />
                <SortHeader label="防守胜率" sortKey="defenseRate" current={sortKey} dir={dir} onSort={onSort} hint={rateHint} />
                <SortHeader label="总胜率" sortKey="totalRate" current={sortKey} dir={dir} onSort={onSort} hint={rateHint} />
                <SortHeader label="场数" sortKey="totalGames" current={sortKey} dir={dir} onSort={onSort} right />
                <SortHeader label="最近" sortKey="lastSeen" current={sortKey} dir={dir} onSort={onSort} right />
              </tr>
            </thead>
            <tbody>
              {paged.rows.map((c) => {
                const low = c.total.games < settings.minGames
                const open = expanded === c.key
                return (
                  <Fragment key={c.key}>
                    <tr className={low ? 'dim' : ''}>
                      <td>
                        {/* 버튼 이름은 안의 조합 이름(화면 낭독기용 글자)으로 정해지고, 펼침 상태는 aria-expanded가 알린다 */}
                        <button
                          type="button"
                          className="comp-toggle"
                          aria-expanded={open}
                          onClick={() => setExpanded(open ? null : c.key)}
                        >
                          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                          <TeamStrip strikers={c.strikers} specials={c.specials} size={32} />
                        </button>
                        {low && <span className="badge badge-neutral low-badge">样本不足</span>}
                      </td>
                      <td className="rate-cell">
                        <WinRateCell wins={c.attack.wins} games={c.attack.games} minGames={settings.minGames} />
                        <ExpectedRate e={c.expected.attack} games={c.attack.games} minGames={settings.minGames} />
                      </td>
                      <td className="rate-cell">
                        <WinRateCell wins={c.defense.wins} games={c.defense.games} minGames={settings.minGames} />
                        <ExpectedRate e={c.expected.defense} games={c.defense.games} minGames={settings.minGames} />
                      </td>
                      <td className="rate-cell">
                        <WinRateCell wins={c.total.wins} games={c.total.games} minGames={settings.minGames} />
                        <ExpectedRate e={c.expected.total} games={c.total.games} minGames={settings.minGames} />
                      </td>
                      <td className="right num">{c.total.games}</td>
                      <td className="right num caption">{shortDateTime(c.lastSeen)}</td>
                    </tr>
                    {open && (
                      <tr className="detail-row">
                        <td colSpan={6}>
                          <div className="detail-row-body">
                            <TeamNames strikers={c.strikers} specials={c.specials} />
                            <EvidenceButton title="该编成" match={hasComposition(c.key, sides)} />
                          </div>
                          <ExpectedNote c={c} minGames={settings.minGames} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {!rows.length && <p className="table-empty muted">没有符合条件的编成。</p>}
        </div>
      )}
      {view !== 'cards' && <Pager {...paged} label="编成" targetId="comp-table" />}
    </div>
  )
}

/** 휴대폰 조합 줄: 1행 순위·편성, 2행 고른 역할의 큰 승률·승/판·기대·전체 판수. 줄 어디를 눌러도 그 자리에서 펼친다
 * (버튼은 편성만 감싸 이름을 짧게, 덮개(::after)가 줄 전체를 누를 자리로) */
function PhoneCompRow({
  c,
  rank,
  role,
  sides,
  minGames,
  open,
  onToggle,
}: {
  c: CompositionStats
  rank: number
  role: RoleFilter
  sides: SideFilter
  minGames: number
  open: boolean
  onToggle: () => void
}) {
  const { studentsByKey } = useApp()
  const detailId = useId()
  const name = (k: string | null) => (k && k !== '-' ? (studentsByKey.get(k)?.name ?? '未知') : '空位')
  const r = roleKey(role)
  const wl = c[r]
  const few = wl.games > 0 && wl.games < minGames
  return (
    <div className={`pcomp ${open ? 'open' : ''} ${c.total.games < minGames ? 'dim' : ''}`}>
      <div className="pcomp-head">
        <span className="pcomp-rank num" aria-hidden>
          {rank}
        </span>
        <button type="button" className="pcomp-toggle" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={onToggle}>
          <span className="visually-hidden">第 {rank} 名 </span>
          <span className="fluid-team">
            <TeamStrip strikers={c.strikers} specials={c.specials} size={40} />
          </span>
        </button>
        <ChevronDown size={18} aria-hidden className={`pcomp-chev ${open ? 'open' : ''}`} />
        <div className="pcomp-nums">
          <span className="pcomp-rate num">{pct(winRate(wl))}</span>
          <span className="pcomp-ev num">
            {wl.wins}/{wl.games}
          </span>
          {few && <span className="badge badge-warning">偏少</span>}
          <ExpectedRate e={c.expected[r]} games={wl.games} minGames={minGames} />
          <span className="pcomp-games num">{c.total.games} 场</span>
        </div>
      </div>
      {open && (
        <div className="pcomp-detail" id={detailId}>
          <p className="pcomp-names caption">
            <span className="visually-hidden">STRIKER </span>
            {c.strikers.map(name).join(' · ')}
            <span className="pcomp-names-rule" aria-hidden>
              |
            </span>
            <span className="visually-hidden">SPECIAL </span>
            {c.specials.map(name).join(' · ')}
          </p>
          <dl className="pcomp-roles">
            <RoleCell role="attack" wl={c.attack} e={c.expected.attack} minGames={minGames} />
            <RoleCell role="defense" wl={c.defense} e={c.expected.defense} minGames={minGames} />
            <RoleCell role="total" wl={c.total} e={c.expected.total} minGames={minGames} />
          </dl>
          <ExpectedSentence wl={wl} e={c.expected[r]} minGames={minGames} />
          <EvidenceButton title="该编成" match={hasComposition(c.key, sides)} count={c.total.games} block />
        </div>
      )}
    </div>
  )
}

/** 펼친 줄의 역할 한 칸: 배지 · 승률 · 승/판 · 기대 (근거가 적으면 "적음") */
function RoleCell({ role, wl, e, minGames }: { role: 'attack' | 'defense' | 'total'; wl: WinLoss; e: ExpectedWL; minGames: number }) {
  const level = expectedLevel(e, minGames)
  const gap = e.games ? Math.round(((e.wins - e.expected) / e.games) * 100) : 0
  const gapText = `${gap > 0 ? '+' : gap < 0 ? '−' : '±'}${Math.abs(gap)}%p`
  return (
    <div>
      <dt>
        {role === 'attack' ? (
          <span className="badge badge-attack">
            <Swords size={12} aria-hidden />
            进攻
          </span>
        ) : role === 'defense' ? (
          <span className="badge badge-defense">
            <Shield size={12} aria-hidden />
            防守
          </span>
        ) : (
          <span className="badge badge-neutral">全部</span>
        )}
      </dt>
      <dd className="pcomp-role-v num">{wl.games ? pct(winRate(wl)) : '–'}</dd>
      <dd className="pcomp-role-ev num">
        {wl.games ? `${wl.wins}/${wl.games}` : '0 场'}
        {wl.games > 0 && wl.games < minGames && <span className="pcomp-few"> · 偏少</span>}
      </dd>
      {wl.games > 0 && level !== 'none' && (
        <dd className="pcomp-role-exp num">
          预期 {Math.round((e.expected / e.games) * 100)}%
          <br />
          <span className={level === 'weak' ? 'weak' : gap > 0 ? 'up' : gap < 0 ? 'down' : ''}>{level === 'weak' ? `(${gapText})` : gapText}</span>
        </dd>
      )}
    </div>
  )
}

/** 펼친 줄의 기대 설명: 고른 역할의 숫자로 한 문단 (시안 02 A ④) */
function ExpectedSentence({ wl, e, minGames }: { wl: WinLoss; e: ExpectedWL; minGames: number }) {
  const level = expectedLevel(e, minGames)
  if (!wl.games) return null
  if (level === 'none')
    return (
      <p className="pcomp-explain">
        该编成遇到过的对手本赛季没有其他编成遇到过，或编成中有空位，因此无法计算预期胜率。{' '}
        <span className="caption">如果其他对局中也遇到过这些对手，就可以计算。</span>
      </p>
    )
  const expected = Math.round((e.expected / e.games) * 100)
  const gap = Math.round(((e.wins - e.expected) / e.games) * 100)
  return (
    <p className="pcomp-explain">
      预期 {expected}% 是指该编成遇到过的对手本赛季被<strong>其他编成</strong>遇到时，其他编成的获胜比例。实际胜率为 {pct(e.wins / e.games)}，面对相同对手时相比其他编成{' '}
      <strong>{gap === 0 ? '表现相当。' : `${Math.abs(gap)}%p ${gap > 0 ? '更高' : '更低'}。`}</strong>{' '}
      <span className="caption">
        计算时不包含该编成自身的对局，场数较少的对手会略微向平均值调整。
        {e.games < wl.games && ` 仅对可计算预期胜率的 ${e.games}/${wl.games} 场进行了比较。`}
        {level === 'weak' && ` 对手在其他对局中的样本较少，仅供参考。`}
      </span>
    </p>
  )
}

/** 카드 보기: 편성을 카드 폭만큼 크게, 그 아래 进攻·防守·전체 승률 (4열까지) */
function CompositionCards({ rows, minGames, sides }: { rows: CompositionStats[]; minGames: number; sides: SideFilter }) {
  if (!rows.length) return <p className="table-empty muted">没有符合条件的编成。</p>
  return (
    <ul className="card-gallery" aria-label="编成" id="comp-cards">
      {rows.map((c) => (
        <li key={c.key} className={`comp-card ${c.total.games < minGames ? 'dim' : ''}`}>
          <div className="fluid-team">
            <TeamStrip strikers={c.strikers} specials={c.specials} />
          </div>
          <dl className="comp-card-rates">
            <dt>
              <span className="badge badge-attack">
                <Swords size={12} aria-hidden />
                进攻
              </span>
            </dt>
            <dd>
              <WinRateCell wins={c.attack.wins} games={c.attack.games} minGames={minGames} />
              <ExpectedRate e={c.expected.attack} games={c.attack.games} minGames={minGames} />
            </dd>
            <dt>
              <span className="badge badge-defense">
                <Shield size={12} aria-hidden />
                防守
              </span>
            </dt>
            <dd>
              <WinRateCell wins={c.defense.wins} games={c.defense.games} minGames={minGames} />
              <ExpectedRate e={c.expected.defense} games={c.defense.games} minGames={minGames} />
            </dd>
            <dt>
              <span className="badge badge-neutral">全部</span>
            </dt>
            <dd>
              <WinRateCell wins={c.total.wins} games={c.total.games} minGames={minGames} />
              <ExpectedRate e={c.expected.total} games={c.total.games} minGames={minGames} />
            </dd>
          </dl>
          <div className="comp-card-foot">
            <span className="caption num">
              {c.total.games} 场 · 最近 {shortDateTime(c.lastSeen)}
            </span>
            <EvidenceButton title="该编成" match={hasComposition(c.key, sides)} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** 펼친 조합 아래: 기대 승률을 어떻게 셌는지, 셀 수 없었던 판과 근거가 적은지 */
function ExpectedNote({ c, minGames }: { c: CompositionStats; minGames: number }) {
  const roles = [
    ['attack', '进攻'],
    ['defense', '防守'],
  ] as const
  const missing = roles.filter(([r]) => c[r].games > c.expected[r].games).map(([r, name]) => `${name} ${c[r].games} 场中的 ${c[r].games - c.expected[r].games} 场`)
  const weak = roles.filter(([r]) => expectedLevel(c.expected[r], minGames) === 'weak').map(([, name]) => name)
  return (
    <p className="caption expected-note">
      预期胜率是指该编成遇到过的对手本赛季被其他编成遇到时，其他编成的获胜比例。计算时不包含该编成自身的对局，场数较少的对手会略微向平均值调整。高于预期时，表示面对相同对手时比其他编成表现更好；低于预期则更差。
      {missing.length > 0 && ` 在其他对局中没有遇到过这些对手，或编成中有空位的对局（${missing.join('、')}）无法计算预期，已从差值计算中排除。`}
      {weak.length > 0 &&
        ` ${weak.join('、')}方面，在其他对局中遇到这些对手 ${EXPECT_SOLID} 次以上的场数少于最少场数（${minGames}），因此差值以括号显示，并在按预期差排序时排在后面。`}
    </p>
  )
}
