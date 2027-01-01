// 학생 명부: 동기화(학생 목록·아이콘은 BA Plana Report 미러 → SchaleDB), 보유 학생, 즐겨찾기, 별칭, 기준 이미지 관리.
// 왼쪽은 학생 목록(즐겨찾기 별·보유 체크), 오른쪽은 고른 학생의 사전: 보유·즐겨찾기·별칭·기준 이미지와 프로필·스킬.
// 휴대폰(사용자 결정 2026-10-21, 시안 mockups/모바일 (10-21)/08 A): 목록 줄을 누르면 학생 화면(위아래로 다음 학생), 보유는 줄 끝 넓은 칸.

import { useMemo, useState } from 'react'
import { BookUser, ChevronDown, ChevronUp, Crosshair, RefreshCw, RotateCcw, Search, Trash2, X, Zap } from 'lucide-react'
import type { RosterStudent } from '../../../shared/types'
import { matchesStudentQuery } from '../../../shared/studentSearch'
import { dataUrl } from '../../../preload/api'
import { useApp } from '../lib/store'
import { shortDateTime } from '../lib/format'
import { useMediaQuery } from '../lib/layout'
import { EmptyState, InfoTip, Pager, Spinner, StudentIcon } from '../components/ui'
import { ARMOR_LABEL, ARMOR_TONE, BULLET_LABEL, BULLET_TONE, POSITION_LABEL, ROLE_LABEL, SCHOOL_LABEL, WEAPON_LABEL, label } from '../../../shared/profile'
import { usePhone } from '../lib/phone'
import { useBackLayer } from '../lib/backLayers'
import { TABLE_PAGE, usePagination } from '../lib/pagination'
import { SubHead, useSubScreenScroll } from '../components/PhoneParts'
import { useFavorites, useOwned, usedByMe } from '../lib/owned'
import { FavoriteStar } from '../components/Favorite'
import { ProfileSummary, StudentProfile, TypeChip } from '../components/StudentProfile'
import { AliasChips } from '../components/AliasChips'

type SquadFilter = 'all' | 'striker' | 'special'
type OwnedFilter = 'all' | 'owned' | 'missing'
const SQUAD_LABEL: Record<SquadFilter, string> = { all: '全部', striker: 'STRIKER', special: 'SPECIAL' }
const schoolOf = (s: RosterStudent) => {
  const school = s.forms?.[0]?.school ?? null
  return school ? label(SCHOOL_LABEL, school) : null
}

/**
 * 별칭 편집. 고치지 않은 학생은 관리자 기본 별칭(프리셋)을 흐리게 보여 주고, 고치면 그 목록이 내 별칭이 된다.
 * 고친 학생은 기본 별칭으로 되돌릴 수 있다
 */
function AliasEditor({
  student,
  preset,
  onSave,
  onReset,
}: {
  student: RosterStudent
  preset: string[]
  onSave: (aliases: string[]) => Promise<void>
  onReset: () => Promise<void>
}) {
  const inherited = student.aliasesOwn === false
  // 내 목록이면 프리셋과 같아도 되돌릴 수 있다(앞으로 프리셋이 바뀌면 따라가게). 프리셋이 없으면 "모두 지우기"가 되므로 보이지 않는다
  const canReset = !inherited && preset.length > 0
  return (
    <div className="alias-editor">
      {inherited && student.aliases.length > 0 && (
        <span className="alias-origin caption" title="这是管理员设置的默认别名；修改后会使用你自己的别名。">
          默认
        </span>
      )}
      <AliasChips id={student.key} name={student.name} aliases={student.aliases} muted={inherited} onSave={onSave} />
      {canReset && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void onReset()}
          aria-label={`将${student.name}的别名恢复为默认值`}
          title={`默认别名：${preset.join('、')}`}
        >
          <RotateCcw size={12} aria-hidden />
          恢复默认
        </button>
      )}
    </div>
  )
}

/** 상세가 두 칸(프로필 왼쪽 · 보유·별칭 오른쪽)이 되는 폭. app.css의 .roster-detail 규칙과 같은 값 */
const ROSTER_WIDE = '(min-width: 1600px)'

