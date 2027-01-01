// 학생 고르기 대화상자. 이격 확인이 필요하면 같은 학생의 이격을 맨 위에 보여 준다.
// 휴대폰(시안 01 A ③): 아래 시트 — 스크린샷 조각 → 지금 학생 · 이름 글자 비교, 찾기, 후보 4열 격자(고른 학생은 체크), 머리에 "设为空位".

import { useMemo, useState } from 'react'
import { ArrowRight, Check, Search, TriangleAlert } from 'lucide-react'
import type { RosterStudent, Squad } from '../../../shared/types'
import { matchesStudentQuery } from '../../../shared/studentSearch'
import { useApp } from '../lib/store'
import type { Rect } from '../../../engine/image'
import { Dialog, PanelCrop, StudentIcon } from './ui'
import { usePhone } from '../lib/phone'

export interface PickerRequest {
  title: string
  squad: Squad
  current: string | null
  /** 맨 위에 따로 보여 줄 후보 (이격 또는 점수 상위) */
  suggestions: string[]
  suggestionLabel: string
  /** 스크린샷에서 잘라 낸 초상화 (비교용) */
  crop?: { src: string; rect: Rect }
  ocrText?: string | null
  /** 확인이 필요한 까닭 (휴대폰 시트의 비교 칸에 노란 배지로) */
  warn?: string | null
}

function matches(s: RosterStudent, q: string): boolean {
  return matchesStudentQuery(s, q)
}

export function StudentPicker({
  request,
  onPick,
  onClose,
}: {
  request: PickerRequest | null
  onPick: (key: string | null) => void
  onClose: () => void
}) {
  const { roster, settings, studentsByKey } = useApp()
  const phone = usePhone()
  const [query, setQuery] = useState('')
  const pool = useMemo(
    () =>
      roster.students.filter(
        (s) => s.squad === request?.squad && (settings.server === 'jp' ? s.released.jp : s.released.global),
      ),
    [roster, request?.squad, settings.server],
  )
  const filtered = pool.filter((s) => matches(s, query.trim()))
  const suggestions = (request?.suggestions ?? []).map((k) => studentsByKey.get(k)).filter((s): s is RosterStudent => !!s)

  const pick = (key: string | null) => {
    onPick(key)
    setQuery('')
  }

  const grid = (list: RosterStudent[]) => (
    <div className="picker-grid">
      {list.map((s) => (
        <button
          key={s.key}
          type="button"
          className={`picker-item ${s.key === request?.current ? 'current' : ''}`}
          onClick={() => pick(s.key)}
          aria-pressed={s.key === request?.current}
        >
          <StudentIcon student={s} size={56} />
          <span className="picker-name">{s.name}</span>
        </button>
      ))}
    </div>
  )

  if (phone) {
    const current = request?.current ? studentsByKey.get(request.current) : undefined
    const tiles = (list: RosterStudent[]) => (
      <div className="ptiles">
        {list.map((s) => {
          const on = s.key === request?.current
          return (
            <button key={s.key} type="button" className={`ptile ${on ? 'on' : ''}`} onClick={() => pick(s.key)} aria-pressed={on}>
              {on && (
                <span className="ptile-check" aria-hidden>
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
              <StudentIcon student={s} size={56} />
              <span className="ptile-name">{s.name}</span>
            </button>
          )
        })}
      </div>
    )
    return (
      <Dialog
        open={!!request}
        title={request?.title ?? ''}
        onClose={() => {
          setQuery('')
          onClose()
        }}
        headerAction={
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => pick(null)}>
            设为空位
          </button>
        }
      >
        {request && (
          <div className="ppicker">
            <div className="ppicker-cmp">
              {request.crop && (
                <figure>
                  <PanelCrop src={request.crop.src} rect={request.crop.rect} size={64} alt="截图中的头像" />
                  <figcaption>截图</figcaption>
                </figure>
              )}
              <ArrowRight size={18} aria-hidden className="muted" />
              <figure>
                <StudentIcon student={current} size={64} />
                <figcaption>当前</figcaption>
              </figure>
              <div className="ppicker-ocr">
                {request.ocrText ? (
                  <>
                    <span className="caption">名字文字</span>
                    <b>{request.ocrText}</b>
                  </>
                ) : (
                  <b>{current?.name ?? '空位'}</b>
                )}
                {request.warn && (
                  <span className="badge badge-warning">
                    <TriangleAlert size={12} aria-hidden />
                    {request.warn}
                  </span>
                )}
              </div>
            </div>
            <div className="input-with-icon psearch">
              <Search size={16} aria-hidden />
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="名字或别名 · 例如：星野、泳装" aria-label="按名字或别名查找" />
            </div>
            {!query && suggestions.length > 0 && (
              <section className="ppicker-group" aria-label={request.suggestionLabel}>
                <h3>
                  {request.suggestionLabel} <span className="caption">请选择与截图相同的头像</span>
                </h3>
                {tiles(suggestions)}
              </section>
            )}
            <section className="ppicker-group" aria-label={`全部 ${request.squad === 'striker' ? 'STRIKER' : 'SPECIAL'}`}>
              <h3>
                全部 {request.squad === 'striker' ? 'STRIKER' : 'SPECIAL'} <span className="caption num">{filtered.length}</span>
              </h3>
              {filtered.length ? tiles(filtered) : <p className="caption">没有找到学生。</p>}
            </section>
          </div>
        )}
      </Dialog>
    )
  }

  return (
    <Dialog
      open={!!request}
      title={request?.title ?? ''}
      wide
      onClose={() => {
        setQuery('')
        onClose()
      }}
      footer={
        <button type="button" className="btn btn-secondary" onClick={() => pick(null)}>
          留为空位
        </button>
      }
    >
      {request && (
        <div className="picker">
          <div className="picker-head">
            {request.crop && (
              <figure className="picker-crop">
                <PanelCrop src={request.crop.src} rect={request.crop.rect} size={72} alt="截图中的头像" />
                <figcaption className="caption">截图</figcaption>
              </figure>
            )}
            <div className="picker-search field">
              <label htmlFor="picker-search">按名字或别名查找</label>
              <div className="input-with-icon">
                <Search size={16} aria-hidden />
                <input
                  id="picker-search"
                  className="input"
                  value={query}
                  autoFocus
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="例如：星野、泳装"
                />
              </div>
              {request.ocrText && <p className="caption">截图中的名字文字：{request.ocrText}</p>}
            </div>
          </div>
          {!query && suggestions.length > 0 && (
            <section>
              <h3 className="picker-section-title">{request.suggestionLabel}</h3>
              {grid(suggestions)}
            </section>
          )}
          <section>
            <h3 className="picker-section-title">
              全部 {request.squad === 'striker' ? 'STRIKER' : 'SPECIAL'} <span className="num muted">{filtered.length}</span>
            </h3>
            {filtered.length ? grid(filtered) : <p className="muted">没有找到学生。</p>}
          </section>
        </div>
      )}
    </Dialog>
  )
}
