// 렌더러가 쓰는 window.api의 모양. Electron은 preload가 IPC로, 웹은 브라우저 안의 공통 코어로 구현한다.

import type { BattleRecord, DataPaths, MirrorStatus, Role, Roster, RosterStudent, Season, Settings } from '../shared/types'
import type { AliasPresetsCache, BondGrantResult, ImportResult, NewBattle, OfficialSeasonCache, RefSource, SaveResult } from '../core/service'
import type { LinkChange, OpponentsFile } from '../shared/opponents'
import type { MatchupSaveInput, MatchupsFile } from '../shared/matchups'
import type { SquadsFile } from '../shared/squads'
import type { StudentSkills } from '../shared/skills'
import type { StudentBond } from '../shared/bond'
import type { BondGrant, BondLog } from '../shared/bondLog'
import type { DutyFile, DutyPatch } from '../shared/duty'

export type { AliasPresetsCache, ImportResult, NewBattle, OfficialSeasonCache, RefSource, SaveResult, StudentSkills }

/** OCR 한 줄 결과 (신뢰도 0~100) */
export interface OcrRead {
  text: string
  confidence: number
}

export interface WebStorageInfo {
  /** navigator.storage.persist()가 허락됐는지 (안 되면 브라우저가 공간이 부족할 때 지울 수 있다) */
  persisted: boolean
  usageBytes: number | null
  quotaBytes: number | null
}

export interface AppInfo {
  version: string
  platform: 'electron' | 'web'
  /** Electron: 데이터 폴더 */
  paths: DataPaths | null
  mirror: MirrorStatus | null
  /** false면 exe 옆 폴더에 쓸 수 없어서 %APPDATA%만 쓰는 중 */
  primaryWritable: boolean
  /** 웹: 브라우저 저장소 상태 */
  webStorage: WebStorageInfo | null
  /** Electron: 데이터 묶음 ID (data.json, 동기화 상태를 이것과 폴더 경로에 묶는다) */
  dataId: string | null
}


export interface BaApi {
  /** 어느 판인지 (바로 알아야 하는 화면 분기용. 자세한 것은 getInfo) */
  platform: 'electron' | 'web'
  getInfo(): Promise<AppInfo>
  getSettings(): Promise<Settings>
  saveSettings(next: Settings): Promise<Settings>

  getRoster(): Promise<Roster>
  syncRoster(): Promise<Roster>
  onRosterProgress(cb: (done: number, total: number) => void): () => void
  updateStudent(key: string, aliases: string[]): Promise<RosterStudent>
  addStudentRef(key: string, png: Uint8Array, source: RefSource): Promise<RosterStudent>
  removeStudentRef(key: string, rel: string): Promise<RosterStudent>

  getData(): Promise<{ seasons: Season[]; battles: BattleRecord[] }>
  /** 예전 방식(직접 만든) 시즌 — 이제 새로 만들지 않는다. 지우기와 임시 시즌만 쓴다 */
  createSeason(name: string): Promise<Season>
  /** 기록에만 남은 옛 시즌 ID를 그대로 로컬 시즌으로 등록한다 (전투·상대 연결 유지) */
  adoptOrphanSeason(id: string, name: string): Promise<Season>
  renameSeason(id: string, name: string): Promise<void>
  deleteSeason(id: string): Promise<void>

