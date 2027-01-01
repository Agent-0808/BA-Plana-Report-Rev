// M1 ローカルモード: ビルドデータのデータソース・多言語検索・シーズン移行・ローカル AppService のテスト。

import { describe, expect, it, vi, afterEach } from 'vitest'
import { AppService } from '../src/core/service'
import { isDataPath, type Storage } from '../src/core/storage'
import { bondSources, portraitUrls } from '../src/shared/bond'
import { buildRoster, splitVariant, studentIconUrls, studentSources } from '../src/shared/roster'
import { resolveLinks } from '../src/shared/opponents'
import { historicalSeasonName, orphanSeasonIds } from '../src/shared/seasonMigration'
import { skillIconUrls, skillSources } from '../src/shared/skills'
import { matchesStudentQuery, searchStudents } from '../src/shared/studentSearch'
import type { BattleRecord, RosterStudent, Season } from '../src/shared/types'

class MemStorage implements Storage {
  files = new Map<string, Uint8Array>()
  async readJson<T>(rel: string, fallback: T): Promise<T> {
    const f = this.files.get(rel)
    return f ? (JSON.parse(new TextDecoder().decode(f)) as T) : fallback
  }
  async writeJson(rel: string, value: unknown) {
    await this.writeFile(rel, JSON.stringify(value))
  }
  async readFile(rel: string) {
    return this.files.get(rel) ?? null
  }
  async writeFile(rel: string, data: string | Uint8Array) {
    if (!isDataPath(rel)) throw new Error(rel)
    this.files.set(rel, typeof data === 'string' ? new TextEncoder().encode(data) : data)
  }
  async removeFile(rel: string) {
    this.files.delete(rel)
  }
  async fileExists(rel: string) {
    return this.files.has(rel)
  }
  async listFiles() {
    return [...this.files.keys()]
  }
  async replaceAll(files: Map<string, Uint8Array>) {
    this.files = new Map(files)
    return null
  }
}

const ATTRS = {
  BulletType: 'Pierce',
  ArmorType: 'LightArmor',
  WeaponType: 'AR',
  Cover: false,
  Range: 450,
  Position: 'Middle',
  TacticRole: 'Attacker',
  School: 'Gehenna',
  StreetBattleAdaptation: 2,
  OutdoorBattleAdaptation: 2,
  IndoorBattleAdaptation: 2,
}

const schale = (id: number, name: string, names?: Record<string, string>) => ({
  Id: id,
  Name: name,
  ...(names ? { Names: names } : {}),
  SquadType: 'Main',
  IsReleased: [true, true, true],
  DefaultOrder: id,
  ...ATTRS,
})

const aru = schale(10000, '爱露', { cn: '爱露', zh: '阿露', tw: '亞瑠', jp: 'アル', en: 'Aru', kr: '아루' })
const hoshinoArmed = schale(10098, '星野（武装）', { cn: '星野（武装）', zh: '星野（临战）', tw: '星野(武裝)', jp: 'ホシノ（臨戦）', en: 'Hoshino (Armed)', kr: '호시노(무장)' })
const hoshino = schale(10099, '星野', { cn: '星野', zh: '星野', tw: '星野', jp: 'ホシノ', en: 'Hoshino', kr: '호시노' })

afterEach(() => vi.unstubAllGlobals())

