// 本地モードの静的な約束: Service Worker のキャッシュ規則、CSP の外部接続禁止、クラウド無効スタブ。

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WEB_CONNECT_SOURCES, cspFor } from '../csp.config'
import { createCloud, type CloudEnv } from '../src/renderer/src/platform/cloud'
import type { CloudService } from '../src/preload/api'

const sw = readFileSync('web/sw.js', 'utf8')

describe('Service Worker のビルドデータキャッシュ', () => {
  it('キャッシュ名は ba-data-v1 で、事前読み込み(addAll)はしない', () => {
    expect(sw).toContain("const CACHE_NAME = 'ba-data-v1'")
    expect(sw).not.toMatch(/\.addAll\s*\(/)
  })

  it('JSON は network-first、画像と tesseract は cache-first の対象', () => {
    for (const name of ['students.json', 'skills.json', 'bond.json', 'meta.json']) {
      expect(sw).toContain(`${name}`)
    }
    expect(sw).toContain('const staticDataPrefix = `${scopePath}data/`')
    expect(sw).toContain('const tesseractPrefix = `${scopePath}tesseract/`')
    expect(sw).toContain('icons/')
    expect(sw).toContain('portraits/')
    expect(sw).toContain('networkFirst')
    expect(sw).toContain('cacheFirst')
  })

  it('旧バージョンの ba-data-* キャッシュを activate で消す', () => {
    expect(sw).toContain("k.startsWith('ba-data-') && k !== CACHE_NAME")
  })
})

describe('CSP（ローカルモード）', () => {
  it('web の connect-src は self のみで、外部データソースを許可しない', () => {
    expect(WEB_CONNECT_SOURCES).toEqual([])
    const csp = cspFor('web', false)
    expect(csp).toContain("connect-src 'self'")
    for (const host of ['raw.githubusercontent.com', 'cdn.jsdelivr.net', 'schaledb.com', 'schale.gg']) {
      expect(csp).not.toContain(host)
    }
  })

  it('開発時だけローカル WebSocket を許可する', () => {
    expect(cspFor('web', true)).toContain('ws://localhost:*')
    expect(cspFor('web', false)).not.toContain('ws://localhost:*')
  })
})

describe('クラウド無効スタブ', () => {
  const env = { disabled: true } as CloudEnv
  const { cloud, hooks } = createCloud({} as CloudService, env)

  it('状態は常に off で、ログイン・監視は何もしない', async () => {
    expect(cloud.getState()).toMatchObject({ status: 'off', user: null, lastSyncedAt: null, isAdmin: false, statsSeasons: [] })
    expect(cloud.onChange(() => undefined)).toBeTypeOf('function')
    expect(cloud.onDataChanged(() => undefined)).toBeTypeOf('function')
    expect(cloud.onChange(() => undefined)()).toBeUndefined()
    expect(cloud.login()).toBeUndefined()
    expect(cloud.cancelLogin()).toBeUndefined()
    expect(hooks.noteLocalChange()).toBeUndefined()
    expect(hooks.finishRestore()).toBeUndefined()
    await expect(hooks.prepareRestore()).resolves.toBeUndefined()
    await expect(hooks.restored()).resolves.toBeUndefined()
  })

  it('通信・金庫の操作はすべてローカルモードのエラーで拒否される', async () => {
    const message = /本地模式未启用云功能/
    await expect(cloud.logout(false)).rejects.toThrow(message)
    await expect(cloud.syncNow()).rejects.toThrow(message)
    await expect(cloud.setStatsShare('s', true)).rejects.toThrow(message)
    await expect(cloud.vault.setup('pw')).rejects.toThrow(message)
    await expect(cloud.deleteAccount()).rejects.toThrow(message)
    expect(cloud.vault.getView().status).toBe('unavailable')
  })
})
