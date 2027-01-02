// 데스크톱 앱: 렌더러의 동기화 엔진이 IPC로 보낸 적용 목록을 메인이 다시 검사한다 (src/main/index.ts의 sync:apply).
// 엔진이 만든 목록이 그대로 통과하는지는 sync-engine 테스트가 모든 적용마다 확인한다. 여기서는 틀린 모양을 거절하는지.

import { describe, expect, it } from 'vitest'
import { normalizeSyncPatch } from '../src/core/sync/model'

const UUID = '0b6f3c1e-2a4d-4c8e-9f10-1234567890ab'

describe('데스크톱 동기화 적용 검사', () => {
  it('기록 변경: 종류·동작·해시·레코드 모양이 틀리면 거절하고, 지우기는 데이터 없이 통과한다', () => {
    expect(normalizeSyncPatch([{ kind: 'battle', id: UUID, op: 'delete', expect: 'ab' }])).toEqual([{ kind: 'battle', id: UUID, op: 'delete', expect: 'ab' }])
    expect(normalizeSyncPatch([{ kind: 'season', id: UUID, op: 'upsert', data: { name: '시즌', createdAt: '2026-10-01T00:00:00.000Z' }, expect: null }])[0].data).toEqual({
      name: '시즌',
      createdAt: '2026-10-01T00:00:00.000Z',
    })
    expect(() => normalizeSyncPatch({})).toThrow()
    expect(() => normalizeSyncPatch([{ kind: 'image', id: UUID, op: 'delete', expect: null }])).toThrow()
    expect(() => normalizeSyncPatch([{ kind: 'battle', id: UUID, op: 'drop', expect: null }])).toThrow()
    expect(() => normalizeSyncPatch([{ kind: 'battle', id: UUID, op: 'delete', expect: 5 }])).toThrow()
    expect(() => normalizeSyncPatch([{ kind: 'season', id: 'x'.repeat(65), op: 'delete', expect: null }])).toThrow()
    // 레코드는 받을 때와 같은 검사: 시즌 ID가 UUID가 아니거나 이름이 없으면
    expect(() => normalizeSyncPatch([{ kind: 'season', id: '../x', op: 'upsert', data: { name: '시즌', createdAt: '2026-10-01T00:00:00.000Z' }, expect: null }])).toThrow()
    expect(() => normalizeSyncPatch([{ kind: 'season', id: UUID, op: 'upsert', data: { createdAt: '2026-10-01T00:00:00.000Z' }, expect: null }])).toThrow()
  })
})