  /** 받아 둔 공식 시즌 목록 */
  getOfficialSeasons(): Promise<OfficialSeasonCache | null>
  /** 서버에서 공식 시즌 목록을 다시 받는다 (실패하면 받아 둔 목록과 이유). fresh면 HTTP 캐시를 건너뛴다 */
  refreshOfficialSeasons(fresh?: boolean): Promise<{ list: OfficialSeasonCache | null; error: string | null }>
  /** 공식 시즌을 받지 못했을 때 쓸 임시 시즌 */
  ensureScratchSeason(): Promise<Season>
  /** 예전 시즌의 기록을 모두 공식 시즌으로 옮긴다. 옮긴 수 */
  moveSeasonBattles(fromSeasonId: string, toSeasonId: string): Promise<number>
  /** 받아 둔 관리자 별칭 프리셋 */
  getAliasPresets(): Promise<AliasPresetsCache | null>
  /** 서버에서 별칭 프리셋을 다시 받는다 (실패하면 받아 둔 것과 이유). fresh면 HTTP 캐시를 건너뛴다 */
  refreshAliasPresets(fresh?: boolean): Promise<{ presets: AliasPresetsCache | null; error: string | null }>
  /** 이 학생의 별칭을 프리셋으로 되돌린다 */
  resetStudentAliases(key: string): Promise<RosterStudent>
  /** 학생 스킬 (SchaleDB Id별). 처음이거나 명부를 새로 동기화했으면 받아 온다 */
  getStudentSkills(ids: number[]): Promise<{ skills: Record<string, StudentSkills>; error: string | null }>
  /** 스킬 아이콘을 받아 두고(없는 것만), 화면에 보여 줄 수 있는 이름을 돌려준다. 그림은 dataUrl(skillIconPath(이름)) */
  ensureSkillIcons(names: string[]): Promise<string[]>
  /** 학생 프로필·대사 (SchaleDB Id별, 텍스트만). 처음이거나 명부를 새로 동기화했으면 받아 온다 */
  getStudentBond(ids: number[]): Promise<{ bonds: Record<string, StudentBond>; error: string | null }>
  /** 모든 학생의 생일 (SchaleDB Id → [월, 일]). 받지 못하면 받아 둔 것 */
  getStudentBirthdays(): Promise<Record<string, [number, number]>>
  /** 전신 일러스트를 받아 두고(없는 것만), 화면에 보여 줄 수 있는 Id를 돌려준다. 그림은 dataUrl(portraitPath(Id)) */
  ensurePortraits(ids: number[]): Promise<number[]>
  /** 당번 설정 (이 기기에만) */
  getDuty(): Promise<DutyFile>
  saveDuty(patch: DutyPatch): Promise<DutyFile>
  /** 인연 기록 (당번 근무·말 걸기·선물·생일 축하, src/shared/bondLog.ts) */
  getBondLog(): Promise<BondLog>
  /** 인연을 더한다. 인연 랭크가 올랐으면 rankUp */
  grantBond(g: BondGrant): Promise<BondGrantResult>
  /** 내 부대 (매치업 찾기 프리셋). 웹에서 로그인하면 계정과 동기화한다 */
  getSquads(): Promise<SquadsFile>
  /** 부대 만들기(id 없음)·고치기. 새 부대의 id를 함께 돌려준다 */
  saveSquad(input: { id?: string; name: string; role: Role; slots: Array<string | null> }): Promise<{ file: SquadsFile; id: string }>
  deleteSquad(id: string): Promise<SquadsFile>
  /** 阵容组合备注与参考解法条目 (双方编成共享, 이 기기에만·백업에 넣는다) */
  getMatchups(): Promise<MatchupsFile>
  /** 阵容组合条目 저장·수정 (note/source 빈 값은 지운다, 남는 내용이 없으면 항목을 지운다) */
  saveMatchup(input: MatchupSaveInput): Promise<MatchupsFile>
  /** 阵容组合条目 삭제 (参考解法条目 등) */
  deleteMatchup(id: string): Promise<MatchupsFile>
  /** 상대 기록 (이 기기에만, 서버로 보내지 않는다) */
  getOpponents(): Promise<OpponentsFile>
  /** 상대 만들기(id 없음)·고치기. 새 상대의 id를 함께 돌려준다 */
  saveOpponent(input: { id?: string; seasonId: string; name: string; note?: string }): Promise<{ file: OpponentsFile; id: string }>
  deleteOpponent(id: string): Promise<OpponentsFile>
  mergeOpponents(fromId: string, intoId: string): Promise<OpponentsFile>
  /** 내가 공격한 전투를 상대에 연결 (EXCLUDED면 익명이라 상대 분석에서 빼고, null이면 연결·뺌을 푼다) */
  linkBattle(battleId: string, target: string | null): Promise<OpponentsFile>
  /** 여러 전투를 한 번에 연결·뺌·해제 (모두 검사한 뒤 한 번에 저장) */
  linkBattles(battleIds: string[], target: string | null): Promise<OpponentsFile>
  /** 전투마다 다른 대상으로 한 번에 (바로 전 값이 expect와 다르거나 지워진 전투는 건너뛴다). applied는 실제로 바꾼 전투 */
  applyLinks(changes: LinkChange[]): Promise<{ file: OpponentsFile; applied: string[]; skipped: number }>
  /** 같은 파일이 이미 저장돼 있으면 그 기록 */
  findFileDuplicate(fileHash: string): Promise<BattleRecord | null>
  /** force가 아니면 같은 내용의 전투가 있을 때 저장하지 않고 알려 준다 */
  saveBattle(input: NewBattle, imageJpeg: Uint8Array | null, force?: boolean): Promise<SaveResult>
  /** 원본 이미지가 없는 기록에 같은 전투(같은 파일 또는 같은 내용)의 리포트 이미지를 붙인다 (이 기기에만) */
  attachBattleImage(battleId: string, match: { fileHash: string; contentKey: string }, imageJpeg: Uint8Array): Promise<BattleRecord>
  updateBattle(record: BattleRecord): Promise<BattleRecord>
  deleteBattle(id: string): Promise<void>
  /** 내 기록에서 내 편으로 쓴 학생을 보유 학생에 더한다. 바뀌었으면 새 설정 */
  ownUsedStudents(): Promise<Settings | null>
  /** 보유 학생·즐겨찾기에 학생을 더하고(on) 뺀다(off). 저장된 설정의 그 칸만 바꾼다 */
  updateStudentKeys(field: 'owned' | 'favorites', on: string[], off: string[]): Promise<Settings>

