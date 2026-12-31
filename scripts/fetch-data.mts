// 构建期数据抓取：从 SchaleDB 抓取学生数据（主语言 + 多语言名）、技能、羁绊与图片，
// 生成纯静态文件到 .web-public/data/（随 build:web 一起打包，运行时不请求任何第三方地址）。
//
// 用法：npm run fetch-data [-- --lang zh --voice-lang cn --name-langs cn,zh,tw,jp,en,kr --no-portraits --force-icons --offline]
// - 原始 JSON 缓存在 .cache/schale/；--offline 时只用缓存（不发网络请求）。
// - 图片已存在且为合法 WebP 时跳过；失败率 > 5% 时退出码非 0（已成功的产物保留，缓存供下次补齐）。
// - 校验失败（HTTP 非 2xx、学生数过少、格式变化）直接退出，不用残缺数据覆盖旧产物。

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveAppConfig } from '../app.config'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = join(ROOT, '.cache', 'schale')
const OUT_DIR = join(ROOT, '.web-public', 'data')

const ALL_LANGS = ['cn', 'zh', 'tw', 'jp', 'en', 'kr'] as const
const SCHALE_DATA = 'https://schaledb.com/data'
const SCHALE_IMAGES = 'https://schaledb.com/images'
const HEADERS = { 'user-agent': 'BA-Plana-Report-Rev data fetch (+https://github.com/Agent-0808/BA-Plana-Report-Rev)' }
const MIN_STUDENTS = 100
const MAX_NAME = 64   // 与 src/shared/roster.ts 的校验一致
const MAX_STUDENT_ID = 9_999_999
const ICON_NAME = /^[A-Za-z0-9_]{1,80}$/ // 与 src/shared/skills.ts SKILL_ICON_NAME 一致

export interface FetchOptions {
  lang: string
  /** 缘分台词（voice 文本）所用语言 */
  voiceLang: string
  nameLangs: string[]
  portraits: boolean
  forceIcons: boolean
  offline: boolean
}

export function parseArgs(argv: string[], defaultLang: string, defaultVoiceLang = 'cn'): FetchOptions {
  const opts: FetchOptions = { lang: defaultLang, voiceLang: defaultVoiceLang, nameLangs: [...ALL_LANGS], portraits: true, forceIcons: false, offline: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--lang') opts.lang = argv[++i] ?? defaultLang
    else if (a === '--voice-lang') opts.voiceLang = argv[++i] ?? defaultVoiceLang
    else if (a === '--name-langs') opts.nameLangs = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--no-portraits') opts.portraits = false
    else if (a === '--force-icons') opts.forceIcons = true
    else if (a === '--offline') opts.offline = true
    else if (a.startsWith('--')) throw new Error(`未知参数: ${a}`)
  }
  if (!ALL_LANGS.includes(opts.lang as (typeof ALL_LANGS)[number])) throw new Error(`不支持的语言: ${opts.lang}（可选 ${ALL_LANGS.join('/')}）`)
  if (!ALL_LANGS.includes(opts.voiceLang as (typeof ALL_LANGS)[number])) throw new Error(`不支持的语言: ${opts.voiceLang}（可选 ${ALL_LANGS.join('/')}）`)
  for (const l of opts.nameLangs) if (!ALL_LANGS.includes(l as (typeof ALL_LANGS)[number])) throw new Error(`不支持的语言: ${l}`)
  return opts
}

// ── 网络与缓存 ─────────────────────────────────────────

