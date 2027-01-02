// 시즌 결산 창 (사용자가 고른 시안: mockups/시즌 결산·모모톡 (10-29)/결산 B 샬레 활동 보고서, D 들어가는 길).
// 샬레 활동 보고서 모양의 그림(lib/recapCard.ts) 하나를 미리 보기와 "이미지로 저장"에 함께 쓰고, "복사"는 같은 내용을 글로.
// 내 편(왼쪽) 기록만 담는다: 상대 닉네임·편성은 넣지 않는다. 로컬 시즌은 기간이 없으므로 처음·마지막 판 날짜를 보고 기간으로 쓴다.
// 로컬 모드에서는 시즌 종료 알림이 없다 (수동으로 "결산" 버튼으로 연다).

import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, ImageDown, ShieldCheck, Trophy } from 'lucide-react'
import { useApp } from '../lib/store'
import { closeRecap, useRecapOpen } from '../lib/recap'
import { RECAP_H, RECAP_W, drawRecap, loadRecapImages, recapPng, type RecapDraw } from '../lib/recapCard'
import { useDuty, useStudentBond } from '../lib/duty'
import { downloadBytes, fileStamp, regionLabel, seasonPeriod } from '../lib/format'
import { useBondTallies } from './BondProfile'
import { VICTORY_KINDS, pickLine } from '../../../shared/bond'
import { bondRank } from '../../../shared/bondRank'
import { localDay, seasonRecap, winRate, type SeasonRecap } from '../../../shared/recap'
import { battleTime, parseCompositionKey } from '../../../shared/stats'
import type { BattleRecord } from '../../../shared/types'
import { Dialog, Spinner } from './ui'

/** 보고 기간: 로컬 시즌은 기간이 없으므로 처음·마지막 판 날짜 */
function periodOf(battles: BattleRecord[]): string {
  const days = battles.map((b) => localDay(battleTime(b))).sort()
  return days.length ? seasonPeriod(days[0], days[days.length - 1]) : '–'
}

/** "복사"할 글 (상대 정보 없음) */
function recapText(season: string, period: string, server: string, r: SeasonRecap, name: (k: string) => string): string {
  const lines = [`[BA Plana Report Rev] 活动报告 · ${season}（${period}，${server}）`, `出场 ${r.games} 场 · ${r.wins} 胜 ${r.losses} 负（胜率 ${winRate(r)}）`]
  lines.push(`进攻 ${r.attack.wins} 胜 ${r.attack.losses} 负 · 防守 ${r.defense.wins} 胜 ${r.defense.losses} 负`)
  lines.push(`同行学生 ${r.students} 人${r.busiest ? ` · 最活跃的一天 ${Number(r.busiest.date.slice(5, 7))} 月 ${Number(r.busiest.date.slice(8))} 日（${r.busiest.games} 场）` : ''}`)
  if (r.topDamage) lines.push(`最高伤害 ${r.topDamage.damage.toLocaleString('zh-CN')}（${name(r.topDamage.key)}）`)
  if (r.top.length) lines.push(`同行学生：${r.top.map((t, i) => `${i + 1}. ${name(t.key)} ${t.games} 场`).join(' · ')}`)
  if (r.bestTeam) {
    const { strikers, specials } = parseCompositionKey(r.bestTeam.key)
    const names = (ks: string[]) => ks.filter((k) => k !== '-').map(name).join('·')
    lines.push(`胜场最多的编成：${names(strikers)} | ${names(specials)}（${r.bestTeam.wins} 胜 ${r.bestTeam.losses} 负）`)
  }
  return lines.join('\n')
}