  /** 전체 데이터를 백업 ZIP 바이트로 */
  exportBackup(): Promise<Uint8Array>
  /** 백업 ZIP으로 지금 데이터를 통째로 바꾼다 */
  importBackup(zip: Uint8Array): Promise<ImportResult>

  /** 学生姓名单行 OCR 候选（按置信度降序）；失败时为空数组 */
  ocrLine(png: Uint8Array): Promise<string[]>
  /** 对手昵称单行 OCR 候选（按置信度降序，上限 6 条）；失败时为空数组（仅在本机识别，不保存） */
  ocrNickname(png: Uint8Array): Promise<OcrRead[]>
  /** Electron만: 데이터 폴더 열기 */
  openDataFolder(which: 'primary' | 'mirror'): Promise<void>
}

// ── 데스크톱 앱: preload가 내놓는 다리 (렌더러 platform/electron.ts가 이것으로 window.api를 조립한다) ──

export interface DesktopBridge {
  api: Omit<BaApi, 'platform'>
}

/**
 * 데이터 폴더의 이미지를 렌더러에서 읽는 주소. Electron은 badata:// 프로토콜, 웹은 서비스 워커가 /ba-data/를 내준다.
 * 웹은 시작할 때 setDataUrlBase로 절대 주소를 넣는다 (인식 Worker 안에서도 같은 주소를 쓰도록).
 */
let dataUrlBase = 'badata://local/'
export const setDataUrlBase = (base: string) => {
  dataUrlBase = base
}
/**
 * 백업 복원처럼 같은 경로의 파일 내용이 통째로 바뀔 때 올린다. 주소에 ?v=가 붙어 화면 <img>와 인식 Worker의
 * 캐시가 옛 이미지를 다시 쓰지 않는다 (badata://·서비스 워커는 경로만 보고 쿼리는 무시한다)
 */
let dataVersion = 0
export const bumpDataVersion = () => {
  dataVersion++
}
/** 지금 데이터 판 (복원으로 바뀌면 받아 둔 캐시 파일이 사라졌을 수 있다: 당번 그림을 다시 받는다) */
export const currentDataVersion = () => dataVersion
export const dataUrl = (rel: string) => dataUrlBase + rel.split('/').map(encodeURIComponent).join('/') + (dataVersion ? `?v=${dataVersion}` : '')

/** IPC 채널 이름 */
export const CH = {
  getInfo: 'app:getInfo',
  getSettings: 'settings:get',
  saveSettings: 'settings:save',
  getRoster: 'roster:get',
  syncRoster: 'roster:sync',
  rosterProgress: 'roster:progress',
  updateStudent: 'roster:updateStudent',
  addStudentRef: 'roster:addRef',
  removeStudentRef: 'roster:removeRef',
  getData: 'data:get',
  createSeason: 'season:create',
  adoptOrphanSeason: 'season:adopt',
  renameSeason: 'season:rename',
  deleteSeason: 'season:delete',
  getOfficialSeasons: 'season:official',
  refreshOfficialSeasons: 'season:refreshOfficial',
  ensureScratchSeason: 'season:scratch',
  moveSeasonBattles: 'season:move',
  getStudentSkills: 'student:skills',
  ensureSkillIcons: 'student:skillIcons',
  getStudentBond: 'student:bond',
  getStudentBirthdays: 'student:birthdays',
  ensurePortraits: 'student:portraits',
  getDuty: 'duty:get',
  saveDuty: 'duty:save',
  getBondLog: 'bond:get',
  grantBond: 'bond:grant',
  getSquads: 'squads:get',
  saveSquad: 'squads:save',
  deleteSquad: 'squads:delete',
  getMatchups: 'matchups:get',
  saveMatchup: 'matchups:save',
  deleteMatchup: 'matchups:delete',
  getOpponents: 'opponents:get',
  saveOpponent: 'opponents:save',
  deleteOpponent: 'opponents:delete',
  mergeOpponents: 'opponents:merge',
  linkBattle: 'opponents:link',
  linkBattles: 'opponents:linkMany',
  applyLinks: 'opponents:apply',
  getAliasPresets: 'alias:presets',
  refreshAliasPresets: 'alias:refreshPresets',
  resetStudentAliases: 'student:resetAliases',
  findFileDuplicate: 'battle:findFileDuplicate',
  saveBattle: 'battle:save',
  attachBattleImage: 'battle:attachImage',
  updateBattle: 'battle:update',
  deleteBattle: 'battle:delete',
  ownUsedStudents: 'settings:ownUsed',
  updateStudentKeys: 'settings:studentKeys',
  exportBackup: 'backup:export',
  importBackup: 'backup:import',
  ocrLine: 'ocr:line',
  ocrNickname: 'ocr:nickname',
  openDataFolder: 'app:openDataFolder',
} as const

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string }