async function fetchText(url: string, timeoutMs: number): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) })
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`)
      return await res.text()
    } catch (e) {
      // 网络抖动重试一次；HTTP 错误不重试
      if (attempt < 2 && !(e as Error).message.startsWith('HTTP ')) continue
      throw e
    }
  }
}

/** 读 JSON：在线时总是重新抓取并更新缓存；--offline 只读缓存 */
async function loadJson<T>(rel: string, url: string, offline: boolean, timeoutMs = 60_000): Promise<T> {
  const file = join(CACHE_DIR, rel)
  if (offline) {
    if (!existsSync(file)) throw new Error(`--offline 但缺少缓存: ${rel}`)
    return JSON.parse(readFileSync(file, 'utf8')) as T
  }
  const text = await fetchText(url, timeoutMs)
  let parsed: T
  try {
    parsed = JSON.parse(text) as T
  } catch {
    throw new Error(`JSON 解析失败: ${url}`)
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return parsed
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// ── 字段裁剪（对齐上游 .github/scripts/sync-students.mjs） ────────────

const ATTRS = ['BulletType', 'ArmorType', 'WeaponType', 'Cover', 'Range', 'Position', 'TacticRole', 'School', 'StreetBattleAdaptation', 'OutdoorBattleAdaptation', 'IndoorBattleAdaptation']
const pickAttrs = (s: Record<string, unknown>) => Object.fromEntries(ATTRS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]))
const SKILL_KINDS = ['Ex', 'Public', 'Passive', 'ExtraPassive', 'WeaponPassive', 'GearPublic']
const pickSkill = (v: unknown) =>
  isObj(v) ? Object.fromEntries(['Name', 'Desc', 'Parameters', 'Cost', 'Icon'].filter((k) => v[k] !== undefined).map((k) => [k, v[k]])) : undefined
const pickSkills = (s: Record<string, unknown>) => {
  const skills = isObj(s.Skills) ? s.Skills : {}
  return Object.fromEntries(SKILL_KINDS.filter((k) => skills[k]).map((k) => [k, pickSkill(skills[k])]))
}

// 台词分组（与 src/shared/bond.ts LINE_GROUPS 一致），不含老师生日 UILobbyUserBDay
const LINE_GROUPS: Record<string, string> = {
  UILobbyEnter: 'enter',
  UILobbyIdle: 'idle',
  UILobbyStudentBDay: 'birthday',
  UILobbyHalloween: 'halloween',
  UILobbyXmas: 'xmas',
  UILobbyNewYear: 'newyear',
  CharacterGetIdle: 'join',
  TacticVictory: 'tacticWin',
  BattleVictory: 'battleWin',
  FormationIn: 'formation',
  RelationshipUp: 'bondUp',
}
const cleanText = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim()
  return s || undefined
}
/** 同名分组（如 UILobbyIdle2 出现多次）合成一段连续台词 */
export function pickLines(v: unknown): Record<string, string[][]> {
  const groups = new Map<string, { kind: string; parts: string[] }>()
  const entries = isObj(v) ? [v.Normal, v.Battle, v.Lobby, v.Event].flatMap((g) => (Array.isArray(g) ? g : [])) : []
  for (const e of entries) {
    if (!isObj(e) || typeof e.Group !== 'string') continue
    const kind = LINE_GROUPS[e.Group.replace(/\d+$/, '')]
    const t = cleanText(e.Transcription)
    if (!kind || !t) continue
    let g = groups.get(e.Group)
    if (!g) {
      g = { kind, parts: [] }
      groups.set(e.Group, g)
    }
    if (g.parts.length < 8) g.parts.push(t)
  }
  const out: Record<string, string[][]> = {}
  for (const { kind, parts } of groups.values()) (out[kind] ??= []).push(parts)
  return out
}

const pickProfile = (s: Record<string, unknown>, localization: Record<string, unknown> | null) => {
  const md = typeof s.BirthDay === 'string' ? /^(\d{1,2})\/(\d{1,2})$/.exec(s.BirthDay.trim()) : null
  const school = typeof s.School === 'string' ? s.School : undefined
  const club = typeof s.Club === 'string' ? s.Club : undefined
  return {
    familyName: cleanText(s.FamilyName),
    personalName: cleanText(s.PersonalName),
    schoolYear: cleanText(s.SchoolYear),
    age: cleanText(s.CharacterAge),
    birthday: cleanText(s.Birthday),
    birthMonthDay: md ? [Number(md[1]), Number(md[2])] : undefined,
    hobby: cleanText(s.Hobby),
    intro: cleanText(s.ProfileIntroduction),
    school,
    schoolName: school && isObj(localization?.SchoolLong) ? cleanText((localization.SchoolLong as Record<string, unknown>)[school]) : undefined,
    club: club && isObj(localization?.Club) ? cleanText((localization.Club as Record<string, unknown>)[club]) : undefined,
    star: Number.isInteger(s.StarGrade) ? s.StarGrade : undefined,
    voice: cleanText(s.CharacterVoice),
    illustrator: cleanText(s.Illustrator),
  }
}

// ── 构建产物（纯函数，便于测试） ─────────────────────────

export interface BuildInput {
  mainLang: string
  nameLangs: string[]
  rawByLang: Record<string, unknown>
  locMain: unknown
  voiceMain: unknown
}

export interface BuildOutput {
  students: unknown[]
  skills: { schema: 1; terms: Record<string, string>; students: Array<{ Id: number; Skills: Record<string, unknown> }> }
  bond: { schema: 1; students: Array<{ Id: number; profile: unknown; lines: Record<string, string[][]> }> }
  skillIcons: string[]
  warnings: string[]
}

const toList = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : isObj(raw) ? Object.values(raw) : [])

export function buildData(input: BuildInput): BuildOutput {
  const warnings: string[] = []
  const mainList = toList(input.rawByLang[input.mainLang])
  if (mainList.length < MIN_STUDENTS) throw new Error(`主语言学生只有 ${mainList.length} 人（${input.mainLang}）`)

  const problems: unknown[] = []
  const students: unknown[] = []
  const skillList: Array<{ Id: number; Skills: Record<string, unknown> }> = []
  const bondList: Array<{ Id: number; profile: unknown; lines: Record<string, string[][]> }> = []
  const locMain = isObj(input.locMain) ? input.locMain : null
  const voiceMain = isObj(input.voiceMain) ? (input.voiceMain as Record<string, unknown>) : {}
  const seenIds = new Set<number>()

  for (const s of mainList) {
    const x = isObj(s) ? s : null
    const ok =
      !!x &&
      Number.isInteger(x.Id) &&
      (x.Id as number) > 0 &&
      (x.Id as number) <= MAX_STUDENT_ID &&
      typeof x.Name === 'string' &&
      x.Name.trim() !== '' &&
      (x.SquadType === 'Main' || x.SquadType === 'Support') &&
      Array.isArray(x.IsReleased) &&
      x.IsReleased.length >= 2 &&
      x.IsReleased.every((v) => typeof v === 'boolean')
    if (!ok) {
      problems.push(x?.Id ?? '(无 Id)')
      continue
    }
    const id = x.Id as number
    if (seenIds.has(id)) continue
    seenIds.add(id)
    const skills = pickSkills(x)
    const item: Record<string, unknown> = {
      Id: id,
      Name: x.Name,
      Names: {} as Record<string, string>,
      SquadType: x.SquadType,
      IsReleased: x.IsReleased,
      DefaultOrder: Number.isFinite(x.DefaultOrder) ? x.DefaultOrder : id,
      ...pickAttrs(x),
    }
    students.push(item)
    if (Object.keys(skills).length) skillList.push({ Id: id, Skills: skills })
    bondList.push({ Id: id, profile: pickProfile(x, locMain), lines: pickLines(voiceMain[String(id)]) })
  }
  if (students.length < MIN_STUDENTS) throw new Error(`有效学生只有 ${students.length} 人（${input.mainLang}）`)
  if (problems.length > mainList.length * 0.05) throw new Error(`格式不正确的条目 ${problems.length} 个: ${problems.slice(0, 10).join(', ')}`)
  if (problems.length) warnings.push(`跳过格式不正确的条目: ${problems.join(', ')}`)

  // 各语言的 Id→名字
  const namesByLang: Record<string, Map<number, string>> = {}
  for (const lang of input.nameLangs) {
    const list = lang === input.mainLang ? mainList : toList(input.rawByLang[lang])
    const map = new Map<number, string>()
    for (const s of list) {
      if (!isObj(s) || !Number.isInteger(s.Id) || typeof s.Name !== 'string') continue
      const id = s.Id as number
      const name = s.Name.trim()
      if (name && name.length <= MAX_NAME && seenIds.has(id) && !map.has(id)) map.set(id, name)
    }
    const missing = [...seenIds].filter((id) => !map.has(id))
    if (missing.length) warnings.push(`${lang} 缺少 ${missing.length} 个学生名（留空）: ${missing.slice(0, 10).join(', ')}`)
    const extra = [...map.keys()].filter((id) => !seenIds.has(id))
    if (extra.length) warnings.push(`${lang} 有 ${extra.length} 个不在主语言 Id 集合里的条目（忽略）`)
    namesByLang[lang] = map
  }
  // 所有语言（含主语言若未被列入 nameLangs 的情况）的 Id 集合必须一致：只要主集合内能取到的名字就并入
  for (const item of students) {
    const id = (item as { Id: number }).Id
    const names: Record<string, string> = {}
    for (const lang of input.nameLangs) {
      const n = namesByLang[lang]?.get(id)
      if (n) names[lang] = n
    }
    if (!names[input.mainLang]) names[input.mainLang] = (item as { Name: string }).Name
    ;(item as { Names: Record<string, string> }).Names = names
  }

  const termsRaw = locMain?.BuffName
  if (!isObj(termsRaw) || Object.keys(termsRaw).length < 50) throw new Error('主语言 localization 缺少 BuffName 或条目过少')
  const terms: Record<string, string> = {}
  for (const [k, v] of Object.entries(termsRaw)) {
    if (/^[A-Za-z0-9_]{1,80}$/.test(k) && typeof v === 'string' && v.length <= 60) terms[k] = v
  }

  if (skillList.length < MIN_STUDENTS) throw new Error(`有技能的学生只有 ${skillList.length} 人`)
  const withLines = bondList.filter((b) => Object.keys(b.lines).length).length
  if (withLines < MIN_STUDENTS) throw new Error(`有台词的学生只有 ${withLines} 人（检查 voice 数据）`)

  students.sort((a, b) => (a as { Id: number }).Id - (b as { Id: number }).Id)
  skillList.sort((a, b) => a.Id - b.Id)
  bondList.sort((a, b) => a.Id - b.Id)

  const skillIcons = [...new Set(skillList.flatMap((s) => Object.values(s.Skills).map((k) => (isObj(k) ? k.Icon : undefined))).filter((n): n is string => typeof n === 'string' && ICON_NAME.test(n)))]

  return {
    students,
    skills: { schema: 1, terms, students: skillList },
    bond: { schema: 1, students: bondList },
    skillIcons,
    warnings,
  }
}

// ── 文件与图片 ─────────────────────────────────────────

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const isWebp = (b: Buffer) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
const writeAtomic = (file: string, data: string | Buffer) => {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, data)
  renameSync(tmp, file)
}
function existingOk(file: string, maxBytes: number): boolean {
  if (!existsSync(file)) return false
  const size = statSync(file).size
  if (size <= 12 || size > maxBytes) return false
  const bytes = readFileSync(file)
  return bytes.length > 12 && isWebp(bytes)
}

interface ImageJob {
  url: string
  rel: string
  maxBytes: number
}
const ICON_MAX = 512 * 1024
const PORTRAIT_MAX = 1024 * 1024

async function downloadImages(jobs: ImageJob[], force: boolean): Promise<{ fetched: number; failures: string[] }> {
  const todo: ImageJob[] = []
  for (const j of jobs) {
    if (force || !existingOk(join(OUT_DIR, j.rel), j.maxBytes)) todo.push(j)
  }
  const failures: string[] = []
  let fetched = 0
  const worker = async () => {
    for (let j = todo.shift(); j; j = todo.shift()) {
      let lastErr = ''
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const res = await fetch(j.url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const bytes = Buffer.from(await res.arrayBuffer())
          if (bytes.length > j.maxBytes || !isWebp(bytes)) throw new Error('不是合法 WebP')
          writeAtomic(join(OUT_DIR, j.rel), bytes)
          fetched++
          lastErr = ''
          break
        } catch (e) {
          lastErr = (e as Error).message
        }
      }
      if (lastErr) failures.push(`${j.rel} (${lastErr})`)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return { fetched, failures }
}

const countDir = (dir: string) => (existsSync(join(OUT_DIR, dir)) ? readdirSync(join(OUT_DIR, dir)).filter((f) => f.endsWith('.webp')).length : 0)

// ── 主流程 ────────────────────────────────────────────

export async function run(opts: FetchOptions): Promise<{ students: number; skills: number; bond: number; iconFailures: number; iconJobs: number }> {
  const log = (msg: string) => console.log(`[fetch-data] ${msg}`)
  const langs = [...new Set([...opts.nameLangs, opts.lang])]
  log(`主语言 ${opts.lang}，台词语言 ${opts.voiceLang}，并入搜索名的语言 ${opts.nameLangs.join(',')}，离线=${opts.offline}，立绘=${opts.portraits}`)

  // 1. 抓取 JSON（在线时并行；缓存写 .cache/schale/）
  const rawByLang: Record<string, unknown> = {}
  const locMainPromise = loadJson<unknown>(`${opts.lang}/localization.min.json`, `${SCHALE_DATA}/${opts.lang}/localization.min.json`, opts.offline)
  const voiceMainPromise = loadJson<unknown>(`voice.${opts.voiceLang}.min.json`, `${SCHALE_DATA}/${opts.voiceLang}/voice.min.json`, opts.offline)
  await Promise.all(
    langs.map(async (lang) => {
      rawByLang[lang] = await loadJson<unknown>(`${lang}/students.min.json`, `${SCHALE_DATA}/${lang}/students.min.json`, opts.offline)
      if (lang !== opts.lang) {
        // 其余语言的 localization 只作缓存与完整性检查（当前不消费）
        await loadJson<unknown>(`${lang}/localization.min.json`, `${SCHALE_DATA}/${lang}/localization.min.json`, opts.offline).catch((e) => {
          throw new Error(`${lang} localization 获取失败: ${(e as Error).message}`)
        })
      }
    }),
  )
  const [locMain, voiceMain] = await Promise.all([locMainPromise, voiceMainPromise])

  // 2. 校验并生成 JSON 文本
  const built = buildData({ mainLang: opts.lang, nameLangs: opts.nameLangs, rawByLang, locMain, voiceMain })
  for (const w of built.warnings) log(`警告: ${w}`)
  const studentsBody = JSON.stringify(built.students) + '\n'
  const skillsBody = JSON.stringify(built.skills) + '\n'
  const bondBody = JSON.stringify(built.bond) + '\n'

  // 3. 写 JSON 产物（校验全过后才覆盖）
  writeAtomic(join(OUT_DIR, 'students.json'), studentsBody)
  writeAtomic(join(OUT_DIR, 'skills.json'), skillsBody)
  writeAtomic(join(OUT_DIR, 'bond.json'), bondBody)

  // 4. 图片（已存在且合法则跳过）
  const ids = built.students.map((s) => (s as { Id: number }).Id)
  const jobs: ImageJob[] = [
    ...ids.map((id) => ({ url: `${SCHALE_IMAGES}/student/icon/${id}.webp`, rel: `icons/student/${id}.webp`, maxBytes: ICON_MAX })),
    ...built.skillIcons.map((n) => ({ url: `${SCHALE_IMAGES}/skill/${n}.webp`, rel: `icons/skill/${n}.webp`, maxBytes: ICON_MAX })),
    ...(opts.portraits ? ids.map((id) => ({ url: `${SCHALE_IMAGES}/student/portrait/${id}.webp`, rel: `portraits/${id}.webp`, maxBytes: PORTRAIT_MAX })) : []),
  ]
  const { fetched, failures } = await downloadImages(jobs, opts.forceIcons)
  if (failures.length) log(`图片失败 ${failures.length}/${jobs.length}: ${failures.slice(0, 10).join(', ')}`)

  // 5. meta.json + README.md
  const meta = {
    schema: 2,
    source: 'schaledb',
    displayLang: opts.lang,
    voiceLang: opts.voiceLang,
    languages: opts.nameLangs,
    count: built.students.length,
    sha256: { students: sha256(studentsBody), skills: sha256(skillsBody), bond: sha256(bondBody) },
    skills: { count: built.skills.students.length },
    bond: { count: built.bond.students.length, withLines: built.bond.students.filter((b) => Object.keys(b.lines).length).length },
    icons: { student: countDir('icons/student'), skill: countDir('icons/skill'), portrait: countDir('portraits') },
    generatedAt: new Date().toISOString(),
  }
  writeAtomic(join(OUT_DIR, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  writeAtomic(
    join(OUT_DIR, 'README.md'),
    `# 学生数据（构建期生成）\n\n本目录由 \`scripts/fetch-data.mts\` 在构建期从 [SchaleDB](https://schaledb.com) 抓取生成，请勿手工修改，也不纳入版本库。\n\n- \`students.json\`：主显示语言（${opts.lang}）学生列表 + 多语言 \`Names\`（${opts.nameLangs.join('/')}）\n- \`skills.json\`：技能与效果名词表（主语言）\n- \`bond.json\`：档案（主语言 ${opts.lang}）与台词（${opts.voiceLang} 语音文本，纯文本）\n- \`icons/\`、\`portraits/\`：学生/技能图标与全身立绘（WebP）\n- \`meta.json\`：来源、数量与各 JSON 的 SHA-256\n`,
  )

  log(`完成：学生 ${built.students.length} 人，技能 ${built.skills.students.length} 人，台词 ${meta.bond.withLines}/${built.bond.students.length} 人，本次下载图片 ${fetched} 张（共 ${jobs.length}，失败 ${failures.length}）`)
  return { students: built.students.length, skills: built.skills.students.length, bond: built.bond.students.length, iconFailures: failures.length, iconJobs: jobs.length }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const cfg = resolveAppConfig(process.env)
  const opts = parseArgs(process.argv.slice(2), cfg.dataLang, cfg.dataVoiceLang)
  run(opts)
    .then((r) => {
      if (r.iconFailures > r.iconJobs * 0.05) {
        console.error(`[fetch-data] 图片失败率过高 (${r.iconFailures}/${r.iconJobs})，退出码 1（已成功的产物保留）`)
        process.exitCode = 1
      }
    })
    .catch((e) => {
      console.error(`[fetch-data] 失败: ${(e as Error).message}`)
      process.exitCode = 1
    })
}
