// 参考解法 管理列表：按"被查询的对方编成"分组（本赛季），编辑/删除在这里做；
// 当前查询命中的条目也会直接显示在查询结果行下方（MatchupTab）。
import { useMemo } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { Role } from '../../../shared/types'
import type { MatchupEntry } from '../../../shared/matchups'
import { teamOf } from '../../../shared/defense'
import { Dialog, TeamStrip } from './ui'
import { MatchupEntryText } from './MatchupNote'

interface Group {
  role: Role
  targetKey: string
  entries: MatchupEntry[]
  latest: string
}

const WORDS: Record<Role, { target: string; answer: string }> = {
  attack: { target: '防守编成', answer: '进攻编成' },
  defense: { target: '进攻编成', answer: '防守编成' },
}

export function MatchupEntriesDialog({
  open,
  entries,
  onClose,
  onEdit,
  onDelete,
}: {
  open: boolean
  /** 本赛季的参考解法条目（全部方向） */
  entries: MatchupEntry[]
  onClose: () => void
  onEdit: (e: MatchupEntry) => void
  onDelete: (e: MatchupEntry) => void
}) {
  const groups = useMemo(() => {
    const map = new Map<string, Group>()
    for (const e of entries) {
      const k = `${e.role}|${e.theirsKey}`
      let g = map.get(k)
      if (!g) map.set(k, (g = { role: e.role, targetKey: e.theirsKey, entries: [], latest: e.updatedAt }))
      g.entries.push(e)
      if (e.updatedAt > g.latest) g.latest = e.updatedAt
    }
    const list = [...map.values()].sort((a, b) => b.latest.localeCompare(a.latest))
    for (const g of list) g.entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return list
  }, [entries])

  return (
    <Dialog open={open} wide title={`参考解法（${entries.length}）`} onClose={onClose}>
      {!groups.length ? (
        <p className="caption">还没有参考解法。在查询页点「录入参考解法」添加。</p>
      ) : (
        <div className="learned-list">
          {groups.map((g) => {
            const words = WORDS[g.role]
            return (
              <section key={`${g.role}|${g.targetKey}`} className="card learned-group" aria-label={`被查询的${words.target}`}>
                <header className="learned-group-head">
                  <span className="learned-kicker">
                    被查询的{words.target} → 我方{words.answer}解法
                  </span>
                  <span className="learned-target">
                    <TeamStrip {...teamOf(g.targetKey)} size={30} />
                  </span>
                  <span className="caption num">
                    {g.entries.length} 条
                  </span>
                </header>
                <ul className="learned-items">
                  {g.entries.map((e) => (
                    <li key={e.id} className="learned-item">
                      <div className="learned-item-head">
                        <TeamStrip {...teamOf(e.mineKey)} size={36} />
                        <span className="badge badge-primary">参考</span>
                        <span className="learned-item-acts">
                          <button type="button" className="btn btn-ghost btn-icon" aria-label="编辑参考解法" title="编辑" onClick={() => onEdit(e)}>
                            <Pencil size={15} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon danger-text"
                            aria-label="删除参考解法"
                            title="删除"
                            onClick={() => onDelete(e)}
                          >
                            <Trash2 size={15} aria-hidden />
                          </button>
                        </span>
                      </div>
                      {!e.note && !e.source && <p className="caption">没有备注（仅标记为参考解法）</p>}
                      <MatchupEntryText note={e.note} source={e.source} />
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </Dialog>
  )
}
