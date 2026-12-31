// 앱 전체 상태: 명부·시즌·기록·설정과 현재 시즌 탭. 데이터는 메인 프로세스(웹은 브라우저 안의 코어)가 소유하고 여기서는 받아서 보여 준다.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { platform } from '@platform'
import { clearPageState } from './pageState'
import type { BattleRecord, Roster, RosterStudent, Season, Settings } from '../../../shared/types'
import { bumpDataVersion, currentDataVersion, type AliasPresetsCache, type AppInfo, type CloudState, type OfficialSeasonCache } from '../../../preload/api'
import { effectiveAliases, ownsAliases } from '../../../shared/roster'
import { APP_CONFIG } from '../../../shared/config'
import { historicalSeasonName, orphanSeasonIds } from '../../../shared/seasonMigration'
import { candidateSpecs, loadCandidates } from './recognizer'
import { applyTheme, watchSystemTheme } from './theme'
import { DEFAULT_THEME } from '../../../shared/theme'
import { emptyOpponents, type OpponentsFile } from '../../../shared/opponents'
import { emptySquads, type SquadsFile } from '../../../shared/squads'
import { emptyBondLog, type BondLog } from '../../../shared/bondLog'
import { forgetBondCredits, onBondGrant } from './bond'

export type ToastKind = 'info' | 'success' | 'error'
/** 이긴 판 저장 알림의 학생 카드 (lib/victory.ts) */
export interface VictoryToast {
  /** 그림을 쓸 SchaleDB Id */
  id: number
  name: string
  club: string | null
  line: string
  /** 전신 일러스트를 받아 뒀는가 (없으면 학생 아이콘) */
  portrait: boolean
  /** 띄운 시각: 대화상자를 열고 닫아 카드가 다시 그려져도 사라질 때가 늦어지지 않게 */
  at: number
  /** 인연 랭크가 올라 띄운 카드 (승리 대신 인연 대사, src/shared/bondRank.ts) */
  bondUp?: { from: number; to: number }
  /** 띄운 때의 데이터 판: 그사이 백업을 복원했으면 받아 둔 그림이 사라졌을 수 있어 아이콘으로 */
  dataVersion?: number
}
export interface Toast {
  id: number
  kind: ToastKind
  text: string
  victory?: VictoryToast
}

export interface CandidateState {
  /** 인식 Worker에 올라간 학생 수 */
  loaded: number
  /** 아이콘을 하나도 읽지 못한 학생 이름 */
  missing: string[]
  loading: boolean
  /** 후보를 올리다 실패했을 때 */
  error: string | null
}

/** 화면의 시즌 탭 하나 (로컬 시즌: 이름·만든 시각·기록 수만 있다) */
export interface SeasonView {
  id: string
  name: string
  createdAt?: string
  /** 이 시즌에 저장한 이 기기의 기록 수 */
  count: number
}

export interface RosterSync {
  running: boolean
  progress: { done: number; total: number } | null
}

