// 설정: 화면(라이트/다크·색상 톤), 데이터 보관(Electron: BA-DATA + %APPDATA% 미러, 웹: 브라우저 저장소), 백업, 서버, 캡처 안내.
// 설정마다 한 줄(이름 · 지금 값)로 모아 두고, 누르면 그 줄 아래에 바꾸는 칸이 펼쳐진다. 펼친 줄은 이 기기에 기억한다.
// 휴대폰(사용자 결정 2026-10-21, 시안 mockups/모바일 (10-21)/09 C): 자주 쓰는 동기화·백업을 맨 위 두 칸에, 화면·인식·데이터·정보는 가운데 줄,
// 지우거나 덮어쓰는 일(로그아웃·서버 기록으로 덮어쓰기·백업에서 복원·계정 지우기)은 맨 아래 "위험 구역"에 모은다. 동작과 확인 창은 PC와 같은 훅을 쓴다.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  ArchiveRestore,
  Camera,
  ChevronDown,
  ChevronRight,
  Check,
  X,
  CircleCheck,
  Cloud,
  CloudDownload,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Languages,
  Lock,
  LogIn,
  LogOut,
  MessagesSquare,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Star,
  Sun,
  Trash2,
  TriangleAlert,
  Upload,
  User,
  UserRound,
  Users,
} from 'lucide-react'
import type { ServerRegion } from '../../../shared/types'
import type { AppInfo } from '../../../preload/api'
import { THEME_PRESETS, resolveTheme, type ThemeMode, type ThemePresetId, type ThemeSettings } from '../../../shared/theme'
import { useApp } from '../lib/store'
import { bytes, downloadBytes, fileStamp, shortDateTime } from '../lib/format'
import { MAX_BACKUP_BYTES } from '../../../core/backup'
import { COMMUNITY_URL, PRIVACY_URL, PROJECT_URL } from '../../../shared/constants'
import { BetaBadge, ConfirmDialog, Dialog, GitHubMark, Segmented, Spinner } from '../components/ui'
import { clearPageState } from '../lib/pageState'
import { importNicknameOcrOn, setImportNicknameOcr } from '../lib/opponentHints'
import { SharedSeasonsList } from '../components/StatsShare'
import { VaultContent, useVault, vaultSummary } from '../components/VaultSettings'
import { usePhone } from '../lib/phone'
import { updateDuty, useDuty } from '../lib/duty'
import { type DutyMode, type DutyPool, dutyFavorites } from '../../../shared/duty'
import { MAX_OCR_GROUPS, OCR_LANG_LABELS, availableOcrLangs, normalizeOcrGroups, ocrGroupSummary, resolveOcrGroups } from '../../../shared/ocr'

/** 긴 폴더 경로는 끝 두 단계만 ("…\폴더\BA-DATA") */
const shortPath = (p: string) => {
  const sep = p.includes('\\') ? '\\' : '/'
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `…${sep}${parts.slice(-2).join(sep)}` : p
}
const OPEN_KEY = 'ba.settings.open'
const readOpen = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** 설정 한 줄: 이름과 지금 값, 누르면 아래에 바꾸는 칸 (여러 줄을 함께 펼칠 수 있다) */
function SettingRow({ id, title, value, alert = false, children }: { id: string; title: string; value: ReactNode; alert?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(() => readOpen().includes(id))
  // 손봐야 할 문제가 생기면 펼쳐서 안의 안내가 보이게 한다 (기억하는 펼침 상태는 바꾸지 않는다)
  useEffect(() => {
    if (alert) setOpen(true)
  }, [alert])
  const toggle = () => {
    const next = !open
    setOpen(next)
    try {
      const rest = readOpen().filter((x) => x !== id)
      localStorage.setItem(OPEN_KEY, JSON.stringify(next ? [...rest, id] : rest))
    } catch {
      // 저장소를 못 쓰면 이번 실행 동안만
    }
  }
  return (
    <section className={`setting-row ${open ? 'open' : ''}`} aria-labelledby={`set-${id}`}>
      <h3 className="setting-row-title">
        <button type="button" className="setting-row-head" aria-expanded={open} aria-controls={`set-${id}-body`} onClick={toggle}>
          <span id={`set-${id}`} className="setting-name">
            {title}
          </span>
          <span className={`setting-value ${alert ? 'warn' : ''}`}>
            {alert && <TriangleAlert size={14} aria-hidden />}
            {value}
          </span>
          <ChevronDown size={16} aria-hidden className={open ? 'chev open' : 'chev'} />
        </button>
      </h3>
      {open && (
        <div id={`set-${id}-body`} className="setting-row-body">
          {children}
        </div>
      )}
    </section>
  )
}

/** 설정 묶음 (화면 / 인식 / 데이터 / 계정·정보) */
function SettingGroup({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div className="setting-group" role="group" aria-labelledby={`grp-${id}`}>
      <h2 id={`grp-${id}`} className="setting-group-title">
        {title}
      </h2>
      <div className="setting-list">{children}</div>
    </div>
  )
}

/** 색상 톤 견본: 라디오 그룹 (Tab 한 번으로 들어가고 방향키로 고른다) */
function PresetPicker({ value, dark, onChange }: { value: ThemePresetId; dark: boolean; onChange: (id: ThemePresetId) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const onKey = (e: KeyboardEvent, i: number) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const next = (i + delta + THEME_PRESETS.length) % THEME_PRESETS.length
    onChange(THEME_PRESETS[next].id)
    refs.current[next]?.focus()
  }
  return (
    <div className="preset-picker" role="radiogroup" aria-label="配色风格">
      {THEME_PRESETS.map((p, i) => (
        <button
          key={p.id}
          ref={(el) => {
            refs.current[i] = el
          }}
          type="button"
          role="radio"
          aria-checked={value === p.id}
          tabIndex={value === p.id ? 0 : -1}
          className={`preset-item ${value === p.id ? 'active' : ''}`}
          onClick={() => onChange(p.id)}
          onKeyDown={(e) => onKey(e, i)}
        >
          <span className="preset-swatch" style={{ background: p.swatch[dark ? 1 : 0] }} aria-hidden />
          {p.label}
        </button>
      ))}
    </div>
  )
}


/** 이 기기(브라우저)에서 마지막으로 백업 파일을 만든 때. 기기마다 다르므로 동기화하지 않고 이 기기 저장소에만 둔다 */
const LAST_BACKUP_KEY = 'ba.lastBackupAt'
/** 이만큼 지나면 백업을 권한다 */
const BACKUP_STALE_MS = 14 * 86_400_000
function readLastBackup(): string | null {
  try {
    const v = localStorage.getItem(LAST_BACKUP_KEY)
    return v && !Number.isNaN(Date.parse(v)) ? v : null
  } catch {
    return null
  }
}

/** 가져올 때 상대 닉네임 읽기 (이 기기에만 기억, src/renderer/src/lib/opponentHints.ts) */
function NicknameOcrRow() {
  const [on, setOn] = useState(importNicknameOcrOn)
  return (
    <SettingRow id="nickname-ocr" title="导入时识别对手" value={on ? '按昵称·档案推荐对手' : '关闭'}>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked)
            setImportNicknameOcr(e.target.checked)
          }}
        />
        导入截图时识别对手昵称，并与本赛季对手匹配
      </label>
      <p className="caption">
        如果昵称与档案（代表学生、铭牌）都匹配，会预先选好对手，否则只给出建议。如果是其他人，可以用识别到的昵称新建对手，
        保存前可以更改所选对手。只有本赛季已有命名的对手时才会识别，匿名不会推荐。
      </p>
      <p className="caption">
        只在本机识别，识别出的文字会在确定对手、保存或从导入列表移除后丢弃（不会保存或发送）。如果性能较慢，请关闭此功能。此设置仅保存在本机。
      </p>
    </SettingRow>
  )
}

/** 백업 만들기·복원 (복원은 파일을 고른 뒤 확인 창). PC 백업 줄과 휴대폰 설정이 같이 쓴다.
 * phone: 복원 확인 시트는 끝날 때까지 열어 두고, 지금 데이터를 먼저 백업하는 버튼을 둔다 */