/** 시즌 결산 창 (App에 하나). 시즌 줄의 "결산"·알림의 "결산 보기"가 연다 */
export function SeasonRecapDialog() {
  const seasonId = useRecapOpen()
  const { seasons, battles, studentsByKey, settings, notify } = useApp()
  const { duty, student: dutyStudent } = useDuty()
  const tallies = useBondTallies()
  const season = seasons.find((s) => s.id === seasonId) ?? null
  const mine = useMemo(() => (seasonId ? battles.filter((b) => b.seasonId === seasonId) : []), [battles, seasonId])
  const recap = useMemo(() => seasonRecap(mine), [mine])
  const name = (k: string) => studentsByKey.get(k)?.name ?? '学生'
  const server = regionLabel[settings.server]
  const period = season ? periodOf(mine) : ''

  // 당번 의견: 이긴 판이 있으면 승리 대사, 없으면 평소 대사 (창을 열 때마다 하나)
  const showDuty = !!dutyStudent && duty?.mode !== 'off'
  const bond = useStudentBond(seasonId && showDuty ? (dutyStudent?.ids ?? null) : null)
  const line = useMemo(
    () => (bond ? (pickLine(bond, recap.wins ? VICTORY_KINDS : ['idle', 'enter'], { single: true })?.parts.join(' ') ?? null) : null),
    // 이긴 판이 생기거나 없어질 때만 다시 고른다 (기록이 늘 때마다 대사가 바뀌지 않게)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bond, seasonId, recap.wins > 0],
  )

  const [view, setView] = useState<RecapDraw | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [saving, setSaving] = useState(false)
  const font = () => getComputedStyle(document.body).fontFamily

  // 그림 준비 (학생 아이콘, 당번 상반신) → 그리기
  useEffect(() => {
    setView(null)
    if (!season || !recap.games || (showDuty && bond === undefined)) return
    let alive = true
    const keys = new Set<string>([...recap.top.map((t) => t.key), ...(recap.topDamage ? [recap.topDamage.key] : [])])
    if (recap.bestTeam) {
      const { strikers, specials } = parseCompositionKey(recap.bestTeam.key)
      for (const k of [...strikers, ...specials]) if (k !== '-') keys.add(k)
    }
    const paths = new Map<string, string>()
    for (const k of keys) {
      const s = studentsByKey.get(k)
      if (s?.icons[0]) paths.set(k, s.icons[0])
    }
    const speaker = showDuty && dutyStudent && line ? { id: dutyStudent.ids[0], name: dutyStudent.name, line } : null
    void (async () => {
      await document.fonts.load(`800 34px ${font()}`).catch(() => undefined)
      const { icons, duty: d } = await loadRecapImages(paths, speaker)
      if (!alive) return
      const students = new Map([...keys].map((k) => [k, { name: name(k), icon: icons.get(k) ?? null, rank: bondRank(tallies.get(k)?.points ?? 0) }]))
      setView({ season: season.name, period, server, recap, students, duty: d })
    })()
    return () => {
      alive = false
    }
    // 시즌(이름·기간·서버)·기록·학생 이름·인연 랭크·당번 대사가 바뀌면 다시 그린다 (그림과 복사하는 글이 같게)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season?.id, season?.name, period, server, recap, studentsByKey, tallies, line, showDuty, bond === undefined])

  useEffect(() => {
    const c = canvasRef.current
    const g = c?.getContext('2d')
    if (!view || !c || !g) return
    // 미리 보기는 두 배로 그려 선명하게
    g.setTransform(2, 0, 0, 2, 0, 0)
    drawRecap(g, view, font())
  }, [view])

  if (!season) return null
  const text = recapText(season.name, period, server, recap, name)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      notify('已将回顾文本复制到剪贴板。', 'success')
    } catch {
      notify('复制失败，浏览器可能禁止了剪贴板访问。', 'error')
    }
  }
  const save = async () => {
    if (!view) return
    setSaving(true)
    try {
      const png = await recapPng(view, font())
      downloadBytes(png, `BA-Plana-Report-赛季回顾-${season.name.replace(/[\\/:*?"<>|]/g, '_')}-${fileStamp()}.png`, 'image/png')
    } catch (e) {
      notify(`无法生成图片：${(e as Error).message}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title="赛季回顾"
      icon={<Trophy size={20} aria-hidden />}
      badge={<span className="recap-chip">{season.name}</span>}
      onClose={closeRecap}
      wide
      footer={
        recap.games ? (
          <>
            <span className="caption recap-privacy">
              <ShieldCheck size={16} aria-hidden />仅包含我方记录，不包含对手昵称和编成。
            </span>
            <span className="recap-acts">
              <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
                <Copy size={16} aria-hidden />
                复制
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!view || saving}>
                {saving ? <Spinner /> : <ImageDown size={16} aria-hidden />}
                保存为图片
              </button>
            </span>
          </>
        ) : undefined
      }
    >
      {recap.games ? (
        <>
          <div className="recap-preview">
            <canvas ref={canvasRef} width={RECAP_W * 2} height={RECAP_H * 2} role="img" aria-label={`${season.name} 活动报告`} hidden={!view} />
            {!view && <Spinner label="正在生成回顾…" />}
          </div>
          {/* 그림을 읽지 못하는 화면 읽기 프로그램·좁은 휴대폰 화면을 위한 같은 내용 */}
          <pre className="recap-text-copy">{text}</pre>
        </>
      ) : (
        <p className="caption">{season.name} 中还没有保存的我的记录。</p>
      )}
    </Dialog>
  )
}
