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
  CircleCheck,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Languages,
  MessagesSquare,
  Monitor,
  Moon,
  Palette,
  Star,
  Sun,
  Trash2,
  TriangleAlert,
  Upload,
  UserRound,
  Users,
} from 'lucide-react'
import type { ServerRegion } from '../../../shared/types'
import type { AppInfo } from '../../../preload/api'
import { THEME_PRESETS, resolveTheme, type ThemeMode, type ThemePresetId, type ThemeSettings } from '../../../shared/theme'
import { useApp } from '../lib/store'
import { bytes, downloadBytes, fileStamp, shortDateTime } from '../lib/format'
import { MAX_BACKUP_BYTES } from '../../../core/backup'
import { COMMUNITY_URL, PROJECT_URL } from '../../../shared/constants'
import { BetaBadge, ConfirmDialog, Dialog, GitHubMark, Segmented, Spinner } from '../components/ui'
import { importNicknameOcrOn, setImportNicknameOcr } from '../lib/opponentHints'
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
  const { battles, opponents, notify, reload, invalidateData } = useApp()
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [lastBackup, setLastBackup] = useState(readLastBackup)
  // 이 기기에만 있는 것: 서버가 없으므로 기록 전부 (상대 이름·메모와 전투 연결 포함)
  const localOnly = opponents.opponents.length > 0 || Object.keys(opponents.links).length > 0 || battles.length > 0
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
  const { refreshInfo, notify } = useApp()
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
      <p className="caption">记录仅保存在本浏览器中，不会发送到服务器。清除网站数据或更换浏览器、设备后将无法看到，请经常创建备份文件。</p>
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
        <CommunityRow />
        {info && <VersionRow info={info} />}
      </SettingGroup>
    </div>
  )
}

const DAY_MS = 86_400_000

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
type PSheet = 'theme' | 'duty' | 'server' | 'ocr' | 'tips' | 'data' | 'community'
const SHEET_TITLE: Record<PSheet, string> = {
  theme: '主题 · 配色',
  duty: '值日',
  server: '识别目标服务器',
  ocr: 'OCR 识别语言',
  tips: '截图说明',
  data: '存储空间',
  community: '社区与反馈',
}

/** 휴대폰 설정 (시안 09 C): 자주 쓰는 것 → 화면·인식 → 데이터 → 정보 → 위험 구역 */
function SettingsPhone({ web }: { web: boolean }) {
  const { info, settings } = useApp()
  const [sheet, setSheet] = useState<PSheet | null>(null)
  const [ocr, setOcr] = useState(importNicknameOcrOn)
  const ws = info?.webStorage ?? null
  const b = useBackupActions(web, true)
  const days = b.lastBackup ? Math.floor((Date.now() - Date.parse(b.lastBackup)) / DAY_MS) : null
  const backupWarn = b.localOnly && b.stale
  const dutyValue = useDutyValue()
  const danger: Array<{ id: string; icon: ReactNode; title: string; desc: string; onClick: () => void; strong?: boolean }> = [
    { id: 'restore', icon: <Upload size={18} aria-hidden />, title: '从备份恢复', desc: '用备份文件内容替换当前数据', onClick: b.pick },
  ]

  return (
    <div className="page settings-list psettings">
      <h1 className="visually-hidden">设置</h1>

      <div className="setting-group" role="group" aria-labelledby="grp-often">
        <h2 id="grp-often" className="setting-group-title">
          常用功能
        </h2>
        <div className="pset-duo">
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
              <button type="button" className={`pdanger-row ${d.strong ? 'strong' : ''}`} onClick={d.onClick} disabled={!!b.busy}>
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
        </div>
      </Dialog>
      {b.parts}
    </div>
  )
}