function useBackupActions(web: boolean, phone = false) {
  const { battles, opponents, notify, reload, invalidateData, cloud: cloudState } = useApp()
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [lastBackup, setLastBackup] = useState(readLastBackup)
  // 이 기기에만 있는 것: 로그인하지 않은 데스크톱은 기록 전부, 웹·로그인한 데스크톱은 상대 이름·메모와 전투 연결(서버로 보내지 않는다)
  const localOnly = web || cloudState?.user ? opponents.opponents.length > 0 || Object.keys(opponents.links).length > 0 : battles.length > 0
  const stale = !lastBackup || Date.now() - Date.parse(lastBackup) > BACKUP_STALE_MS
  const [pending, setPending] = useState<File | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const exportNow = async () => {
    setBusy('export')
    try {
      const zip = await window.api.exportBackup()
      downloadBytes(zip, `BA-Plana-Report-backup-${fileStamp()}.zip`, 'application/zip')
      notify(`已创建备份文件（${bytes(zip.byteLength)}）。`, 'success')
      const now = new Date().toISOString()
      setLastBackup(now)
      try {
        localStorage.setItem(LAST_BACKUP_KEY, now)
      } catch {
        // 저장소를 못 쓰면 이번 실행 동안만
      }
    } catch (e) {
      notify(`备份失败：${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const importNow = async (file: File) => {
    setBusy('import')
    setResult(null)
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('备份文件过大（最大 1GB）。')
      const zip = new Uint8Array(await file.arrayBuffer())
      // 가져오기 화면의 일괄 저장이 돌고 있으면 멈추게 하고, 이미지 캐시도 새로 받게 한다
      invalidateData()
      let r: Awaited<ReturnType<typeof window.api.importBackup>>
      try {
        r = await window.api.importBackup(zip)
      } finally {
        // 실패해서 되돌렸어도 화면은 저장소에 있는 그대로 다시 읽는다
        invalidateData()
        await reload()
      }
      setResult(`已恢复 ${r.battles} 条记录。` + (r.previousSavedTo ? `恢复前的数据已移至 ${r.previousSavedTo} 文件夹。` : ''))
      notify('已恢复备份。', 'success')
    } catch (e) {
      notify(`恢复失败：${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const parts = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) setPending(f)
        }}
      />
      <ConfirmDialog
        open={!!pending}
        title="从备份恢复"
        danger
        confirmLabel="恢复"
        message={
          <>
            <p>
              <strong>{pending?.name}</strong> 的内容将整体替换当前数据（记录 <span className="num">{battles.length}</span> 条）。
            </p>
            {web ? (
              <p className="notice warn">当前数据会被清除且无法恢复。如有需要，请先创建备份文件。</p>
            ) : (
              <p className="caption">当前数据不会删除，会移到数据文件夹内的 before-restore 文件夹。</p>
            )}
            {phone && (
              <div className="notice pdelete-first">
                <Download size={14} aria-hidden />
                <span>要先将当前数据备份吗？</span>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => void exportNow()}>
                  {busy === 'export' && <Spinner />}
                  创建备份
                </button>
              </div>
            )}
          </>
        }
        onConfirm={() => (pending ? importNow(pending) : undefined)}
        waitFor={phone}
        onClose={() => setPending(null)}
      />
    </>
  )
  return { busy, lastBackup, stale, localOnly, result, exportNow, pick: () => fileInput.current?.click(), parts }
}

function BackupSection({ web }: { web: boolean }) {
  const { busy, lastBackup, stale, localOnly, result, exportNow, pick, parts } = useBackupActions(web)
  return (
    <SettingRow
      id="backup"
      title="备份"
      value={lastBackup ? `上次备份 ${shortDateTime(lastBackup)}` : '尚未备份'}
      alert={localOnly && stale}
    >
      <p className="caption">
        将记录、学生名册、别名、基准图像、设置以及对战分析中的对手整理保存为一个 ZIP 文件，也可用于迁移到其他 PC 或{web ? '桌面应用' : '网页版'}。
      </p>
      <p className="caption">
        {web
          ? '对战分析中的对手名称、备注与战斗关联在未开启“同步对手记录”时仅保存在本浏览器，即使登录也不会迁移到其他设备或浏览器。请通过备份文件保留。'
           : '桌面应用的记录保存在本机的 BA-DATA 文件夹中。登录后会同步到账号，但截图以及对战分析中的对手名称、备注（未开启“同步对手记录”时）仅保存在本机。建议偶尔创建备份文件另存。'}
        {localOnly && stale && ` ${lastBackup ? '距上次备份已超过两周。' : '还没有创建过备份文件。'}`}
      </p>
      <div className="settings-actions">
        <button type="button" className="btn btn-primary" onClick={() => void exportNow()} disabled={!!busy}>
          {busy === 'export' ? <Spinner /> : <Download size={16} aria-hidden />}
          创建备份文件
        </button>
        <button type="button" className="btn btn-secondary" onClick={pick} disabled={!!busy}>
          {busy === 'import' ? <Spinner /> : <ArchiveRestore size={16} aria-hidden />}
          从备份恢复
        </button>
      </div>
      {result && (
        <p className="notice" role="status">
          <CircleCheck size={14} aria-hidden />
          {result}
        </p>
      )}
      {parts}
    </SettingRow>
  )
}

/**
 * 웹 계정 동작(동기화·서버 기록 가져오기·로그아웃·서버 데이터 받기·계정 삭제)과 그 확인 창. PC 계정 줄과 휴대폰 설정이 같이 쓴다.
 * phone: 계정 삭제 확인에 지워지는 것·남는 것을 나눠 보여 준다 (시안 09 C)
 */
