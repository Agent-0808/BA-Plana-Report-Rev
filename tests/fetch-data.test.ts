// 构建期データ生成（scripts/fetch-data.mts）の純関数テスト: 引数解析と buildData の出力・検証。

import { describe, expect, it } from 'vitest'
import { buildData, parseArgs } from '../scripts/fetch-data.mts'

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

const rawStudent = (id: number, i: number) => ({
  Id: id,
  Name: `学生${i}`,
  FamilyName: `星野${i}`,
  PersonalName: `名${i}`,
  SchoolYear: '2年级',
  CharacterAge: '17岁',
  BirthDay: '3/12',
  Birthday: '3月12日',
  Hobby: '午睡',
  ProfileIntroduction: '介绍',
  Club: 'Abydos',
  StarGrade: 3,
  CharacterVoice: '声优',
  Illustrator: '画师',
  SquadType: i % 5 === 0 ? 'Support' : 'Main',
  IsReleased: [true, true, true],
  DefaultOrder: i,
  ...ATTRS,
  Skills: {
    Ex: { Name: 'EX', Desc: '<?1>伤害', Parameters: [['1%', '2%']], Cost: [5, 5, 4], Icon: 'COMMON_SKILLICON_FAN' },
    Public: { Name: '基本', Desc: 'a' },
    Passive: { Name: '强化', Desc: 'b', Icon: 'COMMON_SKILLICON_FAN' },
    WeaponPassive: { Name: '强化+', Desc: 'c' },
    ExtraPassive: { Name: '子', Desc: 'd' },
  },
})

const ids = Array.from({ length: 100 }, (_, i) => 10000 + i)
const mainList = ids.map((id, i) => rawStudent(id, i))
const enList = ids.map((id, i) => ({ ...rawStudent(id, i), Name: `Student ${i}` }))
const locMain = {
  BuffName: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`Buff_${i}`, `效果${i}`])),
  SchoolLong: { Gehenna: '格黑娜学园' },
  Club: { Abydos: '对策委员会' },
}
const voiceMain = Object.fromEntries(
  ids.map((id) => [
    String(id),
    {
      Lobby: [
        { Group: 'UILobbyEnter', Transcription: '你好' },
        { Group: 'UILobbyEnter', Transcription: '再见' },
        { Group: 'UILobbyUserBDay', Transcription: '老师生日' },
      ],
    },
  ]),
)

describe('fetch-data 引数解析', () => {
  it('既定値と各フラグを解釈する', () => {
    expect(parseArgs([], 'cn')).toEqual({ lang: 'cn', voiceLang: 'cn', nameLangs: ['cn', 'zh', 'tw', 'jp', 'en', 'kr'], portraits: true, forceIcons: false, offline: false })
    expect(parseArgs(['--lang', 'zh', '--voice-lang', 'cn', '--name-langs', 'cn,en', '--no-portraits', '--force-icons', '--offline'], 'cn')).toEqual({
      lang: 'zh',
      voiceLang: 'cn',
      nameLangs: ['cn', 'en'],
      portraits: false,
      forceIcons: true,
      offline: true,
    })
  })

  it('知らない言語・知らない引数は拒否する', () => {
    expect(() => parseArgs(['--lang', 'fr'], 'cn')).toThrow(/不支持的语言/)
    expect(() => parseArgs(['--voice-lang', 'fr'], 'cn')).toThrow(/不支持的语言/)
    expect(() => parseArgs(['--name-langs', 'cn,fr'], 'cn')).toThrow(/不支持的语言/)
    expect(() => parseArgs(['--bogus'], 'cn')).toThrow(/未知参数/)
  })
})

describe('buildData', () => {
  const input = { mainLang: 'cn', nameLangs: ['cn', 'en'], rawByLang: { cn: mainList, en: enList }, locMain, voiceMain }

  it('学生・多言語名・技能・プロフィール・台詞・アイコン名を作る', () => {
    const out = buildData(input)
    expect(out.warnings).toEqual([])
    expect(out.students).toHaveLength(100)
    expect(out.students[0]).toMatchObject({
      Id: 10000,
      Name: '学生0',
      Names: { cn: '学生0', en: 'Student 0' },
      SquadType: 'Support',
      IsReleased: [true, true, true],
      DefaultOrder: 0,
      ...ATTRS,
    })
    expect(out.skills.schema).toBe(1)
    expect(out.skills.terms.Buff_0).toBe('效果0')
    expect(out.skills.students).toHaveLength(100)
    expect(out.skills.students[0].Skills.Ex).toEqual({ Name: 'EX', Desc: '<?1>伤害', Parameters: [['1%', '2%']], Cost: [5, 5, 4], Icon: 'COMMON_SKILLICON_FAN' })
    expect(out.skillIcons).toEqual(['COMMON_SKILLICON_FAN'])
    expect(out.bond.schema).toBe(1)
    expect(out.bond.students).toHaveLength(100)
    expect(out.bond.students[0]).toMatchObject({ Id: 10000 })
    expect(out.bond.students[0].profile).toMatchObject({
      personalName: '名0',
      birthday: '3月12日',
      birthMonthDay: [3, 12],
      school: 'Gehenna',
      schoolName: '格黑娜学园',
      club: '对策委员会',
      star: 3,
      voice: '声优',
      illustrator: '画师',
    })
    // 先生の誕生日(UILobbyUserBDay)は使わず、同じグループの台詞はつなげる
    expect(out.bond.students[0].lines).toEqual({ enter: [['你好', '再见']] })
  })

  it('学生が少なすぎる・データが足りない場合は失敗する', () => {
    expect(() => buildData({ ...input, rawByLang: { cn: mainList.slice(0, 99), en: enList.slice(0, 99) } })).toThrow(/主语言学生只有/)
    expect(() => buildData({ ...input, locMain: { BuffName: { Buff_0: 'x' } } })).toThrow(/BuffName/)
    expect(() => buildData({ ...input, voiceMain: {} })).toThrow(/有台词的学生/)
  })
})