interface AppState {
  ready: boolean
  /** 처음 불러오기에 실패했을 때의 이유. 있으면 화면 대신 다시 시도 안내를 보여 준다 */
  loadError: string | null
  info: AppInfo | null
  settings: Settings
  /**
   * 화면용 명부: aliases는 실제 별칭(고쳤으면 내 목록, 아니면 관리자 프리셋), aliasesOwn은 항상 채워져 있다.
   * 인식(OCR 이름 맞추기)에는 aliasesOwn일 때의 별칭만 쓴다
   */
  roster: Roster
  /** 받아 둔 관리자 별칭 프리셋 */
  aliasPresets: AliasPresetsCache | null
  /** 상대 기록 (이 기기에만) */
  opponents: OpponentsFile
  /** 상대 기록을 고친 뒤 돌려받은 값으로 바꾼다 */
  setOpponents(f: OpponentsFile): void
  /** 내 부대 (매치업 찾기 프리셋). 파일을 못 읽으면 squadsError에 이유 */
  squads: SquadsFile
  squadsError: string | null
  /** 부대를 고친 뒤 돌려받은 값으로 바꾼다 */
  setSquads(f: SquadsFile): void
  /** 인연 기록 (당번 근무·말 걸기·선물·생일 축하). 더할 때는 lib/bond.ts grantBond */
  bondLog: BondLog
  /** 별칭 프리셋을 서버에서 다시 받는다. 실패하면 이유 */
  refreshAliasPresets(fresh?: boolean): Promise<string | null>
  studentsByKey: Map<string, RosterStudent>
  /** 시즌 탭: 로컬 시즌 전부 (최신순) */
  seasons: SeasonView[]
  /** 로컬 모드에는 공식 시즌 목록이 없다 (숨긴 관리·공유 화면이 참조하므로 자리만 둔다: 항상 null) */
  official: OfficialSeasonCache | null
  officialError: string | null
  refreshOfficial(fresh?: boolean): Promise<string | null>
  battles: BattleRecord[]
  activeSeasonId: string | null
  activeSeason: SeasonView | null
  seasonBattles: BattleRecord[]
  candidates: CandidateState
  rosterSync: RosterSync
  /** Discord 로그인·서버 동기화 상태 (웹, 데스크톱 앱) */
  cloud: CloudState | null
  toasts: Toast[]
  setActiveSeasonId(id: string): void
  /** 새 로컬 시즌을 만들고 그 시즌으로 옮긴다. 실패하면 null (이유는 알림) */
  createSeason(name: string): Promise<Season | null>
  /** 로컬 시즌 이름 바꾸기. 성공하면 true */
  renameSeason(id: string, name: string): Promise<boolean>
  /** 로컬 시즌과 그 기록을 지운다. 성공하면 true */
  deleteSeason(id: string): Promise<boolean>
  /** 처음 불러오기를 다시 한다 (실패 화면, 백업 복원 뒤) */
  reload(): Promise<void>
  /**
   * 데이터가 통째로 바뀐다고 알린다 (백업 복원 직전·직후). 진행 중인 일괄 저장은 이 값이 바뀌면 멈춘다.
   * 같은 경로의 이미지도 내용이 바뀌므로 이미지 주소 버전도 올린다
   */
  invalidateData(): void
  /** 지금 데이터 세대. 오래 걸리는 작업이 시작할 때 값을 기억해 두고 바뀌었는지 본다 */
  dataEpoch(): number
  refreshData(): Promise<void>
  refreshRoster(): Promise<void>
  refreshInfo(): Promise<void>
  /** 저장된 명부(내 별칭 원본)로 바꾼다 (updateStudent 등이 돌려준 값) */
  setRoster(r: Roster): void
  /** 학생 명부 동기화. 어느 화면에서 눌러도 같은 진행 상태를 쓴다 */
  syncRoster(): Promise<void>
  saveSettings(next: Settings): Promise<void>
  /** 저장된 설정의 보유 학생·즐겨찾기 칸으로 바꾼다 (updateStudentKeys가 돌려준 값. 다른 칸은 화면에서 고치는 중일 수 있어 그대로) */
  applyStudentKeys(saved: Settings, field: 'owned' | 'favorites'): void
  notify(text: string, kind?: ToastKind): void
  /** 이긴 판 저장 알림: 학생 카드 + 저장 결과 (스스로 사라지는 시간은 카드가 정한다) */
  notifyVictory(text: string, victory: Omit<VictoryToast, 'at'>): void
  dismissToast(id: number): void
}

const Ctx = createContext<AppState | null>(null)

const SEASON_KEY = 'ba.activeSeason'
const readActive = () => {
  try {
    return localStorage.getItem(SEASON_KEY)
  } catch {
    return null
  }
}

const NO_CANDIDATES: CandidateState = { loaded: 0, missing: [], loading: false, error: null }