function useCloudActions(phone = false, backupFirst?: { run: () => void; busy: boolean }) {
  const { cloud: state, notify, battles, invalidateData } = useApp()
  const cloud = window.api.cloud
  const [busy, setBusy] = useState<'sync' | 'logout' | 'export' | 'delete' | 'switch' | 'pull' | null>(null)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [pullOpen, setPullOpen] = useState(false)
  const [pullMode, setPullMode] = useState<'merge' | 'replace'>('merge')
  const [clearLocal, setClearLocal] = useState(false)
  const [confirm, setConfirm] = useState<'delete' | 'switch' | null>(null)

  const run = async (what: NonNullable<typeof busy>, job: () => Promise<void>) => {
    setBusy(what)
    try {
      await job()
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }
  const exportServer = () =>
    void run('export', async () => {
      downloadBytes(await cloud!.exportServerData(), `BA-Plana-Report-server-data-${fileStamp()}.json`, 'application/json')
    })
  const openPull = (mode: 'merge' | 'replace') => {
    setPullMode(mode)
    setPullOpen(true)
  }
  const deleteMessage = phone ? (
    <div className="pdelete">
      <p>
        서버에 저장된 <strong>{state?.user?.name}</strong> 계정의 기록을 모두 지우고 로그아웃해요. <strong>되돌릴 수 없어요.</strong>
      </p>
      <div className="pdelete-box">
        <p className="pdelete-head lose">지워지는 것 · 서버</p>
        <ul>
          <li>
            <X size={14} aria-hidden />
            시즌과 전투 기록
          </li>
          <li>
            <X size={14} aria-hidden />
            별칭 · 설정 · 내 부대
          </li>
          <li>
            <X size={14} aria-hidden />
            Discord 표시 이름과 로그인 연결
          </li>
        </ul>
        <p className="pdelete-head win">남는 것 · 이 기기</p>
        <ul>
          <li>
            <Check size={14} aria-hidden />
            이 브라우저의 기록 <strong className="num">{battles.length}</strong>판과 스크린샷
          </li>
          <li>
            <Check size={14} aria-hidden />
            상대 이름·메모, 전투 연결 (원래 이 기기에만 있어요)
          </li>
        </ul>
      </div>
      <div className="notice pdelete-first">
        <Download size={14} aria-hidden />
        <span>먼저 받아 둘까요?</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={exportServer}>
          {busy === 'export' ? <Spinner /> : null}
          서버 데이터 받기
        </button>
      </div>
    </div>
  ) : (
    <>
      <p>서버에 저장된 이 계정의 기록을 모두 지우고 로그아웃해요. 되돌릴 수 없어요.</p>
      <p className="caption">이 기기의 기록은 그대로 남아요. 필요하면 먼저 서버 데이터를 내려받아 두세요.</p>
    </>
  )

  const dialogs =
    cloud && state ? (
      <>
        <Dialog
          open={pullOpen}
          title="서버 기록 가져오기"
          busy={busy === 'pull'}
          onClose={() => setPullOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setPullOpen(false)} disabled={busy === 'pull'}>
                취소
              </button>
              <button
                type="button"
                className={`btn ${pullMode === 'replace' ? 'btn-danger' : 'btn-primary'}`}
                disabled={busy === 'pull'}
                onClick={() =>
                  void run('pull', async () => {
                    await cloud.pullFromServer(pullMode)
                    // 덮어쓰면 이 기기 기록이 통째로 바뀐다: 화면마다 기억한 검색·선택을 버린다
                    if (pullMode === 'replace') clearPageState()
                    setPullOpen(false)
                  })
                }
              >
                {busy === 'pull' ? <Spinner /> : <CloudDownload size={16} aria-hidden />}
                {pullMode === 'replace' ? '덮어쓰기' : '합치기'}
              </button>
            </>
          }
        >
          {phone && pullMode === 'replace' && backupFirst && (
            <div className="notice warn pdelete-first">
              <Download size={14} aria-hidden />
              <span>이 기기 기록을 먼저 받아 둘까요?</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={backupFirst.busy || busy === 'pull'} onClick={backupFirst.run}>
                {backupFirst.busy && <Spinner />}
                创建备份
              </button>
            </div>
          )}
          <fieldset className="choice-group" disabled={busy === 'pull'}>
            <legend className="visually-hidden">가져오는 방식</legend>
            <label className={`choice ${pullMode === 'merge' ? 'selected' : ''}`}>
              <input type="radio" name="pull-mode" value="merge" checked={pullMode === 'merge'} onChange={() => setPullMode('merge')} />
              <span>
                <strong>합치기</strong>
                <span className="caption">
                  이 기기와 서버의 기록을 합쳐요. 같은 기록이 양쪽에서 다르면 서버 쪽을 따르고, 이 기기에만 있는 기록은 서버에도 올려요.
                </span>
              </span>
            </label>
            <label className={`choice ${pullMode === 'replace' ? 'selected danger' : ''}`}>
              <input type="radio" name="pull-mode" value="replace" checked={pullMode === 'replace'} onChange={() => setPullMode('replace')} />
              <span>
                <strong>덮어쓰기</strong>
                <span className="choice-desc">이 기기의 기록과 별칭을 지우고 서버의 기록으로 바꿔요.</span>
                <span className="choice-warn">이 기기에만 있던 기록은 사라지고 되돌릴 수 없어요. 필요하면 먼저 백업 파일을 만들어 두세요.</span>
              </span>
            </label>
          </fieldset>
        </Dialog>

        <Dialog
          open={logoutOpen}
          title="로그아웃"
          busy={busy === 'logout'}
          onClose={() => setLogoutOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setLogoutOpen(false)} disabled={busy === 'logout'}>
                취소
              </button>
              <button
                type="button"
                className={`btn ${clearLocal ? 'btn-danger' : 'btn-primary'}`}
                disabled={busy === 'logout'}
                onClick={() =>
                  void run('logout', async () => {
                    // 이 기기 기록을 지우면 데이터가 통째로 바뀐다: 기다리던 보유 학생·즐겨찾기 저장 등이 앞 계정 값을 다시 쓰지 않게
                    if (clearLocal) invalidateData()
                    await cloud.logout(clearLocal)
                    setLogoutOpen(false)
                    setClearLocal(false)
                  })
                }
              >
                {busy === 'logout' ? <Spinner /> : <LogOut size={16} aria-hidden />}
                로그아웃
              </button>
            </>
          }
        >
          <p>서버의 기록은 그대로 남고, 다시 로그인하면 이어서 동기화해요.</p>
          <label className="check">
            <input type="checkbox" checked={clearLocal} onChange={(e) => setClearLocal(e.target.checked)} />이 기기의 기록도 지우기 (공용 PC에서 권장)
          </label>
          {clearLocal && window.api.platform === 'electron' && (
            <p className="caption">지금 데이터 폴더와 미러 폴더에 남은 직전 판(.bak)·임시 파일·복원 전 보관 폴더도 함께 지워요. 옮겨 둔 다른 데이터 폴더는 남겨요.</p>
          )}
        </Dialog>

        <ConfirmDialog
          open={confirm === 'delete'}
          title={phone ? '계정 지우기' : '계정 삭제'}
          danger
          confirmLabel="계정과 서버 기록 삭제"
          message={deleteMessage}
          onConfirm={() => run('delete', () => cloud.deleteAccount())}
          waitFor={phone}
          onClose={() => setConfirm(null)}
        />
        <ConfirmDialog
          open={confirm === 'switch'}
          title="이 계정 기록으로 바꾸기"
          danger
          confirmLabel="이 기기 기록 지우고 받기"
          message={<p>이 기기의 기록과 별칭을 지우고 {state.user?.name} 계정의 기록으로 채워요. 지운 기록은 되돌릴 수 없어요.</p>}
          onConfirm={() => run('switch', () => cloud.useThisAccount())}
          waitFor={phone}
          onClose={() => setConfirm(null)}
        />
      </>
    ) : null
  return { cloud, state, busy, run, exportServer, openPull, openLogout: () => setLogoutOpen(true), ask: setConfirm, dialogs }
}