describe('splitVariant と多言語名', () => {
  it('全角括弧・全角星印・半角を同じ意味で分ける', () => {
    expect(splitVariant('星野（武装）')).toEqual({ baseName: '星野', variant: '武装' })
    expect(splitVariant('星野(武裝)')).toEqual({ baseName: '星野', variant: '武裝' })
    expect(splitVariant('ホシノ（臨戦）')).toEqual({ baseName: 'ホシノ', variant: '臨戦' })
    expect(splitVariant('シロコ＊テラー')).toEqual({ baseName: 'シロコ', variant: 'テラー' })
    expect(splitVariant('시로코*테러')).toEqual({ baseName: '시로코', variant: '테러' })
    expect(splitVariant('ホシノ')).toEqual({ baseName: 'ホシノ', variant: null })
  })

  it('buildRoster は Names から searchNames を作る（重複・空・長すぎる名前を除く）', () => {
    const roster = buildRoster([
      hoshinoArmed,
      schale(20000, '長い名前', { cn: '長'.repeat(65), en: 'Long Name' }),
      schale(20001, '名前なし'),
    ])
    const armed = roster.find((s) => s.key === '10098')!
    expect(armed.baseName).toBe('星野')
    expect(armed.variant).toBe('武装')
    expect(armed.searchNames).toEqual(['星野（武装）', '星野（临战）', '星野(武裝)', 'ホシノ（臨戦）', 'Hoshino (Armed)', '호시노(무장)'])
    const long = roster.find((s) => s.key === '20000')!
    expect(long.searchNames).toEqual(['Long Name'])
    expect(roster.find((s) => s.key === '20001')!.searchNames).toEqual([])
  })

  it('同じ名前のグループは言語ごとの名前を重複なくまとめる', () => {
    const roster = buildRoster([
      schale(1, '星野（武装）', { cn: '星野（武装）', en: 'Hoshino (Armed)' }),
      schale(2, '星野（武装）', { cn: '星野（武装）', en: 'Hoshino (Armed)' }),
    ])
    expect(roster).toHaveLength(1)
    expect(roster[0].ids).toEqual([1, 2])
    expect(roster[0].searchNames).toEqual(['星野（武装）', 'Hoshino (Armed)'])
  })
})

describe('多言語検索', () => {
  const roster: RosterStudent[] = buildRoster([aru, hoshinoArmed, hoshino])

  it('aru / Aru / 阿露 / 亞瑠 / アル / 아루 はすべて 10000 を先頭に当てる', () => {
    for (const q of ['aru', 'Aru', '阿露', '亞瑠', 'アル', '아루', '爱露']) {
      const [first] = searchStudents(roster, q)
      expect(first?.student.key, q).toBe('10000')
    }
    const [byAlias] = searchStudents(roster, 'aru')
    expect(byAlias).toMatchObject({ via: 'alias', alias: 'Aru' })
  })

  it('hoshino armed / 星野（武装）は 10098、星野 は 10098 と 10099 に当たる', () => {
    expect(searchStudents(roster, 'hoshino armed')[0].student.key).toBe('10098')
    expect(searchStudents(roster, '星野（武装）')[0].student.key).toBe('10098')
    const keys = searchStudents(roster, '星野').map((m) => m.student.key)
    expect(keys).toContain('10098')
    expect(keys).toContain('10099')
  })

  it('matchesStudentQuery は名前・基本名・多言語名・別名のどれにでも当たる', () => {
    const armed = roster.find((s) => s.key === '10098')!
    const base = roster.find((s) => s.key === '10099')!
    expect(matchesStudentQuery(armed, 'hoshino armed')).toBe(true)
    expect(matchesStudentQuery(armed, 'ホシノ')).toBe(true)
    expect(matchesStudentQuery(base, 'hoshino armed')).toBe(false)
    expect(matchesStudentQuery(armed, '  ')).toBe(true)
  })
})