const sameList = (a: string[] | null | undefined, b: string[] | null | undefined): boolean =>
  (a ?? null) === (b ?? null) || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]))

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<Settings>({ server: 'global', minGames: 3, theme: DEFAULT_THEME })
  // 저장된 명부 원본 (내 별칭만). 화면에는 프리셋을 합친 roster(아래)를 준다
  const [rawRoster, setRoster] = useState<Roster>({ syncedAt: null, students: [] })
  const [aliasPresets, setAliasPresets] = useState<AliasPresetsCache | null>(null)
  const [opponents, setOpponents] = useState<OpponentsFile>(emptyOpponents)
  const [squads, setSquadsState] = useState<SquadsFile>(emptySquads)
  const [squadsError, setSquadsError] = useState<string | null>(null)
  /** 내 부대 다시 읽기: 못 읽으면 빈 목록과 이유 (매치업 찾기에서 알린다) */
  const loadSquads = useCallback(async () => {
    try {
      setSquadsState(await window.api.getSquads())
      setSquadsError(null)
    } catch (e) {
      setSquadsState(emptySquads())
      setSquadsError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  const setSquads = useCallback((f: SquadsFile) => {
    setSquadsState(f)
    setSquadsError(null)
  }, [])
  const [bondLog, setBondLog] = useState<BondLog>(emptyBondLog)
  /** 인연 기록 다시 읽기 (못 읽으면 빈 기록: 인연 랭크는 전투만으로) */
  const loadBondLog = useCallback(async () => setBondLog(await window.api.getBondLog().catch(() => emptyBondLog())), [])
  // 어디서 더했든 돌려받은 기록으로 (인연 랭크 업 카드는 lib/victory.ts useBondUpCards)
  useEffect(() => onBondGrant((e) => setBondLog(e.log)), [])
  const [localSeasons, setSeasons] = useState<Season[]>([])
  const [battles, setBattles] = useState<BattleRecord[]>([])
  const [activeSeasonId, setActive] = useState<string | null>(readActive())
  const [candidates, setCandidates] = useState<CandidateState>(NO_CANDIDATES)
  const [rosterSync, setRosterSync] = useState<RosterSync>({ running: false, progress: null })
  const [cloud, setCloud] = useState<CloudState | null>(null)
  const lastNotice = useRef(0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastId = useRef(1)
  const syncing = useRef(false)
  const epoch = useRef(0)

  const notify = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = toastId.current++
    // 한꺼번에 여러 개가 뜨면 화면(특히 휴대폰)을 가리므로 최근 3개만 둔다
    setToasts((t) => [...t, { id, kind, text }].slice(-3))
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 4000)
  }, [])
  const notifyVictory = useCallback((text: string, victory: Omit<VictoryToast, 'at'>) => {
    const id = toastId.current++
    setToasts((t) => [...t, { id, kind: 'success' as const, text, victory: { ...victory, at: Date.now(), dataVersion: currentDataVersion() } }].slice(-3))
  }, [])
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  const refreshData = useCallback(async () => {
    const [d, s] = await Promise.all([window.api.getData(), window.api.getSettings()])
    setSeasons(d.seasons)
    setBattles(d.battles)
    // 전투를 저장·수정하면 내 편 학생이 보유 학생에 더해지므로 보유 학생만 맞춘다 (다른 설정은 화면에서 고치는 중일 수 있다)
    setSettings((prev) => (sameList(prev.owned, s.owned) ? prev : { ...prev, owned: s.owned }))
    // 전투를 지우거나 시즌을 지우면 상대 연결도 정리되므로 함께 다시 읽는다
    setOpponents(await window.api.getOpponents().catch(() => emptyOpponents()))
    // 다른 기기에서 받은 부대, 백업에서 되살린 부대
    await loadSquads()
    // 인연 기록도 (계정을 바꾸면 비었다가 그 계정 것으로: 오늘 당번 근무를 다시 보낼 수 있게 보낸 기억도 지운다)
    forgetBondCredits()
    await loadBondLog()
  }, [loadSquads, loadBondLog])
  const refreshRoster = useCallback(async () => setRoster(await window.api.getRoster()), [])
  const refreshInfo = useCallback(async () => setInfo(await window.api.getInfo()), [])
  const refreshAliasPresets = useCallback(async (fresh = false) => {
    const { presets, error } = await window.api.refreshAliasPresets(fresh)
    setAliasPresets(presets)
    return error
  }, [])
  const invalidateData = useCallback(() => {
    epoch.current++
    bumpDataVersion()
    forgetBondCredits()
    // 데이터가 통째로 바뀌면 화면마다 기억한 검색·선택도 버린다 (다른 계정·복원한 백업의 상대를 가리키지 않게)
    clearPageState()
  }, [])
  const dataEpoch = useCallback(() => epoch.current, [])

  // 로컬 모드에는 공식 시즌 목록 서버가 없다 (숨긴 화면 호환용 no-op)
  const refreshOfficial = useCallback(async (_fresh = false): Promise<string | null> => null, [])

  // 로컬 시즌 준비(옛 시즌 ID 마이그레이션 + 기본 시즌 생성). reload가 겹쳐도 하나만 돈다
  const seasonPrep = useRef<Promise<void> | null>(null)
  const prepareLocalSeasons = useCallback((seasons: Season[], list: BattleRecord[]) => {
    if (!seasonPrep.current) {
      const job = async () => {
        let changed = false
        // 1) 기록에만 남은 옛 시즌 ID(예전 공식 시즌 등)는 "역사 시즌 xxxxxxxx"로 옮긴다 (멱등)
        for (const oldId of orphanSeasonIds(seasons, list)) {
          const s = await window.api.createSeason(historicalSeasonName(oldId))
          await window.api.moveSeasonBattles(oldId, s.id)
          changed = true
        }
        // 2) 시즌이 하나도 없으면 기본 시즌을 만든다
        if (!seasons.length && !changed) {
          await window.api.createSeason(APP_CONFIG.defaultSeasonName)
          changed = true
        }
        if (changed) {
          const d = await window.api.getData()
          setSeasons(d.seasons)
          setBattles(d.battles)
        }
      }
      seasonPrep.current = job().finally(() => {
        seasonPrep.current = null
      })
    }
    return seasonPrep.current
  }, [])

  const reload = useCallback(async () => {
    setLoadError(null)
    try {
      await platform.init()
      const [i, s, r, d, p] = await Promise.all([
        window.api.getInfo(),
        window.api.getSettings(),
        window.api.getRoster(),
        window.api.getData(),
        window.api.getAliasPresets(),
      ])
      setInfo(i)
      // 이 기능 전의 기록(또는 복원한 기록)에서 내 편으로 쓴 학생도 보유 학생으로
      setSettings((await window.api.ownUsedStudents().catch(() => null)) ?? s)
      setRoster(r)
      setSeasons(d.seasons)
      setBattles(d.battles)
      setAliasPresets(p)
      // 상대 기록 파일이 깨졌어도 앱은 연다 (방덱 분석 화면에서 알린다)
      setOpponents(await window.api.getOpponents().catch(() => emptyOpponents()))
      await loadSquads()
      await loadBondLog()
      // 옛 시즌을 역사 시즌으로 옮기고, 시즌이 없으면 기본 시즌을 만든 뒤에 화면을 띄운다
      await prepareLocalSeasons(d.seasons, d.battles)
      setReady(true)
      // 로컬 모드에는 별칭 프리셋 서버가 없다 (저장된 값만 쓴다)
      if (!APP_CONFIG.localOnly) void refreshAliasPresets()
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }, [refreshAliasPresets, loadSquads, prepareLocalSeasons])

  // 화면용 명부: 고치지 않은 학생은 관리자 프리셋 별칭을 보여 준다 (저장·동기화에는 원본만 쓴다)
  const roster = useMemo<Roster>(
    () => ({
      ...rawRoster,
      students: rawRoster.students.map((s) => ({ ...s, aliases: effectiveAliases(s, aliasPresets?.presets), aliasesOwn: ownsAliases(s) })),
    }),
    [rawRoster, aliasPresets],
  )

  useEffect(() => {
    void reload()
  }, [reload])

  // 테마: 설정이 바뀌면 바로 적용하고, "시스템 설정 따라가기"면 Windows 테마 변화도 따라간다
  const themeRef = useRef(settings.theme)
  themeRef.current = settings.theme
  useEffect(() => {
    if (ready) applyTheme(settings.theme)
  }, [ready, settings.theme])
  useEffect(() => watchSystemTheme(() => themeRef.current), [])

  // 명부나 서버 설정이 바뀌면 인식 후보를 다시 올린다. 더 새 요청이 있으면 옛 결과는 버린다
  useEffect(() => {
    if (!ready) return
    if (!rawRoster.students.length) {
      setCandidates(NO_CANDIDATES)
      return
    }
    let cancelled = false
    setCandidates((c) => ({ ...c, loading: true, error: null }))
    loadCandidates(candidateSpecs(rawRoster, settings.server))
      .then((r) => {
        if (cancelled || r.stale) return
        setCandidates({ loaded: r.loaded, missing: r.missing, loading: false, error: null })
      })
      .catch((e: Error) => {
        if (cancelled) return
        setCandidates({ ...NO_CANDIDATES, error: e.message })
      })
    return () => {
      cancelled = true
    }
  }, [ready, rawRoster, settings.server])

  useEffect(() => {
    if (!ready) return
    return window.api.onRosterProgress((done, total) => setRosterSync((s) => (s.running ? { ...s, progress: { done, total } } : s)))
  }, [ready])

  const syncRoster = useCallback(async () => {
    if (syncing.current) return
    syncing.current = true
    setRosterSync({ running: true, progress: null })
    try {
      const r = await window.api.syncRoster()
      setRoster(r)
      notify(`학생 ${r.students.length}명을 동기화했어요.`, 'success')
    } catch (e) {
      notify((e as Error).message, 'error')
      // 일부만 받았을 수 있으니 저장된 명부를 다시 읽는다
      await window.api
        .getRoster()
        .then(setRoster)
        .catch(() => undefined)
    } finally {
      syncing.current = false
      setRosterSync({ running: false, progress: null })
    }
  }, [notify])

  // 서버 동기화: 상태를 받아 두고, 다른 기기의 변경을 받으면 화면 데이터를 새로 읽는다
  useEffect(() => {
    if (!ready) return
    const c = window.api.cloud
    if (!c) return
    let lastUser: string | null | undefined
    let lastStatus: CloudState['status'] | undefined
    const onState = (s: CloudState) => {
      setCloud(s)
      // 다른 계정으로 바뀌거나 로그아웃하면, 또 계정 확인(다른 계정의 기록이 있음)을 풀면(이 계정 기록으로 바꾸기·합치기)
      // 화면마다 기억한 검색·선택과 가져오기 대기열을 버린다 (앞 계정·바뀌기 전 기록의 상대·검색어가 남지 않게)
      const user = s.user?.id ?? null
      const leftMismatch = lastStatus === 'account-mismatch' && s.status !== 'account-mismatch'
      // 로그인(없음 → 사용자)은 같은 사람의 기록이 이어지므로 지우지 않는다. 앞에 로그인한 사용자가 있었을 때만
      if ((lastUser && user !== lastUser) || leftMismatch) clearPageState()
      lastUser = user
      lastStatus = s.status
      if (s.notice && s.notice.id !== lastNotice.current) {
        lastNotice.current = s.notice.id
        notify(s.notice.text, s.notice.kind)
      }
    }
    onState(c.getState())
    const offState = c.onChange(onState)
    const offData = c.onDataChanged(() => {
      void (async () => {
        // 다른 기기에서 받은 기록의 내 편 학생도 보유 학생으로 (옛 앱에서 저장한 기록)
        await window.api.ownUsedStudents().catch(() => null)
        await Promise.all([window.api.getSettings().then(setSettings), refreshRoster(), refreshData()]).catch(() => undefined)
        // 새 기기에서 기록을 받았는데 학생 명부가 비어 있으면 아이콘이 안 보이므로 명부도 받는다
        const r = await window.api.getRoster().catch(() => null)
        if (r && !r.students.length) await syncRoster()
      })()
    })
    return () => {
      offState()
      offData()
    }
  }, [ready, notify, refreshRoster, refreshData, syncRoster])

  // 명부 점검(열 때 한 번): ① 로컬 모드에서 아직 내장 데이터로 받지 않았으면(비었거나 예전 외부 출처) 다시 받는다
  // ② 학생 속성(공격·방어 타입 등)이 생기기 전 명부면 다시 받는다. 실패해도 이번 실행에서는 다시 하지 않는다
  const rosterChecked = useRef(false)
  useEffect(() => {
    if (!ready || rosterChecked.current || rosterSync.running) return
    if (!rawRoster.students.length) {
      if (!APP_CONFIG.localOnly) return
      rosterChecked.current = true
      void syncRoster()
      return
    }
    const needsLocal = APP_CONFIG.localOnly && rawRoster.source !== 'local'
    if (!needsLocal && rawRoster.students.some((s) => s.forms)) return
    rosterChecked.current = true
    void syncRoster()
  }, [ready, rawRoster, rosterSync.running, syncRoster])

  // 시즌 탭: 로컬 시즌 전부(최신 만든 순 → 이름순), 기록 수를 붙인다
  const seasons = useMemo<SeasonView[]>(() => {
    const counts = new Map<string, number>()
    for (const b of battles) counts.set(b.seasonId, (counts.get(b.seasonId) ?? 0) + 1)
    return [...localSeasons]
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.name.localeCompare(b.name, 'zh-Hans-CN'))
      .map((s) => ({ id: s.id, name: s.name, createdAt: s.createdAt, count: counts.get(s.id) ?? 0 }))
  }, [localSeasons, battles])

  // 고른 탭이 없어졌으면(지웠으면) 첫 시즌
  const resolvedActive = seasons.some((s) => s.id === activeSeasonId) ? activeSeasonId : (seasons[0]?.id ?? null)
  const setActiveSeasonId = useCallback((id: string) => {
    setActive(id)
    try {
      localStorage.setItem(SEASON_KEY, id)
    } catch {
      /* 저장 못 해도 동작에는 지장 없음 */
    }
  }, [])

  const createSeason = useCallback(
    async (name: string): Promise<Season | null> => {
      try {
        const s = await window.api.createSeason(name)
        await refreshData()
        setActiveSeasonId(s.id)
        notify(`시즌 "${s.name}"을(를) 만들었어요.`, 'success')
        return s
      } catch (e) {
        notify((e as Error).message, 'error')
        return null
      }
    },
    [refreshData, setActiveSeasonId, notify],
  )
  const renameSeason = useCallback(
    async (id: string, name: string): Promise<boolean> => {
      try {
        await window.api.renameSeason(id, name)
        await refreshData()
        notify('시즌 이름을 바꿨어요.', 'success')
        return true
      } catch (e) {
        notify((e as Error).message, 'error')
        return false
      }
    },
    [refreshData, notify],
  )
  const deleteSeason = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await window.api.deleteSeason(id)
        await Promise.all([refreshData(), refreshRoster()])
        notify('시즌을 삭제했어요.', 'success')
        return true
      } catch (e) {
        notify((e as Error).message, 'error')
        return false
      }
    },
    [refreshData, refreshRoster, notify],
  )

  const saveSettings = useCallback(async (next: Settings) => setSettings(await window.api.saveSettings(next)), [])
  const applyStudentKeys = useCallback(
    (saved: Settings, field: 'owned' | 'favorites') => setSettings((prev) => (sameList(prev[field], saved[field]) ? prev : { ...prev, [field]: saved[field] })),
    [],
  )

  const value = useMemo<AppState>(() => {
    const studentsByKey = new Map(roster.students.map((s) => [s.key, s]))
    const activeSeason = seasons.find((s) => s.id === resolvedActive) ?? null
    return {
      ready,
      loadError,
      info,
      settings,
      roster,
      aliasPresets,
      opponents,
      setOpponents,
      squads,
      squadsError,
      bondLog,
      setSquads,
      refreshAliasPresets,
      studentsByKey,
      seasons,
      official: null,
      officialError: null,
      refreshOfficial,
      battles,
      activeSeasonId: resolvedActive,
      activeSeason,
      seasonBattles: battles.filter((b) => b.seasonId === resolvedActive),
      candidates,
      rosterSync,
      cloud,
      toasts,
      setActiveSeasonId,
      createSeason,
      renameSeason,
      deleteSeason,
      reload,
      invalidateData,
      dataEpoch,
      refreshData,
      refreshRoster,
      refreshInfo,
      setRoster,
      syncRoster,
      saveSettings,
      applyStudentKeys,
      notify,
      notifyVictory,
      dismissToast,
    }
  }, [
    ready,
    loadError,
    info,
    settings,
    roster,
    aliasPresets,
    opponents,
    squads,
    squadsError,
    bondLog,
    setSquads,
    refreshAliasPresets,
    seasons,
    refreshOfficial,
    battles,
    resolvedActive,
    candidates,
    rosterSync,
    cloud,
    toasts,
    setActiveSeasonId,
    createSeason,
    renameSeason,
    deleteSeason,
    reload,
    invalidateData,
    dataEpoch,
    refreshData,
    refreshRoster,
    refreshInfo,
    syncRoster,
    saveSettings,
    applyStudentKeys,
    notify,
    notifyVictory,
    dismissToast,
  ])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('AppProvider 밖에서 useApp을 썼어요.')
  return v
}