/** 웹: Discord 로그인·서버 동기화 */
function CloudSection({ web }: { web: boolean }) {
  const { cloud, state, busy, run, exportServer, openPull, openLogout, ask, dialogs } = useCloudActions()
  if (!cloud || !state || state.status === 'off') return null
  const here = web ? '이 브라우저' : '이 PC'
  const signedIn = !!state.user && state.status !== 'signed-out'
  const synced = state.lastSyncedAt
    ? ` · ${new Date(state.lastSyncedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 동기화`
    : ''
  // 접힌 줄에도 문제를 먼저 보여 준다: 계정 불일치 > 동기화 실패 > 올리지 못한 기록
  const problem = !signedIn
    ? null
    : state.status === 'account-mismatch'
      ? '다른 계정의 기록이 있어요 · 확인 필요'
      : state.status === 'error'
        ? '동기화 실패 · 다시 시도해 주세요'
        : state.limited > 0
          ? `서버 한도로 ${state.limited}건을 올리지 못했어요`
          : null
  // 앱은 기본 브라우저로 사이트의 안내를 연다 (허용한 외부 주소)
  const privacy = (
    <a href={web ? `${import.meta.env.BASE_URL}privacy.html` : PRIVACY_URL} target="_blank" rel="noopener noreferrer">
      개인정보 안내
    </a>
  )

  return (
    <SettingRow
      id="cloud"
      title="계정과 동기화"
      value={problem ? `${state.user?.name ?? ''} · ${problem}` : signedIn ? `Discord · ${state.user?.name ?? ''}${synced}` : `로그인하지 않음 · ${here}에만 저장`}
      alert={!!problem}
    >
      {!signedIn ? (
        <>
          <p className="caption">
            Discord로 로그인하면 기록이 서버에도 저장돼요. {web ? '브라우저를 초기화하거나 다른 기기에서 열어도' : 'PC를 바꾸거나 웹 버전·휴대폰에서 열어도'} 로그인하면 그대로 이어서 쓸 수 있어요.
            로그인하지 않아도 지금처럼 {here}에 저장해서 쓸 수 있어요.
          </p>
          <ul className="tips">
            <li>
              <strong>서버에 올리는 것</strong>: 시즌, 전투 기록(학생·딜량·공격/방어·승패), 별칭, 설정(보유 학생·즐겨찾기 포함), 내 부대(이름·역할·편성), 인연 기록(당번·말 걸기·선물·생일 축하한 학생과 날짜), Discord 표시 이름. Discord 사용자 ID는 되돌릴 수 없는 값으로 바꿔서만 저장해요
            </li>
            <li>
              <strong>켰을 때만 잠가 올리는 것</strong>: 상대 이름·메모와 전투 연결. &quot;상대 기록 동기화&quot;를 켜면 이 기기 안에서 잠가 올리고, 서버에 저장된 사본은 운영자도 읽을 수 없어요
            </li>
            <li>
              <strong>올리지 않는 것</strong>: 스크린샷과 이미지, 이메일
            </li>
          </ul>
          {state.signingIn && !web ? (
            // 앱: 기본 브라우저에서 Discord 확인을 마치면 돌아온다 (main/cloud.ts)
            <div className="notice" role="status">
              <Spinner />
              <span>
                브라우저에서 Discord 로그인을 마쳐 주세요. 로그인된 Discord 계정이 맞는지 확인하고 승인하면 이 앱으로 돌아와요.
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => cloud.cancelLogin()}>
                취소
              </button>
            </div>
          ) : (
            <div className="settings-actions">
              <button type="button" className="btn btn-primary" onClick={() => cloud.login()}>
                <LogIn size={16} aria-hidden />
                Discord로 로그인
              </button>
              {privacy}
            </div>
          )}
          {!web && !state.signingIn && <p className="caption">기본 브라우저가 열려요. 브라우저에서 승인하면 이 앱에 로그인돼요.</p>}
        </>
      ) : state.status === 'account-mismatch' ? (
        <>
          <div className="notice warn" role="alert">
            <TriangleAlert size={14} aria-hidden />
            <span>
              이 기기에는 다른 계정으로 동기화하던 기록이 있어요. <strong>{state.user?.name}</strong> 계정으로 쓰려면 이 기기의 기록을 지우고 이 계정의 기록을 받아야
              해요. 필요하면 아래 백업에서 먼저 백업 파일을 만들어 두세요.
            </span>
          </div>
          <div className="settings-actions">
            <button type="button" className="btn btn-danger" disabled={!!busy} onClick={() => ask('switch')}>
              {busy === 'switch' ? <Spinner /> : <RefreshCw size={16} aria-hidden />}이 계정 기록으로 바꾸기
            </button>
            <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => void run('logout', () => cloud.logout(false))}>
              <LogOut size={16} aria-hidden />
              로그아웃
            </button>
          </div>
        </>
      ) : (
        <>
          <dl className="kv">
            <dt>계정</dt>
            <dd>
              <Cloud size={14} aria-hidden />
              {state.user?.name} (Discord)
            </dd>
            <dt>마지막 동기화</dt>
            <dd role="status">
              {state.status === 'syncing' ? '동기화 중…' : state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString('ko-KR') : '아직 안 함'}
              {state.status === 'error' && <span className="badge badge-lose">실패</span>}
            </dd>
          </dl>
          {state.limited > 0 && (
            <p className="notice warn" role="alert">
              <TriangleAlert size={14} aria-hidden />
              서버 저장 한도에 걸려 기록 {state.limited}건을 올리지 못했어요. 이 기기에는 그대로 있어요.
            </p>
          )}
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" disabled={!!busy || state.status === 'syncing'} onClick={() => void run('sync', () => cloud.syncNow())}>
              {busy === 'sync' || state.status === 'syncing' ? <Spinner /> : <RefreshCw size={16} aria-hidden />}
              지금 동기화
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!!busy || state.status === 'syncing'}
              onClick={() => openPull('merge')}
            >
              <CloudDownload size={16} aria-hidden />
              서버 기록 가져오기
            </button>
            <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={openLogout}>
              <LogOut size={16} aria-hidden />
              로그아웃
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!!busy}
              onClick={exportServer}
            >
              {busy === 'export' ? <Spinner /> : <Download size={16} aria-hidden />}
              서버 데이터 파일로 받기
            </button>
            <button type="button" className="btn btn-ghost danger-text" disabled={!!busy} onClick={() => ask('delete')}>
              <Trash2 size={16} aria-hidden />
              계정 삭제
            </button>
          </div>
          <p className="caption">
            같은 기록을 두 기기에서 고치면 나중에 동기화한 쪽이 남고, 지운 기록은 고친 기록보다 우선해요. 스크린샷 이미지는 각 기기에만 있어요. {privacy}
          </p>
          <h3>공유 통계에 보태는 시즌</h3>
          <SharedSeasonsList />
        </>
      )}

      {dialogs}
    </SettingRow>
  )
}

/** 웹: 상대 기록 동기화 (기기 안에서 잠가 올리는 금고, components/VaultSettings.tsx) */
function VaultRow() {
  const { view } = useVault()
  const cloud = window.api.cloud
  if (!cloud || cloud.getState().status === 'off') return null
  const s = vaultSummary(view)
  return (
    <SettingRow id="vault" title="상대 기록 동기화" value={s.text} alert={s.warn}>
      <VaultContent />
    </SettingRow>
  )
}

function ElectronStorage({ info }: { info: AppInfo }) {
  const { notify } = useApp()
  const open = async (which: 'primary' | 'mirror') => {
    try {
      await window.api.openDataFolder(which)
    } catch (e) {
      notify(`无法打开文件夹：${(e as Error).message}`, 'error')
    }
  }
  if (!info.paths) return null
  return (
    <SettingRow id="data" title="数据文件夹" value={<code className="path">{shortPath(info.paths.primary)}</code>}>
      <p className="caption">所有记录会同时保存在两个位置，即使一处被删除也可以从另一处恢复。</p>
      <dl className="kv wide">
        <dt>默认{info.paths.portable ? '（可执行文件旁）' : ''}</dt>
        <dd>
          <code className="path">{info.paths.primary}</code>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void open('primary')}>
            <FolderOpen size={14} aria-hidden />
            打开
          </button>
        </dd>
        <dt>镜像（%APPDATA%）</dt>
        <dd>
          <code className="path">{info.paths.mirror}</code>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void open('mirror')}>
            <FolderOpen size={14} aria-hidden />
            打开
          </button>
        </dd>
      </dl>
      {!info.primaryWritable && (
        <p className="notice warn" role="alert">
          <TriangleAlert size={14} aria-hidden />
          无法写入可执行文件旁的文件夹，因此只使用 %APPDATA% 文件夹。请将可执行文件移到可写目录。
        </p>
      )}
      {info.mirror?.restoredFromMirror && (
        <p className="notice" role="status">
          <CircleCheck size={14} aria-hidden />
          可执行文件旁没有数据，已从 %APPDATA% 的镜像恢复。
        </p>
      )}
      {info.mirror?.lastError && (
        <p className="notice warn" role="alert">
          <TriangleAlert size={14} aria-hidden />
          {info.mirror.lastError}
        </p>
      )}
    </SettingRow>
  )
}