describe('ビルドデータの供給元（dataBase）', () => {
  const base = 'https://example.test/app/data/'

  it('dataBase があれば同じ場所のファイルだけを使う', () => {
    expect(studentSources(base)).toEqual([{ url: `${base}students.json`, kind: 'local' }])
    expect(studentIconUrls(10098, base)).toEqual([`${base}icons/student/10098.webp`])
    expect(skillSources(base)).toEqual([{ url: `${base}skills.json`, kind: 'local' }])
    expect(skillIconUrls('COMMON_SKILLICON_FAN', base)).toEqual([`${base}icons/skill/COMMON_SKILLICON_FAN.webp`])
    expect(bondSources(base)).toEqual([{ url: `${base}bond.json`, kind: 'local' }])
    expect(portraitUrls(10098, base)).toEqual([`${base}portraits/10098.webp`])
  })

  it('dataBase がなければ従来の外部ソースを複数持つ（Electron・テスト用）', () => {
    expect(studentSources().length).toBeGreaterThan(1)
    expect(studentSources().every((s) => s.kind !== 'local')).toBe(true)
    expect(skillSources().some((s) => s.kind === 'schaledb')).toBe(true)
    expect(bondSources().some((s) => s.kind === 'schaledb')).toBe(true)
    expect(studentIconUrls(1).length).toBeGreaterThan(1)
    expect(portraitUrls(1).length).toBeGreaterThan(1)
  })
})

describe('旧シーズン ID の移行', () => {
  const season = (id: string): Season => ({ id, name: id, createdAt: '2026-01-01T00:00:00Z' })
  const battle = (seasonId: string) => ({ seasonId }) as Parameters<typeof orphanSeasonIds>[1][number]

  it('歴史シーズン名は旧 ID の先頭 8 文字を使う', () => {
    expect(historicalSeasonName('2026-spring-abcd')).toBe('历史赛季 2026-spr')
  })

  it('ローカルシーズン表にない ID だけを重複なく取り出す', () => {
    expect(orphanSeasonIds([season('local')], [battle('local'), battle('old-1'), battle('old-1'), battle('old-2')])).toEqual(['old-1', 'old-2'])
    expect(orphanSeasonIds([season('local')], [battle('local')])).toEqual([])
  })

  const OLD_ID = 'bc653196-d733-42a2-b60e-ebca48aec013'
  const BATTLE_ID = '11111111-1111-4111-8111-111111111111'
  const OPPONENT_ID = '22222222-2222-4222-8222-222222222222'

  async function seedOrphan(storage: MemStorage, oldId = OLD_ID) {
    await storage.writeJson('data.json', {
      version: 1,
      dataId: 'test',
      revision: 0,
      seasons: [],
      battles: [{ id: BATTLE_ID, seasonId: oldId }],
    })
    await storage.writeJson('opponents.json', {
      schema: 3,
      opponents: [{ id: OPPONENT_ID, seasonId: oldId, name: 'A', note: '', createdAt: '2026-10-25T12:00:00.000Z' }],
      links: { [BATTLE_ID]: OPPONENT_ID },
      excluded: [],
    })
  }

  it('旧 ID を保持して受け入れると戦闘と相手の接続が切れない', async () => {
    const storage = new MemStorage()
    await seedOrphan(storage)
    const service = new AppService(storage)

    const s = await service.adoptOrphanSeason(OLD_ID, historicalSeasonName(OLD_ID))
    expect(s.id).toBe(OLD_ID)
    // 再実行しても増えない (冪等)
    expect((await service.adoptOrphanSeason(OLD_ID, historicalSeasonName(OLD_ID))).id).toBe(OLD_ID)
    expect((await service.getData()).seasons).toHaveLength(1)
    // 名前だけ変えても ID はそのまま
    await service.renameSeason(OLD_ID, 's11')
    expect((await service.getData()).seasons[0]).toMatchObject({ id: OLD_ID, name: 's11' })

    const d = await service.getData()
    const o = await service.getOpponents()
    expect(d.battles[0].seasonId).toBe(OLD_ID)
    expect(o.opponents[0].seasonId).toBe(OLD_ID)
    expect(resolveLinks(o, d.battles as BattleRecord[]).pending).toEqual([])
    expect(resolveLinks(o, d.battles as BattleRecord[]).byBattle.get(BATTLE_ID)?.id).toBe(OPPONENT_ID)
  })

  it('シーズン間で記録を移すとき相手と接続も一緒に移る', async () => {
    const storage = new MemStorage()
    await seedOrphan(storage)
    const service = new AppService(storage)
    const from = await service.adoptOrphanSeason(OLD_ID, 'old')
    const to = await service.createSeason('new')

    expect(await service.moveSeasonBattles(from.id, to.id)).toBe(1)
    const d = await service.getData()
    const o = await service.getOpponents()
    expect(d.battles[0].seasonId).toBe(to.id)
    expect(o.opponents[0].seasonId).toBe(to.id)
    expect(resolveLinks(o, d.battles as BattleRecord[]).pending).toEqual([])
    expect(resolveLinks(o, d.battles as BattleRecord[]).byBattle.get(BATTLE_ID)?.id).toBe(OPPONENT_ID)
  })
})

