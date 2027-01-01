// 웹의 window.api: Electron의 메인 프로세스 대신 같은 공통 코어(AppService)를 브라우저 안에서 부른다.
// IPC처럼 경계에서 값을 복사해, 화면 쪽 상태와 서비스 내부 캐시가 같은 객체를 나눠 쓰지 않게 한다.

import { AppService } from '../../../core/service'
import type { Storage } from '../../../core/storage'
import type { BaApi, LoginOutcome, WebStorageInfo } from '../../../preload/api'
import { APP_CONFIG } from '../../../shared/config'
import { resolveOcrGroups } from '../../../shared/ocr'
import { ocrLine, ocrNickname } from './webOcr'
import { createCloud, type CloudEnv } from './cloud'
import { defaultDeviceName } from './vault'

const copy = <T>(v: T): T => structuredClone(v)

async function storageInfo(): Promise<WebStorageInfo> {
  const s = navigator.storage
  const [persisted, estimate] = await Promise.all([
    s?.persisted?.().catch(() => false) ?? false,
    s?.estimate?.().catch(() => null) ?? null,
  ])
  return { persisted, usageBytes: estimate?.usage ?? null, quotaBytes: estimate?.quota ?? null }
}

const LOGIN_OUTCOMES: readonly string[] = ['ok', 'error', 'cancelled', 'unavailable'] satisfies LoginOutcome[]