/** 데이터 보관 내용 (PC 줄·휴대폰 시트) */
function WebStorageContent({ info }: { info: AppInfo }) {
  const { refreshInfo, notify, cloud } = useApp()
  const synced = !!cloud?.user && cloud.status !== 'signed-out' && cloud.status !== 'account-mismatch'
  const ws = info.webStorage
  if (!ws) return null
  const askPersist = async () => {
    try {
      const ok = (await navigator.storage?.persist?.()) ?? false
      await refreshInfo()
      notify(
        ok ? '浏览器已同意保留数据，不会自动清除。' : '浏览器未接受请求，建议经常创建备份文件。',
        ok ? 'success' : 'info',
      )
    } catch (e) {
      notify((e as Error).message, 'error')
    }
  }
  return (
    <>
      <p className="caption">
        {synced
          ? '记录会保存在本浏览器中，并同步到已登录账号。截图和基准图像仅保存在本浏览器。'
           : '不登录时，记录仅保存在本浏览器中，不会发送到服务器。清除网站数据或更换浏览器、设备后将无法看到，请创建备份文件或登录账号。'}
      </p>
      <dl className="kv">
        <dt>已使用</dt>
        <dd className="num">
          <HardDrive size={14} aria-hidden />
          {bytes(ws.usageBytes)}
          {ws.quotaBytes ? ` / ${bytes(ws.quotaBytes)}` : ''}
        </dd>
        <dt>保存方式</dt>
        <dd>{ws.persisted ? '保留不删除' : '空间不足时可能被浏览器清除'}</dd>
      </dl>
      {!ws.persisted && (
        <div className="notice warn notice-action" role="status">
          <TriangleAlert size={14} aria-hidden />
          <span>可以请求浏览器不要清除数据。若未获同意，请经常创建备份文件。</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void askPersist()}>
            请求保留
          </button>
        </div>
      )}
    </>
  )
}

function WebStorage({ info }: { info: AppInfo }) {
  const ws = info.webStorage
  if (!ws) return null
  return (
    <SettingRow id="data" title="数据存储" value={`已使用 ${bytes(ws.usageBytes)} · ${ws.persisted ? '保留不删除' : '可能被浏览器清除'}`}>
      <WebStorageContent info={info} />
    </SettingRow>
  )
}