describe('ローカルモードの AppService', () => {
  const base = 'https://example.test/app/data/'
  const webp = new Uint8Array(16)
  webp.set([0x52, 0x49, 0x46, 0x46], 0)
  webp.set([0x57, 0x45, 0x42, 0x50], 8)

  const ids = Array.from({ length: 110 }, (_, i) => 10000 + i)
  const students = ids.map((id, i) => schale(id, `学生${i}`, { cn: `学生${i}`, en: `Student ${i}` }))
  const skills = {
    schema: 1,
    terms: { Buff_DEF: '防御力' },
    students: ids.map((id) => ({
      Id: id,
      Skills: {
        Ex: { Name: 'EX', Desc: '<?1>伤害', Parameters: [['1%', '2%']], Cost: [5, 5, 4], Icon: 'COMMON_SKILLICON_FAN' },
        Public: { Name: '基本', Desc: 'a' },
        Passive: { Name: '强化', Desc: 'b', Icon: 'COMMON_SKILLICON_FAN' },
      },
    })),
  }
  const bond = {
    schema: 1,
    students: ids.map((id, i) => ({ Id: id, profile: { personalName: `名${i}`, school: 'Gehenna' }, lines: { enter: [['你好']] } })),
  }

  function json(v: unknown) {
    return new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })
  }

  it('students / skills / bond / 画像を同じ場所からだけ読み、source は local になる', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push(url)
      if (url === `${base}students.json`) return json(students)
      if (url === `${base}skills.json`) return json(skills)
      if (url === `${base}bond.json`) return json(bond)
      if (url.startsWith(`${base}icons/`) || url.startsWith(`${base}portraits/`)) {
        return new Response(webp, { headers: { 'content-type': 'image/webp' } })
      }
      return new Response('not found', { status: 404 })
    })

    const storage = new MemStorage()
    const service = new AppService(storage, { dataBaseUrl: base })

    const roster = await service.syncRoster(() => {})
    expect(roster.source).toBe('local')
    expect(roster.students).toHaveLength(110)
    expect(roster.students.find((s) => s.key === '10000')?.searchNames).toEqual(['学生0', 'Student 0'])

    const sk = await service.getStudentSkills([10000])
    expect(sk.error).toBeNull()
    expect(sk.skills['10000'].ex?.icon).toBe('COMMON_SKILLICON_FAN')
    expect((await storage.readJson<{ source: string }>('student-skills.json', { source: '' })).source).toBe('local')

    const bd = await service.getStudentBond([10000])
    expect(bd.error).toBeNull()
    expect(bd.bonds['10000'].profile.personalName).toBe('名0')
    expect(bd.bonds['10000'].lines.enter).toEqual([['你好']])
    expect((await storage.readJson<{ source: string }>('student-bond.json', { source: '' })).source).toBe('local')

    expect(await service.ensureSkillIcons(['COMMON_SKILLICON_FAN'])).toEqual(['COMMON_SKILLICON_FAN'])
    expect(await service.ensurePortraits([10000])).toEqual([10000])

    // seasonsUrl が空なので公式シーズンは通信せず空のまま
    expect(await service.refreshOfficialSeasons()).toEqual({ list: null, error: null })
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((u) => u.startsWith(base))).toBe(true)
  })
})