export function RosterPage() {
  const { roster, refreshRoster, aliasPresets, notify, settings, rosterSync, syncRoster, battles } = useApp()
  const { running: syncing, progress } = rosterSync
  const [query, setQuery] = useState('')
  const [squad, setSquad] = useState<SquadFilter>('all')
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter>('all')
  const { owned, toggle } = useOwned()
  const { favorites, toggle: toggleFavorite } = useFavorites()
  // 내 기록에서 내 편으로 쓴 학생: 저장할 때 자동으로 보유가 되고, 기록에 남아 있는 동안은 해제할 수 없다
  const used = useMemo(() => new Set(usedByMe(battles)), [battles])
  const [pick, setPick] = useState<string | null>(null)
  const wide = useMediaQuery(ROSTER_WIDE)

  // 화면의 명부는 프리셋을 합친 것이라, 저장한 뒤에는 저장된 원본을 다시 읽는다
  const saveAliases = async (key: string, aliases: string[]) => {
    try {
      await window.api.updateStudent(key, aliases)
      await refreshRoster()
    } catch (e) {
      notify((e as Error).message, 'error')
    }
  }
  const resetAliases = async (key: string) => {
    try {
      await window.api.resetStudentAliases(key)
      await refreshRoster()
    } catch (e) {
      notify((e as Error).message, 'error')
    }
  }

  const rows = useMemo(() => {
    return roster.students.filter(
      (s) =>
        (squad === 'all' || s.squad === squad) &&
        (ownedFilter === 'all' || (ownedFilter === 'owned') === (used.has(s.key) || !!owned?.has(s.key))) &&
        matchesStudentQuery(s, query),
    )
  }, [roster, query, squad, ownedFilter, owned, used])
  // 고른 학생이 없거나 걸러졌으면 맨 위 학생
  const sel = rows.find((s) => s.key === pick) ?? rows[0] ?? null
  // 휴대폰: 줄을 누르면 학생 화면 (PC에서 고른 학생과 따로, 뒤로가기로 목록의 보던 자리로)
  const phone = usePhone()
  const [phonePick, setPhonePick] = useState<string | null>(null)
  const [profileOpen, setProfileOpen] = useState<'info' | 'skills' | null>(null)
  const phoneIndex = phone && phonePick ? rows.findIndex((s) => s.key === phonePick) : -1
  const phoneSel = phoneIndex >= 0 ? rows[phoneIndex] : null
  useBackLayer(!!phoneSel, () => setPhonePick(null))
  useSubScreenScroll(phoneSel ? 'student' : null)
  const paged = usePagination(rows, TABLE_PAGE, `${query}|${squad}|${ownedFilter}`, 'roster:phone-page')
  const isOwned = (s: RosterStudent) => used.has(s.key) || !!owned?.has(s.key)
  const counts = useMemo(
    () => ({
      all: roster.students.length,
      striker: roster.students.filter((s) => s.squad === 'striker').length,
      special: roster.students.filter((s) => s.squad === 'special').length,
      owned: roster.students.filter((s) => used.has(s.key) || !!owned?.has(s.key)).length,
    }),
    [roster, owned, used],
  )
  const profile = sel && (
    <section className="card roster-profile" aria-label="档案 · 技能">
      <StudentProfile key={sel.key} student={sel} />
    </section>
  )

  // 동기화 상태와 버튼 (도구 막대 오른쪽 끝). 출처·시각 전체는 마우스를 올리면 보인다
  const syncActions = (
    <>
      {syncing && progress && progress.total > 0 ? (
        <span className="status-note num" role="status">
          图标 {progress.done}/{progress.total}
        </span>
      ) : (
        <span
          className="status-note"
          title={
            roster.syncedAt
              ? `上次同步 ${new Date(roster.syncedAt).toLocaleString('zh-CN')} · 数据来源 SchaleDB${roster.source === 'mirror' ? '（经由 BA Plana Report 镜像）' : roster.source === 'schaledb' ? '（直连）' : ''} · 识别范围：${settings.server === 'jp' ? '日服' : '国际服（含韩服）'}已实装的学生`
              : undefined
          }
        >
          {roster.syncedAt ? `${shortDateTime(roster.syncedAt)} 同步` : '尚未同步'}
        </span>
      )}
      <button type="button" className="btn btn-primary btn-sm" onClick={() => void syncRoster()} disabled={syncing}>
        {syncing ? <Spinner /> : <RefreshCw size={14} aria-hidden />}
        同步学生名册
      </button>
    </>
  )
  // 보유 체크: 내 기록에 나온 학생은 자동 보유라 해제할 수 없다
  const ownedInput = (s: RosterStudent) => (
    <input
      type="checkbox"
      className="owned-check"
      checked={used.has(s.key) || !!owned?.has(s.key)}
      disabled={used.has(s.key)}
      onChange={() => toggle(s.key)}
      aria-label={used.has(s.key) ? `${s.name} 已拥有（出现在我的记录中）` : `${s.name} 已拥有`}
    />
  )
  /** 기준 이미지 (지우기 버튼과 함께). overlay: 휴대폰은 이미지 위 오른쪽 위에 작은 × */
  const refsOf = (s: RosterStudent, overlay = false) =>
    s.refs.length ? (
      <ul className="ref-grid">
        {s.refs.map((rel) => (
          <li key={rel}>
            <img src={dataUrl(rel)} width={64} height={64} alt={`${s.name} 基准图像`} />
            <button
              type="button"
              className={overlay ? 'ref-del' : 'btn btn-ghost btn-icon btn-sm danger-text'}
              aria-label="删除该基准图像"
              onClick={async () => {
                try {
                  await window.api.removeStudentRef(s.key, rel)
                  await refreshRoster()
                } catch (e) {
                  notify((e as Error).message, 'error')
                }
              }}
            >
              {overlay ? <X size={12} strokeWidth={3} aria-hidden /> : <Trash2 size={14} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <span className="caption">在导入页面手动选择该学生后，其头像会保留为基准图像。</span>
    )
  const ownedBox = (s: RosterStudent) => (
    <label className="owned-hit" title={used.has(s.key) ? '出现在我的记录中，视为已拥有' : '已拥有'}>
      {ownedInput(s)}
    </label>
  )

  // ── 휴대폰 (시안 08 A) ──
  if (phone && roster.students.length) {
    if (phoneSel) {
      const s = phoneSel
      const mine = used.has(s.key)
      const form = s.forms?.[0] ?? null
      return (
        <div className="page">
          <h1 className="visually-hidden">学生名册</h1>
          <div className="pscreen psub">
            <SubHead
              title="学生信息"
              sub={
                <>
                  共 <span className="num">{rows.length}</span> 人中的第 <span className="num">{phoneIndex + 1}</span> 位
                </>
              }
              onBack={() => setPhonePick(null)}
              action={
                <span className="psub-nav">
                  <button type="button" className="btn btn-ghost btn-icon" aria-label="上一名学生" disabled={phoneIndex <= 0} onClick={() => setPhonePick(rows[phoneIndex - 1].key)}>
                    <ChevronUp size={20} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label="下一名学生"
                    disabled={phoneIndex >= rows.length - 1}
                    onClick={() => setPhonePick(rows[phoneIndex + 1].key)}
                  >
                    <ChevronDown size={20} aria-hidden />
                  </button>
                </span>
              }
            />
            <section className="proster-hero" aria-label={s.name}>
              <StudentIcon student={s} size={96} />
              <div className="proster-hero-text">
                <h3>{s.name}</h3>
                <p className="proster-hero-line">
                  <span className={`badge ${s.squad === 'striker' ? 'badge-striker' : 'badge-special'}`}>{s.squad === 'striker' ? 'STRIKER' : 'SPECIAL'}</span>
                  <span>{[schoolOf(s), form?.role ? label(ROLE_LABEL, form.role) : null, form?.position ? label(POSITION_LABEL, form.position) : null].filter(Boolean).join(' · ')}</span>
                </p>
                {form && (
                  <p className="proster-types">
                    <span className="ptype">
                      <TypeChip text={`进攻 ${label(BULLET_LABEL, form.bullet)}`} tone={form.bullet ? BULLET_TONE[form.bullet] : undefined} />
                    </span>
                    <span className="ptype">
                      <TypeChip text={`防守 ${label(ARMOR_LABEL, form.armor)}`} tone={form.armor ? ARMOR_TONE[form.armor] : undefined} />
                    </span>
                  </p>
                )}
                {!s.released.global && <span className="caption">{s.released.jp ? '仅日服实装' : '尚未实装'}</span>}
              </div>
            </section>
            <section className="card">
              <label className="pfilter-line">
                <span className="pfilter-line-text">
                  <span className="pfilter-label">已拥有</span>
                  <span className="caption">{mine ? '出现在我的记录中，视为已拥有' : '用于编成匹配的“仅显示用已拥有学生能组成的编成”'}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="pswitch"
                  checked={isOwned(s)}
                  disabled={mine}
                  onChange={() => toggle(s.key)}
                  aria-label={mine ? `${s.name} 已拥有（出现在我的记录中）` : `${s.name} 已拥有`}
                />
              </label>
              <label className="pfilter-line">
                <span className="pfilter-line-text">
                  <span className="pfilter-label">收藏</span>
                  <span className="caption">设置了收藏学生时，值日会从收藏学生中抽取</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="pswitch"
                  checked={!!favorites?.has(s.key)}
                  onChange={() => toggleFavorite(s.key)}
                  aria-label={`${s.name} 收藏`}
                />
              </label>
            </section>
            <section className="proster-sec" aria-labelledby="proster-alias">
              <h3 id="proster-alias">
                别名 <span className="caption">用于查找学生</span>
              </h3>
              <AliasEditor student={s} preset={aliasPresets?.presets[s.key] ?? []} onSave={(a) => saveAliases(s.key, a)} onReset={() => resetAliases(s.key)} />
            </section>
            <section className="proster-sec" aria-labelledby="proster-refs">
              <h3 id="proster-refs">
                基准图像 <span className="num">{s.refs.length}</span>
              </h3>
              <div className="proster-refs">
                {refsOf(s, true)}
                {s.refs.length > 0 && <span className="caption">这是在导入页面手动选择的头像，识别时会一并比对。</span>}
              </div>
            </section>
            {/* 전투 정보 · 스킬: 요약 한 줄로 접어 두고 누르면 펼친다 */}
            <div className="card proster-folds">
              {(
                [
                  {
                    id: 'info' as const,
                    icon: <Crosshair size={18} aria-hidden />,
                    title: '战斗信息',
                    sub: form
                      ? [
                          form.weapon ? `${form.weapon} ${WEAPON_LABEL[form.weapon] ?? ''}`.trim() : null,
                          form.range ? `射程 ${form.range}` : null,
                          form.cover === null ? null : form.cover ? '可用掩体' : '不可用掩体',
                          '地形适应性',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : '同步名册后显示',
                  },
                  { id: 'skills' as const, icon: <Zap size={18} aria-hidden />, title: '技能', sub: 'EX · 普通 · 强化 · 辅助' },
                ]
              ).map((f) => (
                <section key={f.id} className="proster-fold">
                  <button type="button" className="proster-fold-head" aria-expanded={profileOpen === f.id} onClick={() => setProfileOpen(profileOpen === f.id ? null : f.id)}>
                    <span className="padmin-icon" aria-hidden>
                      {f.icon}
                    </span>
                    <span className="proster-fold-text">
                      <strong>{f.title}</strong>
                      <span className="caption">{f.sub}</span>
                    </span>
                    <ChevronDown size={16} aria-hidden className={profileOpen === f.id ? 'chev open' : 'chev'} />
                  </button>
                  {profileOpen === f.id && (
                    <div className="pfold-body">
                      <StudentProfile key={`${s.key}-${f.id}`} student={s} part={f.id} />
                    </div>
                  )}
                </section>
              ))}
            </div>
          </div>
        </div>
      )
    }
    return (
      <div className="page">
        <h1 className="visually-hidden">学生名册</h1>
        <div className="pscreen">
          <div className="input-with-icon">
            <Search size={16} aria-hidden />
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="查找学生 · 名字或别名" aria-label="查找学生" />
          </div>
          <div className="chips-row" role="group" aria-label="筛选">
            {(Object.keys(SQUAD_LABEL) as SquadFilter[]).map((v) => (
              <button key={v} type="button" className={`chip-btn ${squad === v ? 'active' : ''}`} aria-pressed={squad === v} onClick={() => setSquad(v)}>
                {SQUAD_LABEL[v]} <span className="num chip-count">{counts[v]}</span>
              </button>
            ))}
            <span className="chips-sep" aria-hidden />
            <button
              type="button"
              className={`chip-btn ${ownedFilter === 'owned' ? 'active' : ''}`}
              aria-pressed={ownedFilter === 'owned'}
              onClick={() => setOwnedFilter(ownedFilter === 'owned' ? 'all' : 'owned')}
            >
              已拥有 <span className="num chip-count">{counts.owned}</span>
            </button>
            <button
              type="button"
              className={`chip-btn ${ownedFilter === 'missing' ? 'active' : ''}`}
              aria-pressed={ownedFilter === 'missing'}
              onClick={() => setOwnedFilter(ownedFilter === 'missing' ? 'all' : 'missing')}
            >
              未拥有 <span className="num chip-count">{counts.all - counts.owned}</span>
            </button>
          </div>
          <div className="psec-head">
            <h2>
              学生 <span className="num">{rows.length}</span>
            </h2>
            <span className="caption">
              已拥有 <span className="num">{counts.owned}</span>
              <InfoTip label="已拥有">
                点击行末勾选框可切换是否拥有。在我方记录中使用过的学生，保存时会自动标记为已拥有（浅色勾选）。编成匹配中可只显示用已拥有学生能组成的编成。
              </InfoTip>
            </span>
            <span className="proster-sync">
              {syncing && progress && progress.total > 0 ? (
                <span className="caption num" role="status">
                  图标 {progress.done}/{progress.total}
                </span>
              ) : (
                <span className="caption">{roster.syncedAt ? shortDateTime(roster.syncedAt) : '未同步'}</span>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void syncRoster()} disabled={syncing}>
                {syncing ? <Spinner /> : <RefreshCw size={14} aria-hidden />}
                同步
              </button>
            </span>
          </div>
          {rows.length ? (
            <ul className="card prows" id="roster-phone" aria-label="学生列表">
              {paged.rows.map((s) => (
                <li key={s.key} className="proster">
                  <button type="button" className="proster-main" onClick={() => setPhonePick(s.key)}>
                    <StudentIcon student={s} size={40} />
                    <span className="proster-text">
                      <strong>
                        {s.name}
                        {!s.released.global && <span className="badge badge-neutral">{s.released.jp ? '仅日服' : '未实装'}</span>}
                      </strong>
                      <span className="caption">
                        <span className={`slot-name ${s.squad}`}>{s.squad === 'striker' ? 'STRIKER' : 'SPECIAL'}</span>
                        {used.has(s.key) ? ' · 记录中自动视为拥有' : schoolOf(s) ? ` · ${schoolOf(s)}` : ''}
                      </span>
                    </span>
                  </button>
                  <label className="proster-own" title={used.has(s.key) ? '出现在我的记录中，视为已拥有' : '已拥有'}>
                    {ownedInput(s)}
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="caption">没有符合条件的学生。</p>
          )}
          <Pager {...paged} label="学生" targetId="roster-phone" />
        </div>
      </div>
    )
  }

  return (
    <div className="page fill">
      <h1 className="visually-hidden">学生名册</h1>
      {!roster.students.length ? (
        <>
          <div className="toolbar">
            <div className="toolbar-actions">{syncActions}</div>
          </div>
          <EmptyState icon={<BookUser size={40} />} title="学生名册为空">
            需要先获取学生列表和图标（SchaleDB 数据），才能识别截图中的头像。请点击上方的“同步”按钮。
          </EmptyState>
        </>
      ) : (
        <>
          <div className="toolbar">
            <div className="field toolbar-search">
              <label htmlFor="roster-search" className="visually-hidden">
                查找学生
              </label>
              <div className="input-with-icon">
                <Search size={16} aria-hidden />
                <input id="roster-search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="查找学生 · 名字或别名" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="roster-squad">类型</label>
              <select id="roster-squad" className="select" value={squad} onChange={(e) => setSquad(e.target.value as SquadFilter)}>
                <option value="all">全部</option>
                <option value="striker">STRIKER</option>
                <option value="special">SPECIAL</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="roster-owned">拥有情况</label>
              <select id="roster-owned" className="select" value={ownedFilter} onChange={(e) => setOwnedFilter(e.target.value as OwnedFilter)}>
                <option value="all">全部</option>
                <option value="owned">已拥有</option>
                <option value="missing">未拥有</option>
              </select>
            </div>
            <div className="toolbar-actions">{syncActions}</div>
          </div>
          <div className="md-layout slim">
            <section className="card md-list" aria-label="学生列表">
              <div className="md-list-head">
                <span className="strong">
                  学生 <span className="num th-count">{rows.length}</span>
                </span>
                <span className="caption">
                  已拥有 <span className="num">{owned?.size ?? 0}</span> · 收藏 <span className="num">{favorites?.size ?? 0}</span>
                  <InfoTip label="已拥有 · 收藏">
                    在我的记录中作为我方使用过的学生，保存时会自动标记为已拥有（浅色勾选）。“对战分析”的编成匹配可以只显示用已拥有学生能组成的编成。
                    点击星标收藏学生后，值日会从收藏的学生中抽取。
                  </InfoTip>
                </span>
              </div>
              <ul className="md-items">
                {rows.map((s) => (
                  <li key={s.key} className="roster-item">
                    <button type="button" className="md-item compact" aria-pressed={s.key === sel?.key} aria-controls="roster-detail" onClick={() => setPick(s.key)}>
                      <span className="student-chip">
                        <StudentIcon student={s} size={32} />
                        <span className="student-chip-name">{s.name}</span>
                      </span>
                      {!s.released.global && <span className="badge badge-neutral">{s.released.jp ? '仅日服' : '未实装'}</span>}
                    </button>
                    <FavoriteStar student={s} on={!!favorites?.has(s.key)} onToggle={() => toggleFavorite(s.key)} />
                    {ownedBox(s)}
                  </li>
                ))}
              </ul>
              {!rows.length && <p className="caption md-empty">没有符合条件的学生。</p>}
            </section>
            {sel && (
              <div id="roster-detail" className="md-detail roster-detail" aria-label={`${sel.name} 图鉴`}>
                {wide && profile}
                <section className="card roster-manage" aria-label="已拥有 · 别名 · 基准图像">
                  <div className="roster-manage-head">
                    <span className="roster-manage-marks">
                      <label className="check" title={used.has(sel.key) ? '出现在我的记录中，视为已拥有' : undefined}>
                        {ownedInput(sel)}
                        已拥有{used.has(sel.key) && <span className="caption">（出现在我的记录中）</span>}
                      </label>
                      <label className="check" title="设置了收藏学生时，值日会从收藏学生中抽取">
                        <input type="checkbox" checked={!!favorites?.has(sel.key)} onChange={() => toggleFavorite(sel.key)} />
                        收藏
                      </label>
                    </span>
                    <span className="caption">
                      {sel.squad === 'striker' ? 'STRIKER' : 'SPECIAL'} · {sel.released.global ? '国际服已实装' : sel.released.jp ? '仅日服实装' : '未实装'}
                      {sel.ids.length > 1 && <> · 已合并 {sel.ids.length} 种形态</>}
                    </span>
                  </div>
                  <ProfileSummary student={sel} />
                  <div className="stack-tight">
                    <h3>别名</h3>
                    <AliasEditor student={sel} preset={aliasPresets?.presets[sel.key] ?? []} onSave={(a) => saveAliases(sel.key, a)} onReset={() => resetAliases(sel.key)} />
                    <span className="caption">别名仅用于查找学生。</span>
                  </div>
                  <div className="stack-tight">
                    <h3>
                      基准图像 <span className="num th-count">{sel.refs.length}</span>
                    </h3>
                    {refsOf(sel)}
                  </div>
                </section>
                {!wide && profile}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