/** 테마 · 색상 톤 고르기 (PC 줄·휴대폰 시트) */
function ThemeEditor({ web }: { web: boolean }) {
  const { settings, saveSettings } = useApp()
  const setTheme = (patch: Partial<ThemeSettings>) => void saveSettings({ ...settings, theme: { ...settings.theme, ...patch } })
  // 견본은 지금 보이는 모드의 색으로 (설정이 막 바뀐 렌더에서도 맞도록 DOM 대신 설정에서 계산)
  const isDark = resolveTheme(settings.theme.mode, window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark'
  return (
    <>
      <div className="field">
        <span className="field-label">主题</span>
        <Segmented<ThemeMode>
          label="主题"
          value={settings.theme.mode}
          onChange={(mode) => setTheme({ mode })}
          options={[
            { value: 'system', label: web ? '跟随系统设置' : '跟随 Windows 设置', icon: <Monitor size={14} aria-hidden /> },
            { value: 'light', label: '浅色', icon: <Sun size={14} aria-hidden /> },
            { value: 'dark', label: '深色', icon: <Moon size={14} aria-hidden /> },
          ]}
        />
      </div>
      <div className="field">
        <span className="field-label">配色风格</span>
        <PresetPicker value={settings.theme.preset} dark={isDark} onChange={(preset) => setTheme({ preset })} />
        <p className="caption">会改变按钮、选中状态和胜率条的颜色；胜负、进攻/防守的颜色保持不变。</p>
      </div>
    </>
  )
}

/** 테마 줄의 지금 값 (short: 휴대폰 줄의 짧은 값 "시스템 · 파랑") */
function themeValue(theme: ThemeSettings, web: boolean, short = false): string {
  const mode =
    theme.mode === 'system' ? (short ? '系统' : web ? '跟随系统设置' : '跟随 Windows 设置') : theme.mode === 'light' ? '浅色' : '深色'
  return `${mode} · ${THEME_PRESETS.find((p) => p.id === theme.preset)?.label ?? ''}`
}

/** 테마 · 색상 톤 */
function ThemeRow({ web }: { web: boolean }) {
  const { settings } = useApp()
  return (
    <SettingRow id="look" title="主题 · 配色" value={themeValue(settings.theme, web)}>
      <ThemeEditor web={web} />
    </SettingRow>
  )
}

/** 당번 (사이드바 메뉴 아래의 학생, components/Duty.tsx): 열 때마다 바뀜 / 직접 고름 / 끔 */
function DutyEditor() {
  const { roster, settings } = useApp()
  const phone = usePhone()
  const { duty, student } = useDuty()
  const [error, setError] = useState<string | null>(null)
  const save = (patch: Parameters<typeof updateDuty>[0]) => {
    setError(null)
    updateDuty(patch).catch((e: unknown) => setError((e as Error).message))
  }
  const released = roster.students.filter((s) => s.released[settings.server])
  const sorted = [...(released.length ? released : roster.students)].sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  const ownedSet = !!settings.owned?.length
  const favorites = dutyFavorites(roster.students, settings)
  if (!duty) return <Spinner label="读取中…" />
  return (
    <div className="duty-settings">
      <Segmented<DutyMode>
        label="值日"
        value={duty.mode}
        onChange={(mode) => save(mode === 'fixed' ? { mode, key: duty.key ?? student?.key ?? null } : { mode })}
        options={[
          { value: 'random', label: '每次打开随机更换' },
          { value: 'fixed', label: '手动选择' },
          { value: 'off', label: '不显示' },
        ]}
      />
      {duty.mode === 'random' && favorites.length > 0 && (
        <p className="duty-fav-note">
          <Star size={16} aria-hidden fill="currentColor" />
          <span>
            从收藏的 {favorites.length} 名学生中选择：{favorites.slice(0, 5).map((s) => s.name).join('、')}
            {favorites.length > 5 ? ` 等 ${favorites.length} 人` : ''}
          </span>
        </p>
      )}
      {duty.mode === 'random' && (
        <div className="field narrow-field">
          <label htmlFor="duty-pool">{favorites.length ? '移除全部收藏时由谁值日' : '由谁值日'}</label>
          <select id="duty-pool" className="select" value={duty.pool} onChange={(e) => save({ pool: e.target.value as DutyPool })}>
            <option value="owned">从已拥有学生中</option>
            <option value="all">从全部学生中</option>
          </select>
          {duty.pool === 'owned' && !ownedSet && <p className="caption">在学生名册中设置已拥有学生之前，会从全部学生中选择。</p>}
          {!favorites.length && <p className="caption">在学生名册、值日放大视图、学生抽取结果中点击收藏（星标）后，值日只会在这些学生中选择。</p>}
        </div>
      )}
      {duty.mode === 'fixed' && (
        <div className="field narrow-field">
          <label htmlFor="duty-student">值日学生</label>
          <select id="duty-student" className="select" value={duty.key ?? ''} onChange={(e) => save({ key: e.target.value || null })}>
            {!duty.key && <option value="">请选择学生</option>}
            {sorted.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <p className="caption">
        {duty.mode === 'off'
          ? `${phone ? '顶部栏和导入首页' : '侧边栏菜单下方'}不会显示值日。保存胜利时弹出的学生卡片、MomoTalk、空页面上的值日也不会显示。`
          : `${
              phone
                ? '显示在顶部栏右侧和导入首页。点击头像会打开气泡，点击气泡会关闭；点击“放大”可全屏查看。'
                 : '显示在侧边栏菜单下方。点击可看下一句台词，点击“放大”可全屏查看。'
            } 每次打开（刷新）都会更换值日学生；当天首次打开时，若今天有学生过生日会优先显示。空记录页面和读取截图时也会出现；保存胜利场次时，该场我方队伍的学生会说胜利台词。${student ? ` 当前值日：${student.name}` : ''}`}
      </p>
      <p className="caption">
        学生立绘、档案、台词会在首次查看时从 SchaleDB 获取并保存在本机（台词仅文字，不使用语音）。Blue Archive 及学生图像、台词的权利归
        NEXON Games 所有。值日设置仅保存在本机，不进入备份或同步；收藏则与已拥有学生一样会被备份和同步。
      </p>
    </div>
  )
}

/** 당번 줄의 값 (PC 설정 줄, 휴대폰 설정 줄) */
function useDutyValue(): string {
  const { roster, settings } = useApp()
  const { duty, student } = useDuty()
  const favorites = dutyFavorites(roster.students, settings).length
  return !duty
    ? ''
    : duty.mode === 'off'
      ? '不显示'
      : duty.mode === 'fixed'
        ? `手动选择 · ${student?.name ?? '未选择学生'}`
        : `열 때마다 바뀜${favorites ? ` · 즐겨찾기 ${favorites}명` : ''}${student ? ` · 지금 ${student.name}` : ''}`
}

function DutyRow() {
  const value = useDutyValue()
  return (
    <SettingRow id="duty" title="值日" value={value}>
      <DutyEditor />
    </SettingRow>
  )
}

function ServerEditor() {
  const { settings, saveSettings } = useApp()
  return (
    <div className="field narrow-field">
        <label htmlFor="server">仅比较在该服务器已实装的学生</label>
        <select id="server" className="select" value={settings.server} onChange={(e) => void saveSettings({ ...settings, server: e.target.value as ServerRegion })}>
          <option value="global">国际服（含韩服）</option>
          <option value="jp">日服</option>
        </select>
      </div>
  )
}

function ServerRow() {
  const { settings } = useApp()
  return (
    <SettingRow id="server" title="识别目标服务器" value={settings.server === 'jp' ? '日服' : '国际服（含韩服）'}>
      <ServerEditor />
    </SettingRow>
  )
}

/** OCR 识别语言组编辑器：每组一张卡片，勾选语言；每组对应一个 tesseract worker，组间并发识别 */
function OcrGroupsEditor() {
  const { settings, saveSettings, notify } = useApp()
  const langs = availableOcrLangs()
  const savedKey = resolveOcrGroups(settings.ocrGroups).join('|')
  const [groups, setGroups] = useState<string[]>(() => resolveOcrGroups(settings.ocrGroups))

  useEffect(() => {
    setGroups(resolveOcrGroups(settings.ocrGroups))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey])

  const persist = async (next: string[]) => {
    const norm = normalizeOcrGroups(next)
    setGroups(norm)
    try {
      await saveSettings({ ...settings, ocrGroups: norm })
    } catch (e) {
      notify((e as Error).message, 'error')
    }
  }

  const toggleLang = (gi: number, lang: string) => {
    const tokens = groups[gi].split('+')
    if (tokens.includes(lang) && tokens.length <= 1) return
    const nextTokens = tokens.includes(lang) ? tokens.filter((l) => l !== lang) : [...tokens, lang]
    // 组内语言按固定顺序排列，避免勾选顺序产生重复分组
    const ordered = langs.filter((l) => nextTokens.includes(l))
    void persist(groups.map((g, i) => (i === gi ? ordered.join('+') : g)))
  }

  const addGroup = () => {
    const used = new Set(groups.flatMap((g) => g.split('+')))
    const pick = langs.find((l) => !used.has(l)) ?? langs[0]
    if (!pick) return
    void persist([...groups, pick])
  }

  const removeGroup = (gi: number) => {
    if (groups.length <= 1) return
    void persist(groups.filter((_, i) => i !== gi))
  }

  return (
    <div className="ocr-groups">
      <p className="caption">每个识别组是一个独立的识别模型，组间同时识别并按置信度合并候选。组数越多首次加载越慢、占用内存越高（最多 {MAX_OCR_GROUPS} 组）。</p>
      {groups.map((g, gi) => {
        const tokens = g.split('+')
        return (
          <section key={gi} className="card ocr-group" aria-label={`OCR 识别组 ${gi + 1}`}>
            <div className="ocr-group-head">
              <strong>识别组 {gi + 1}</strong>
              <button type="button" className="btn btn-ghost btn-sm" disabled={groups.length <= 1} onClick={() => removeGroup(gi)}>
                <Trash2 size={14} aria-hidden />
                删除
              </button>
            </div>
            <div className="ocr-group-langs">
              {langs.map((lang) => {
                const on = tokens.includes(lang)
                const only = on && tokens.length <= 1
                return (
                  <label key={lang} className="check" title={only ? '每组至少保留一种语言' : undefined}>
                    <input type="checkbox" checked={on} disabled={only} onChange={() => toggleLang(gi, lang)} />
                    {OCR_LANG_LABELS[lang]}
                  </label>
                )
              })}
            </div>
          </section>
        )
      })}
      <button type="button" className="btn btn-secondary btn-sm" disabled={groups.length >= MAX_OCR_GROUPS} onClick={addGroup}>
        添加识别组
      </button>
    </div>
  )
}

/** OCR 识别语言行（PC 设置） */
function OcrGroupsRow() {
  const { settings } = useApp()
  return (
    <SettingRow id="ocr-groups" title="OCR 识别语言" value={ocrGroupSummary(settings.ocrGroups)}>
      <OcrGroupsEditor />
    </SettingRow>
  )
}

function TipsList() {
  return (
      <ul className="tips">
        <li>请在战术对抗赛 → 对战记录 → 点击<strong>报告</strong>按钮后出现的详情画面截图。列表画面中没有编成信息。</li>
        <li>请关闭 Discord 覆盖层后截图。头像或文字被遮挡可能导致识别错误。</li>
        <li>窗口模式（16:9、4:3）和全屏都可以。窗口越小文字越小，建议尽量使用较大的窗口。</li>
        <li>左侧始终是截图者本人，右侧是对手。进攻/防守通过剑/盾图标判断。</li>
      </ul>
  )
}

function TipsRow() {
  return (
    <SettingRow id="tips" title="截图说明" value="报告详情画面 · 关闭覆盖层 · 16:9/4:3 均可">
      <TipsList />
    </SettingRow>
  )
}

function CommunityContent() {
  return (
    <>
      <p className="caption">
        {COMMUNITY_URL
          ? '公告、提问和问题反馈请在 Discord 服务器提交。上传截图时请遮挡对手昵称。'
           : '提问或反馈问题请使用 GitHub 仓库。上传截图时请遮挡对手昵称。'}
      </p>
      <div className="settings-actions">
        {COMMUNITY_URL && (
          <a className="btn btn-secondary" href={COMMUNITY_URL} target="_blank" rel="noopener noreferrer">
            <MessagesSquare size={16} aria-hidden />
            加入 Discord 服务器
            <ExternalLink size={14} aria-hidden />
          </a>
        )}
        <a className="btn btn-ghost" href={PROJECT_URL} target="_blank" rel="noopener noreferrer">
          <GitHubMark size={16} />
          내려받기·사용 안내 (GitHub)
          <ExternalLink size={14} aria-hidden />
        </a>
      </div>
    </>
  )
}

function CommunityRow() {
  return (
    <SettingRow id="community" title="社区与反馈" value={COMMUNITY_URL ? 'Discord 서버 · GitHub' : 'GitHub'}>
      <CommunityContent />
    </SettingRow>
  )
}

function VersionRow({ info }: { info: AppInfo }) {
  return (
    <div className="setting-row static">
      <span className="setting-name">版本</span>
      <span className="setting-value version-value">
        <span className="num">{info.version}</span>
        <BetaBadge />
      </span>
    </div>
  )
}

export function SettingsPage() {
  const { info } = useApp()
  const phone = usePhone()
  const web = info?.platform === 'web'
  if (phone) return <SettingsPhone web={web} />

  return (
    <div className="page settings-list">
      <h1 className="visually-hidden">设置</h1>

      <SettingGroup id="look" title="界面">
        <ThemeRow web={web} />
        <DutyRow />
      </SettingGroup>

      <SettingGroup id="recognize" title="识别">
        <ServerRow />
        <OcrGroupsRow />
        <NicknameOcrRow />
        <TipsRow />
      </SettingGroup>

      <SettingGroup id="data" title="数据">
        {info && (web ? <WebStorage info={info} /> : <ElectronStorage info={info} />)}
        <BackupSection web={web} />
      </SettingGroup>

      <SettingGroup id="about" title="账号 · 信息">
        <CloudSection web={web} />
        <VaultRow />
        <CommunityRow />
        {info && <VersionRow info={info} />}
      </SettingGroup>
    </div>
  )
}

const DAY_MS = 86_400_000

/** 휴대폰 "계정" 시트: 동기화·로그아웃·삭제는 위 칸과 위험 구역에 있으므로 여기는 계정 정보·서버 데이터 받기·공유 시즌·개인정보 안내 */
function PhoneAccountContent({ c }: { c: ReturnType<typeof useCloudActions> }) {
  const state = c.state!
  const signedIn = !!state.user && state.status !== 'signed-out'
  const privacy = (
    <a href={`${import.meta.env.BASE_URL}privacy.html`} target="_blank" rel="noopener noreferrer">
      개인정보 안내
    </a>
  )
  return (
    <div className="pfilter-form">
      {!signedIn ? (
        <>
          <p className="caption">
            Discord로 로그인하면 기록이 서버에도 저장돼요. 브라우저를 초기화하거나 다른 기기에서 열어도 로그인하면 그대로 이어서 쓸 수 있어요.
          </p>
          <ul className="tips">
            <li>
              <strong>서버에 올리는 것</strong>: 시즌, 전투 기록(학생·딜량·공격/방어·승패), 별칭, 설정(보유 학생·즐겨찾기 포함), 내 부대(이름·역할·편성), 인연 기록(당번·말 걸기·선물·생일 축하한 학생과 날짜), Discord 표시 이름. Discord 사용자 ID는 되돌릴 수 없는 값으로 바꿔서만 저장해요
            </li>
            <li>
              <strong>켰을 때만 잠가 올리는 것</strong>: 상대 이름·메모와 전투 연결. &quot;상대 기록 동기화&quot;를 켜면 이 기기 안에서 잠가 올리고, 서버에 저장된 사본은 운영자도 읽을 수 없어요
            </li>
            <li>
              <strong>올리지 않는 것</strong>: 스크린샷과 이미지, 이메일
            </li>
          </ul>
          <p className="caption">{privacy}</p>
        </>
      ) : state.status === 'account-mismatch' ? (
        <div className="notice warn" role="alert">
          <TriangleAlert size={14} aria-hidden />
          <span>
            이 기기에는 다른 계정으로 동기화하던 기록이 있어요. <strong>{state.user?.name}</strong> 계정으로 쓰려면 위의 &quot;이 계정 기록으로&quot;를 눌러 이 기기의 기록을 지우고 이
            계정의 기록을 받아야 해요. 필요하면 먼저 백업 파일을 만들어 두세요.
          </span>
        </div>
      ) : (
        <>
          <dl className="kv">
            <dt>계정</dt>
            <dd>
              <Cloud size={14} aria-hidden />
              {state.user?.name} (Discord)
            </dd>
            <dt>마지막 동기화</dt>
            <dd>{state.status === 'syncing' ? '동기화 중…' : state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString('ko-KR') : '아직 안 함'}</dd>
          </dl>
          {state.limited > 0 && (
            <p className="notice warn" role="alert">
              <TriangleAlert size={14} aria-hidden />
              서버 저장 한도에 걸려 기록 {state.limited}건을 올리지 못했어요. 이 기기에는 그대로 있어요.
            </p>
          )}
          <div className="settings-actions">
            <button type="button" className="btn btn-secondary" disabled={!!c.busy} onClick={c.exportServer}>
              {c.busy === 'export' ? <Spinner /> : <Download size={16} aria-hidden />}
              서버 데이터 파일로 받기
            </button>
          </div>
          <p className="caption">
            같은 기록을 두 기기에서 고치면 나중에 동기화한 쪽이 남고, 지운 기록은 고친 기록보다 우선해요. 스크린샷 이미지는 각 기기에만 있어요. {privacy}
          </p>
          <h3 className="pfilter-label">공유 통계에 보태는 시즌</h3>
          <SharedSeasonsList />
        </>
      )}
    </div>
  )
}

/** 휴대폰 설정 줄: 아이콘 · 이름(· 한 줄 설명) · 값 · › (누르면 시트) */
function PRow({ icon, title, desc, value, warn = false, onClick }: { icon: ReactNode; title: string; desc?: ReactNode; value?: ReactNode; warn?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="pset-row" onClick={onClick}>
      <span className="pset-icon" aria-hidden>
        {icon}
      </span>
      <span className="pset-row-text">
        <span className="pset-row-t">{title}</span>
        {desc && <span className="caption">{desc}</span>}
      </span>
      {value && (
        <span className={`pset-row-v ${warn ? 'warn' : ''}`}>
          {warn && <TriangleAlert size={14} aria-hidden />}
          {value}
        </span>
      )}
      <ChevronRight size={16} aria-hidden className="pset-chev" />
    </button>
  )
}
type PSheet = 'theme' | 'duty' | 'server' | 'ocr' | 'tips' | 'data' | 'community' | 'account' | 'vault'
const SHEET_TITLE: Record<PSheet, string> = {
  vault: '同步对手记录',
  theme: '主题 · 配色',
  duty: '值日',
  server: '识别目标服务器',
  ocr: 'OCR 识别语言',
  tips: '截图说明',
  data: '存储空间',
  community: '社区与反馈',
  account: '账号',
}

/** 휴대폰 설정 (시안 09 C): 자주 쓰는 것 → 화면·인식 → 데이터 → 정보 → 위험 구역 */
function SettingsPhone({ web }: { web: boolean }) {
  const { info, settings } = useApp()
  const [sheet, setSheet] = useState<PSheet | null>(null)
  const [ocr, setOcr] = useState(importNicknameOcrOn)
  const ws = info?.webStorage ?? null
  const b = useBackupActions(web, true)
  const c = useCloudActions(true, { run: () => void b.exportNow(), busy: b.busy === 'export' })
  const state = c.state
  const cloudOn = !!c.cloud && !!state && state.status !== 'off'
  const signedIn = cloudOn && !!state.user && state.status !== 'signed-out'
  const mismatch = state?.status === 'account-mismatch'
  const syncing = state?.status === 'syncing' || c.busy === 'sync'
  const days = b.lastBackup ? Math.floor((Date.now() - Date.parse(b.lastBackup)) / DAY_MS) : null
  const backupWarn = b.localOnly && b.stale
  const vault = vaultSummary(useVault().view)
  const dutyValue = useDutyValue()
  const danger: Array<{ id: string; icon: ReactNode; title: string; desc: string; onClick: () => void; strong?: boolean }> = [
    ...(signedIn && !mismatch
      ? [
          { id: 'logout', icon: <LogOut size={18} aria-hidden />, title: '로그아웃', desc: '서버 기록은 남아요 · 이 기기 기록은 고를 수 있음', onClick: c.openLogout },
          { id: 'replace', icon: <CloudDownload size={18} aria-hidden />, title: '서버 기록으로 덮어쓰기', desc: '이 기기에만 있던 기록이 사라져요', onClick: () => c.openPull('replace') },
        ]
      : []),
    { id: 'restore', icon: <Upload size={18} aria-hidden />, title: '从备份恢复', desc: '用备份文件内容替换当前数据', onClick: b.pick },
    ...(signedIn && !mismatch
      ? [{ id: 'delete', icon: <Trash2 size={18} aria-hidden />, title: '계정 지우기', desc: '서버의 이 계정 기록 · 되돌릴 수 없음', onClick: () => c.ask('delete'), strong: true }]
      : []),
  ]

  return (
    <div className="page settings-list psettings">
      <h1 className="visually-hidden">设置</h1>

      <div className="setting-group" role="group" aria-labelledby="grp-often">
        <h2 id="grp-often" className="setting-group-title">
          常用功能
        </h2>
        <div className="pset-duo">
          {cloudOn && (
            <section className="card pset-card" aria-labelledby="pset-sync">
              <h3 id="pset-sync" className="pset-card-head">
                <span className="pall-icon" aria-hidden>
                  <Cloud size={16} />
                </span>
                동기화
              </h3>
              <p className={`pset-status ${!signedIn || mismatch || state.status === 'error' ? 'warn' : 'ok'}`} role="status">
                {!signedIn ? (
                  '로그인하지 않음'
                ) : mismatch ? (
                  <>
                    <TriangleAlert size={14} aria-hidden />
                    다른 계정 기록 · 확인 필요
                  </>
                ) : state.status === 'error' ? (
                  <>
                    <TriangleAlert size={14} aria-hidden />
                    동기화 실패
                  </>
                ) : syncing ? (
                  '동기화 중…'
                ) : state.lastSyncedAt ? (
                  <>
                    <Check size={14} aria-hidden />
                    {shortDateTime(state.lastSyncedAt)} 동기화됨
                  </>
                ) : (
                  '아직 동기화 전'
                )}
              </p>
              <p className="caption">{signedIn ? `${state.user?.name ?? ''} · Discord` : '이 브라우저에만 저장'}</p>
              {!signedIn ? (
                <button type="button" className="btn btn-primary" onClick={() => c.cloud!.login()}>
                  <LogIn size={16} aria-hidden />
                  Discord로 로그인
                </button>
              ) : mismatch ? (
                <button type="button" className="btn btn-danger" disabled={!!c.busy} onClick={() => c.ask('switch')}>
                  {c.busy === 'switch' ? <Spinner /> : <RefreshCw size={16} aria-hidden />}이 계정 기록으로
                </button>
              ) : (
                <button type="button" className="btn btn-primary" disabled={!!c.busy || syncing} onClick={() => void c.run('sync', () => c.cloud!.syncNow())}>
                  {syncing ? <Spinner /> : <RefreshCw size={16} aria-hidden />}
                  지금 동기화
                </button>
              )}
            </section>
          )}
          <section className="card pset-card" aria-labelledby="pset-backup">
            <h3 id="pset-backup" className="pset-card-head">
              <span className="pall-icon" aria-hidden>
                <Download size={16} />
              </span>
              备份
            </h3>
            <p className={`pset-status ${backupWarn ? 'warn' : 'ok'}`}>
              {backupWarn && <TriangleAlert size={14} aria-hidden />}
              {!backupWarn && days !== null && <Check size={14} aria-hidden />}
              {days === null ? '尚未备份' : days === 0 ? '今天创建' : `${days} 天前`}
            </p>
            <p className="caption">{b.lastBackup ? `上次 ${shortDateTime(b.lastBackup)}` : '将所有记录导出为一个 ZIP 文件'}</p>
            <button type="button" className="btn btn-secondary" onClick={() => void b.exportNow()} disabled={!!b.busy}>
              {b.busy === 'export' ? <Spinner /> : <Download size={16} aria-hidden />}
              创建备份
            </button>
          </section>
        </div>
        {b.result && (
          <p className="notice" role="status">
            <CircleCheck size={14} aria-hidden />
            {b.result}
          </p>
        )}
        {cloudOn && (
          <div className="setting-list">
            {signedIn && !mismatch && (
              <PRow icon={<CloudDownload size={18} />} title="서버 기록 합치기" desc="이 기기와 서버 기록을 합쳐요 · 지우지 않음" onClick={() => c.openPull('merge')} />
            )}
            {signedIn && !mismatch && (
              <PRow icon={<Lock size={18} />} title="상대 기록 동기화" desc="상대 이름·메모를 잠가서 기기 사이에" value={vault.text} warn={vault.warn} onClick={() => setSheet('vault')} />
            )}
            <PRow
              icon={<User size={18} />}
              title="계정"
              desc={signedIn ? '서버 데이터 받기 · 공유 통계 시즌 · 개인정보 안내' : '로그인하면 서버에도 저장해요'}
              warn={mismatch || (state?.limited ?? 0) > 0}
              value={mismatch ? '확인 필요' : (state?.limited ?? 0) > 0 ? '한도' : undefined}
              onClick={() => setSheet('account')}
            />
          </div>
        )}
      </div>

      <div className="setting-group" role="group" aria-labelledby="grp-look">
        <h2 id="grp-look" className="setting-group-title">
          界面 · 识别
        </h2>
        <div className="setting-list">
          <PRow icon={<Palette size={18} />} title="主题" value={themeValue(settings.theme, web, true)} onClick={() => setSheet('theme')} />
          <PRow icon={<UserRound size={18} />} title="值日" value={dutyValue} onClick={() => setSheet('duty')} />
          <PRow icon={<Globe size={18} />} title="识别目标服务器" value={settings.server === 'jp' ? '日服' : '国际服'} onClick={() => setSheet('server')} />
          <PRow icon={<Languages size={18} />} title="OCR 识别语言" value={ocrGroupSummary(settings.ocrGroups)} onClick={() => setSheet('ocr')} />
          <label className="pset-row">
            <span className="pset-icon" aria-hidden>
              <Users size={18} />
            </span>
            <span className="pset-row-text">
              <span className="pset-row-t">导入时识别对手</span>
              <span className="caption">按昵称·档案推荐对手</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="pswitch"
              checked={ocr}
              onChange={(e) => {
                setOcr(e.target.checked)
                setImportNicknameOcr(e.target.checked)
              }}
            />
          </label>
          <PRow icon={<Camera size={18} />} title="截图说明" value="4 条" onClick={() => setSheet('tips')} />
        </div>
      </div>

      {ws && (
        <div className="setting-group" role="group" aria-labelledby="grp-data">
          <h2 id="grp-data" className="setting-group-title">
            数据
          </h2>
          <div className="setting-list">
            <PRow
              icon={<Database size={18} />}
              title="存储空间"
              desc={`${bytes(ws.usageBytes)}${ws.quotaBytes ? ` / ${bytes(ws.quotaBytes)}` : ''}`}
              value={ws.persisted ? '已保留' : '可能被清除'}
              warn={!ws.persisted}
              onClick={() => setSheet('data')}
            />
          </div>
        </div>
      )}

      <div className="setting-group" role="group" aria-labelledby="grp-about">
        <h2 id="grp-about" className="setting-group-title">
          信息
        </h2>
        <div className="setting-list">
          <PRow icon={<MessagesSquare size={18} />} title="社区与反馈" value={COMMUNITY_URL ? 'Discord · GitHub' : 'GitHub'} onClick={() => setSheet('community')} />
          {info && (
            <div className="pset-row static">
              <span className="pset-icon" aria-hidden>
                <Info size={18} />
              </span>
              <span className="pset-row-text">
                <span className="pset-row-t">版本</span>
              </span>
              <span className="pset-row-v">
                <span className="num">{info.version}</span>
                <BetaBadge />
              </span>
            </div>
          )}
        </div>
      </div>

      <section className="card pdanger" aria-labelledby="pset-danger">
        <h2 id="pset-danger" className="pdanger-head">
          <TriangleAlert size={16} aria-hidden />
          危险操作
          <span className="caption">点击后会先确认</span>
        </h2>
        <ul className="pdanger-list">
          {danger.map((d) => (
            <li key={d.id}>
              <button type="button" className={`pdanger-row ${d.strong ? 'strong' : ''}`} onClick={d.onClick} disabled={!!c.busy || !!b.busy}>
                <span className="pdanger-icon" aria-hidden>
                  {d.icon}
                </span>
                <span className="pset-link-text">
                  <strong>{d.title}</strong>
                  <span className="caption">{d.desc}</span>
                </span>
                <ChevronRight size={16} aria-hidden className="muted" />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <Dialog open={!!sheet} title={sheet ? SHEET_TITLE[sheet] : ''} onClose={() => setSheet(null)}>
        <div className="pfilter-form psettings-sheet">
          {sheet === 'theme' && <ThemeEditor web={web} />}
          {sheet === 'duty' && <DutyEditor />}
          {sheet === 'server' && <ServerEditor />}
          {sheet === 'ocr' && <OcrGroupsEditor />}
          {sheet === 'tips' && <TipsList />}
          {sheet === 'data' && info && <WebStorageContent info={info} />}
          {sheet === 'community' && <CommunityContent />}
          {sheet === 'account' && cloudOn && <PhoneAccountContent c={c} />}
          {sheet === 'vault' && cloudOn && <VaultContent />}
        </div>
      </Dialog>
      {c.dialogs}
      {b.parts}
    </div>
  )
}
