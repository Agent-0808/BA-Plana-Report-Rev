// 下一次最高排名计算器（侧栏“排名计算”页）：
// 输入当前排名，看下一场可选的对手排名范围、下一次最高可达名次、再下一场对比（m 与 m+1）与可能攻击自己的对手排名。
// 换算规则见 shared/rankNext.ts；这里只做输入校验与展示。

import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import {
  MIN_OPPONENTS,
  RANK_MAX,
  RANK_MIN,
  SPECIAL_RANK_MAX,
  attackersOf,
  bestNext,
  nextOutlook,
  opponentPool,
  rankSetEmpty,
  rankSetSize,
  type RankSet,
} from '../../../shared/rankNext'

/** 排名集合的中文写法：区间「第 32–46 名」/ 逐个「第 1、2、4 名」/ 空串 */
function rankSetText(s: RankSet): string {
  if (s.kind === 'range') {
    if (s.lo > s.hi) return ''
    return s.lo === s.hi ? `第 ${s.lo} 名` : `第 ${s.lo}–${s.hi} 名`
  }
  return s.ranks.length ? `第 ${s.ranks.join('、')} 名` : ''
}

/** 把输入解析成排名或错误（空输入返回 null：还不提示） */
function parseRank(raw: string): { rank: number } | { error: string } | null {
  if (!raw) return null
  const n = Number(raw)
  if (!Number.isInteger(n) || n < RANK_MIN || n > RANK_MAX) return { error: `请输入 ${RANK_MIN}–${RANK_MAX} 之间的整数` }
  return { rank: n }
}

export function RankPage() {
  const [raw, setRaw] = useState('')
  const parsed = parseRank(raw)
  const x = parsed && 'rank' in parsed ? parsed.rank : null
  const error = parsed && 'error' in parsed ? parsed.error : null
  const errorId = 'rank-calc-error'
  const outlook = x !== null ? nextOutlook(x) : null
  const attackers = x !== null ? attackersOf(x) : null
  const pool = x !== null ? opponentPool(x) : null

  return (
    <div className="page rank-page">
      <h1 className="visually-hidden">下一次最高排名计算器</h1>
      <div className="rank-calc">
        <div className="field rank-calc-field">
          <label htmlFor="rank-calc-input">当前排名</label>
          <input
            id="rank-calc-input"
            className="input num"
            inputMode="numeric"
            autoComplete="off"
            placeholder={`${RANK_MIN}–${RANK_MAX}`}
            value={raw}
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => setRaw(e.target.value.replace(/\D/g, '').slice(0, 5))}
          />
          {error && (
            <p id={errorId} className="field-error">
              {error}
            </p>
          )}
        </div>
        {x !== null && pool && attackers && (
          <div className="rank-calc-results" aria-live="polite">
            <section className="rank-calc-block" aria-labelledby="rank-calc-next">
              <h3 id="rank-calc-next">下一场（我方进攻）</h3>
              <p className="rank-calc-main">
                最高可达 <b className="num">{bestNext(x)}</b> 名
                {x === RANK_MIN && <span className="caption">已是第 1 名，无法再上升</span>}
              </p>
              <p className="rank-calc-row">
                <span className="caption">可攻击对手</span>
                <span>
                  {rankSetText(pool)}（共 {rankSetSize(pool)} 人）
                </span>
              </p>
              {x <= SPECIAL_RANK_MAX && (
                <p className="caption">
                  前 {SPECIAL_RANK_MAX} 名不足 {MIN_OPPONENTS} 个对手时，会向相邻名次补齐（跳过自己）。
                </p>
              )}
            </section>
            {outlook && (
              <section className="rank-calc-block" aria-labelledby="rank-calc-outlook">
                <h3 id="rank-calc-outlook">再下一场</h3>
                <div className={`rank-calc-cmp ${outlook.differs ? 'differs' : 'same'}`}>
                  <span className="visually-hidden">
                    从下一场最高排名 {outlook.best} 出发最高可到 {outlook.fromBest}；从 {outlook.adjacent} 出发最高可到 {outlook.fromAdjacent}，
                    {outlook.differs ? '两者有差别' : '两者相同'}。
                  </span>
                  <span className="rank-calc-chip best" aria-hidden>
                    <span className="num">{outlook.best}</span>
                    <ArrowRight size={12} aria-hidden />
                    <span className="num to">{outlook.fromBest}</span>
                  </span>
                  <span className="rank-calc-cmp-sign" aria-hidden>
                    {outlook.differs ? '≠' : '='}
                  </span>
                  <span className={`rank-calc-chip${outlook.differs ? ' worse' : ''}`} aria-hidden>
                    <span className="num">{outlook.adjacent}</span>
                    <ArrowRight size={12} aria-hidden />
                    <span className="num to">{outlook.fromAdjacent}</span>
                  </span>
                </div>
              </section>
            )}
            <section className="rank-calc-block" aria-labelledby="rank-calc-atk">
              <h3 id="rank-calc-atk">可能攻击我的对手</h3>
              <p className="rank-calc-row">
                <span className="caption">对手排名</span>
                <span>
                  {rankSetEmpty(attackers) ? '没有（已是最低名次）' : `${rankSetText(attackers)}（共 ${rankSetSize(attackers)} 人）`}
                </span>
              </p>
              {attackers.kind === 'list' && attackers.ranks.some((r) => r < x) && (
                <p className="caption">前 {SPECIAL_RANK_MAX} 名的补齐规则下，排名更靠前的对手也可能攻击我。</p>
              )}
            </section>
          </div>
        )}
        <p className="caption rank-calc-note">
          规则：下一场对手下界 = floor(当前排名 × 0.7)，上界 = 当前排名 − 1；不足 {MIN_OPPONENTS} 个对手时向相邻名次补齐。
        </p>
      </div>
    </div>
  )
}
