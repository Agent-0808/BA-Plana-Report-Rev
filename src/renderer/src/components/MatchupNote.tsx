// 阵容组合条目（备注·来源）的只读展示：备注保留换行，来源是 http(s) 链接时可点击。
// 导入页/编成匹配/记录列表共用；可编辑的输入在各自的弹窗里。
import { ExternalLink } from 'lucide-react'

/** http(s) 地址才当作外链（其余来源当作纯文本，如“攻略页地址”） */
export const isHttpUrl = (v: string): boolean => /^https?:\/\/\S+$/i.test(v.trim())

export function MatchupEntryText({ note, source, className }: { note?: string; source?: string; className?: string }) {
  if (!note && !source) return null
  return (
    <div className={`matchup-entry-text${className ? ` ${className}` : ''}`}>
      {note && <p className="battle-note-read matchup-entry-note">{note}</p>}
      {source && (
        <p className="caption matchup-entry-source">
          来源：
          {isHttpUrl(source) ? (
            <a href={source.trim()} target="_blank" rel="noopener noreferrer">
              {source}
              <ExternalLink size={12} aria-hidden />
            </a>
          ) : (
            source
          )}
        </p>
      )}
    </div>
  )
}