/** 웹의 계정 연결: 같은 출처 서버에 쿠키로, 로그인은 화면을 옮겨 가서 */
const webCloudEnv: CloudEnv = {
  fetch: (path, init) => fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(20_000) }),
  login: async () => {
    location.assign('/api/auth/login')
    return null
  },
  takeLoginResult() {
    // 로그인 결과 (/api/auth/callback이 ?login=… 으로 돌려보낸다). 주소에서는 지운다
    const params = new URLSearchParams(location.search)
    const login = params.get('login')
    if (!login) return null
    params.delete('login')
    const rest = params.toString()
    history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`)
    return LOGIN_OUTCOMES.includes(login) ? (login as LoginOutcome) : null
  },
  afterSignOut: () => Promise.resolve(),
  metaDb: 'ba-plana-report-sync',
  vaultDb: 'ba-plana-report-vault',
  lastSyncKey: 'ba.lastSyncedAt',
  deviceName: defaultDeviceName(),
}

/** 빌드 데이터(data/) 주소. 하위 경로에서도 같은 출처의 BASE 아래를 가리킨다 */
export function defaultDataBase(): string {
  return new URL(`${import.meta.env.BASE_URL}data/`, location.origin).href
}

export interface WebApiOptions {
  /** 로컬 전용 모드 (기본: APP_CONFIG.localOnly). 켜면 서버 요청·클라우드 초기화를 하지 않는다 */
  localOnly?: boolean
  /** 빌드 데이터 주소 (기본: 같은 출처의 BASE/data/) */
  dataBaseUrl?: string
}

export function createWebApi(storage: Storage, opts: WebApiOptions = {}): BaApi {
  const localOnly = opts.localOnly ?? APP_CONFIG.localOnly
  const dataBaseUrl = opts.dataBaseUrl ?? defaultDataBase()
  // 로컬 모드: 시즌 목록 서버가 없다(seasonsUrl=''). 데이터는 같은 출처의 빌드 데이터에서만 받는다
  const service = new AppService(storage, { seasonsUrl: localOnly ? '' : new URL('/api/seasons', location.origin).href, dataBaseUrl })
  const { cloud, hooks } = createCloud(service, { ...webCloudEnv, disabled: localOnly })
  /** 기록을 바꾸는 호출 뒤에: 로그인 중이면 몇 초 뒤 서버와 동기화 */
  const changed = <T>(v: T): T => {
    hooks.noteLocalChange()
    return v
  }
  const progress = new Set<(done: number, total: number) => void>()
  let persistAsked = false

  /** 처음 기록을 저장할 때 한 번, 브라우저가 공간이 모자랄 때 데이터를 지우지 않도록 요청한다 */
  const askPersistOnce = () => {
    if (persistAsked) return
    persistAsked = true
    void navigator.storage?.persisted?.().then((p) => (p ? undefined : navigator.storage.persist?.())).catch(() => undefined)
  }

  return {
    platform: 'web',
    getInfo: async () => ({
      version: __APP_VERSION__,
      platform: 'web',
      paths: null,
      mirror: null,
      primaryWritable: true,
      webStorage: await storageInfo(),
      dataId: null,
    }),
    getSettings: async () => copy(await service.getSettings()),
    saveSettings: async (next) => changed(copy(await service.saveSettings(copy(next)))),

    getRoster: async () => copy(await service.getRoster()),
    // 명부를 받으면 맡아 둔 별칭을 적용할 수 있으므로 동기화도 한 번
    syncRoster: async () => changed(copy(await service.syncRoster((done, total) => progress.forEach((cb) => cb(done, total))))),
    onRosterProgress(cb) {
      progress.add(cb)
      return () => progress.delete(cb)
    },
    updateStudent: async (key, aliases) => changed(copy(await service.updateStudent(key, { aliases: [...aliases] }))),
    addStudentRef: async (key, png, source) => copy(await service.addStudentRef(key, png.slice(), copy(source))),
    removeStudentRef: async (key, rel) => copy(await service.removeStudentRef(key, rel)),

    getData: async () => copy(await service.getData()),
    createSeason: async (name) => changed(copy(await service.createSeason(name))),
    adoptOrphanSeason: async (id, name) => changed(copy(await service.adoptOrphanSeason(id, name))),
    renameSeason: async (id, name) => changed(await service.renameSeason(id, name)),
    deleteSeason: async (id) => changed(await service.deleteSeason(id)),
    getOfficialSeasons: async () => copy(await service.getOfficialSeasons()),
    refreshOfficialSeasons: async (fresh) => copy(await service.refreshOfficialSeasons(fresh === true)),
    ensureScratchSeason: async () => changed(copy(await service.ensureScratchSeason())),
    moveSeasonBattles: async (from, to) => changed(await service.moveSeasonBattles(from, to)),
    getSharedStats: async (seasonId, fresh) => {
      if (localOnly) throw new Error('本地模式未启用共享统计')
      return copy(await service.fetchSharedStats(seasonId, fresh === true))
    },
    getStudentSkills: async (ids) => copy(await service.getStudentSkills(ids)),
    ensureSkillIcons: async (names) => copy(await service.ensureSkillIcons(names)),
    getStudentBond: async (ids) => copy(await service.getStudentBond(ids)),
    getStudentBirthdays: async () => copy(await service.getStudentBirthdays()),
    ensurePortraits: async (ids) => copy(await service.ensurePortraits(ids)),
    // 당번은 이 기기에만 (동기화하지 않는다)
    getDuty: async () => copy(await service.getDuty()),
    saveDuty: async (patch) => copy(await service.saveDuty(copy(patch))),
    // 내 부대는 계정과 동기화한다
    getBondLog: async () => copy(await service.getBondLog()),
    // 인연이 바뀌면 동기화할 변화
    grantBond: async (g) => changed(copy(await service.grantBond(copy(g)))),
    getSquads: async () => copy(await service.getSquads()),
    saveSquad: async (input) => changed(copy(await service.saveSquad(copy(input)))),
    deleteSquad: async (id) => changed(copy(await service.deleteSquad(id))),
    // 상대 기록: 금고를 켜면 기기 안에서 잠가 동기화한다 (켜지 않았으면 동기화할 것이 없다)
    getOpponents: async () => copy(await service.getOpponents()),
    saveOpponent: async (input) => changed(copy(await service.saveOpponent(input))),
    deleteOpponent: async (id) => changed(copy(await service.deleteOpponent(id))),
    mergeOpponents: async (fromId, intoId) => changed(copy(await service.mergeOpponents(fromId, intoId))),
    linkBattle: async (battleId, target) => changed(copy(await service.linkBattle(battleId, target))),
    linkBattles: async (battleIds, target) => changed(copy(await service.linkBattles(battleIds, target))),
    applyLinks: async (changes) => changed(copy(await service.applyLinks(copy(changes)))),
    getAliasPresets: async () => copy(await service.getAliasPresets()),
    refreshAliasPresets: async (fresh) => copy(await service.refreshAliasPresets(fresh === true)),
    resetStudentAliases: async (key) => changed(copy(await service.resetStudentAliases(key))),

    findFileDuplicate: async (fileHash) => copy(await service.findFileDuplicate(fileHash)),
    saveBattle: async (input, imageJpeg, force) => {
      const r = copy(await service.saveBattle(copy(input), imageJpeg ? imageJpeg.slice() : null, force === true))
      if (r.record) {
        askPersistOnce()
        hooks.noteLocalChange()
      }
      return r
    },
    // 이미지는 기기마다 따로라 동기화할 변화가 아니다
    attachBattleImage: async (battleId, match, imageJpeg) => copy(await service.attachBattleImage(battleId, copy(match), imageJpeg.slice())),
    updateBattle: async (record) => changed(copy(await service.updateBattle(copy(record)))),
    ownUsedStudents: async () => {
      const s = await service.ownUsedStudents()
      return s ? changed(copy(s)) : null
    },
    updateStudentKeys: async (field, on, off) => changed(copy(await service.updateStudentKeys(field, copy(on), copy(off)))),
    deleteBattle: async (id) => changed(await service.deleteBattle(id)),

    exportBackup: () => service.exportBackup(__APP_VERSION__),
    importBackup: async (zip) => {
      // 복원한 내용에 없다고 서버 기록을 지우지 않도록, 바꾸기 전에 동기화를 멈추고 다음 동기화를 병합 모드로 표시한다
      try {
        await hooks.prepareRestore()
        const r = copy(await service.importBackup(zip.slice()))
        await hooks.restored()
        return r
      } finally {
        hooks.finishRestore()
      }
    },

    // 每次识别前读取当前设置里的 OCR 分组（设置更改后下一次识别立即生效）
    ocrLine: async (png) => ocrLine(png.slice(), resolveOcrGroups((await service.getSettings()).ocrGroups)),
    ocrNickname: async (png) => ocrNickname(png.slice(), resolveOcrGroups((await service.getSettings()).ocrGroups)),
    openDataFolder: async () => {
      throw new Error('网页版没有数据文件夹，请使用设置中的备份功能。')
    },
    cloud,
  }
}
