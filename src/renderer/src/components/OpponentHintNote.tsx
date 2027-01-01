// 가져오기 화면의 상대 칸 아래 한 줄 (PC 확인 화면, 휴대폰 상대 시트): 닉네임 읽는 중 / 미리 골라 둠 / 제안.
// 제안에는 기존 상대 고르기와 함께 읽은 닉네임으로 새 상대를 만드는 버튼이 있다. 같은 이름의 상대가 이미 있으면
// 바로 만들지 않고 상대 칸에 그 이름을 채워(onPrefill) 사용자가 구분할 말을 덧붙이게 한다. 오독일 수 있는 비슷한 이름도
// 칸에 채워 이름을 확인하게 한다 (src/renderer/src/lib/opponentHintView.ts). 만드는 동안은 부모가 저장을 잠근다(onAddingChange).
// 문구가 바뀌면 화면 읽기 프로그램에도 알린다 (늘 있는 status 영역).

import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { useApp } from '../lib/store'
import type { OpponentHintView } from '../lib/opponentHintView'

export function OpponentHintNote({
  hint,
  seasonId,
  disabled,
  onChange,
  onPrefill,
  onAddingChange,
}: {
  hint: OpponentHintView
  seasonId: string | null
  disabled: boolean
  /** 상대를 골랐을 때 (기존 상대, 또는 읽은 닉네임으로 새로 만든 상대) */
  onChange: (id: string) => void
  /** 상대 칸에 이름을 채울 때 (같은 이름의 상대가 있거나, 읽은 이름을 확인해야 할 때) */
  onPrefill: (name: string) => void
  /** 새 상대를 만드는 동안 true (부모가 저장을 잠그게) */
  onAddingChange?: (adding: boolean) => void
}) {
  const { setOpponents } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = async (name: string) => {
    if (!seasonId || busy) return
    setBusy(true)
    onAddingChange?.(true)
    setError(null)
    try {
      const res = await window.api.saveOpponent({ seasonId, name })
      setOpponents(res.file)
      onChange(res.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      onAddingChange?.(false)
    }
  }
  const off = disabled || busy

  return (
    <>
      <p className="caption opponent-hint" role="status">
        {hint.kind === 'reading' ? (
          '正在识别对手昵称…'
        ) : (
          <>
            {hint.auto ? (
              <span>
                <span className="badge badge-win">自动选择</span> 昵称与档案匹配 <strong>{hint.auto}</strong>，已为您选好。
                {!hint.read && ' 如有不符请修改。'}
              </span>
            ) : (
              <span>{hint.reason}:</span>
            )}
            {hint.picks.map((p) => (
              <button key={p.id} type="button" className="btn btn-secondary btn-sm" onClick={() => onChange(p.id)} disabled={off}>
                选择「{p.name}」
              </button>
            ))}
            {hint.read &&
              (hint.read.taken || hint.read.confirm ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPrefill(hint.read!.name)} disabled={off}>
                  <UserPlus size={14} aria-hidden />
                  {hint.read.taken ? '如果是其他人，作为新对手' : '确认名称并作为新对手'}
                </button>
              ) : (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void create(hint.read!.name)} disabled={off}>
                  <UserPlus size={14} aria-hidden />
                  选择新对手「{hint.read.name}」
                </button>
              ))}
          </>
        )}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
