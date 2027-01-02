// 本地モードの静的な約束: Service Worker のキャッシュ規則、CSP の外部接続禁止。

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WEB_CONNECT_SOURCES, cspFor } from '../csp.config'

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
