// app.config.ts 构建配置测试：桌面模式默认不打包立绘，环境变量可显式覆盖。

import { describe, expect, it } from 'vitest'
import { DEFAULT_APP_CONFIG, resolveAppConfig } from '../app.config'

describe('resolveAppConfig', () => {
  it('默认包含立绘，basePath 规范化', () => {
    const c = resolveAppConfig({}, {})
    expect(c.includePortraits).toBe(true)
    expect(c.basePath).toBe('/')
    expect(c.dataLang).toBe('zh')
    expect(c.dataVoiceLang).toBe('cn')
    expect(c).toEqual(DEFAULT_APP_CONFIG)
  })

  it('desktop 模式默认去掉立绘，可用 VITE_INCLUDE_PORTRAITS 覆盖', () => {
    expect(resolveAppConfig({}, { desktop: true }).includePortraits).toBe(false)
    expect(resolveAppConfig({ VITE_INCLUDE_PORTRAITS: '1' }, { desktop: true }).includePortraits).toBe(true)
    expect(resolveAppConfig({ VITE_INCLUDE_PORTRAITS: '0' }, {}).includePortraits).toBe(false)
  })

  it('读取 basePath 与 OCR 环境变量', () => {
    const c = resolveAppConfig(
      { VITE_BASE_PATH: '/BA-Plana-Report-Rev', VITE_OCR_GROUPS: 'chi_sim+eng,jpn', VITE_OCR_LANGS: 'chi_sim,jpn' },
      {},
    )
    expect(c.basePath).toBe('/BA-Plana-Report-Rev/')
    expect(c.ocrGroups).toEqual(['chi_sim+eng', 'jpn'])
    expect(c.ocrLangs).toEqual(['chi_sim', 'jpn'])
  })
})
