// OCR 识别语言组规则与设置校验的单元测试。

import { describe, expect, it } from 'vitest'
import { AppService } from '../src/core/service'
import { isDataPath, type Storage } from '../src/core/storage'
import { MAX_OCR_GROUPS, defaultOcrGroups, isValidOcrGroups, normalizeOcrGroups, ocrGroupSummary } from '../src/shared/ocr'
import { DEFAULT_THEME } from '../src/shared/theme'
import type { Settings } from '../src/shared/types'

class MemStorage implements Storage {
  files = new Map<string, Uint8Array>()
  async readJson<T>(rel: string, fallback: T): Promise<T> {
    const f = this.files.get(rel)
    return f ? (JSON.parse(new TextDecoder().decode(f)) as T) : fallback
  }
  async writeJson(rel: string, value: unknown) {
    await this.writeFile(rel, JSON.stringify(value))
  }
  async readFile(rel: string) {
    return this.files.get(rel) ?? null
  }
  async writeFile(rel: string, data: string | Uint8Array) {
    if (!isDataPath(rel)) throw new Error(rel)
    this.files.set(rel, typeof data === 'string' ? new TextEncoder().encode(data) : data)
  }
  async removeFile(rel: string) {
    this.files.delete(rel)
  }
  async fileExists(rel: string) {
    return this.files.has(rel)
  }
  async listFiles() {
    return [...this.files.keys()]
  }
  async replaceAll(files: Map<string, Uint8Array>) {
    this.files = new Map(files)
    return null
  }
}

describe('OCR 分组规范化', () => {
  it('缺省或全部无效时回退到默认分组', () => {
    expect(defaultOcrGroups()).toEqual(['chi_sim+chi_tra+eng', 'jpn'])
    for (const v of [undefined, null, [], [''], ['bogus'], [123], ['xx+yy']]) {
      expect(normalizeOcrGroups(v)).toEqual(['chi_sim+chi_tra+eng', 'jpn'])
    }
  })

  it('去掉非法语言、组内重复语言与重复组，并限制组数', () => {
    expect(normalizeOcrGroups(['chi_sim+chi_sim+bad', 'chi_sim', 'jpn+kor'])).toEqual(['chi_sim', 'jpn+kor'])
    expect(normalizeOcrGroups([' eng ', 'chi_sim+eng', 'eng'])).toEqual(['eng', 'chi_sim+eng'])
    const five = ['chi_sim', 'chi_tra', 'jpn', 'eng', 'kor']
    expect(normalizeOcrGroups(five)).toEqual(five.slice(0, MAX_OCR_GROUPS))
  })

  it('摘要按中文语言名显示', () => {
    expect(ocrGroupSummary(undefined)).toBe('简体中文+繁体中文+英文 · 日文')
    expect(ocrGroupSummary(['kor', 'chi_sim+jpn'])).toBe('韩文 · 简体中文+日文')
  })

  it('isValidOcrGroups 只接受非空、语言可用、组内/组间不重复且不超过上限的分组', () => {
    expect(isValidOcrGroups(['chi_sim+chi_tra+eng', 'jpn'])).toBe(true)
    expect(isValidOcrGroups(['chi_sim+chi_tra+eng', 'jpn', 'kor'])).toBe(true)
    expect(isValidOcrGroups([])).toBe(false)
    expect(isValidOcrGroups(['chi_sim+chi_sim'])).toBe(false)
    expect(isValidOcrGroups(['chi_sim', 'chi_sim'])).toBe(false)
    expect(isValidOcrGroups(['chi_sim', 'xx'])).toBe(false)
    expect(isValidOcrGroups(['chi_sim', 'chi_tra', 'jpn', 'eng', 'kor'])).toBe(false)
    expect(isValidOcrGroups('chi_sim')).toBe(false)
    expect(isValidOcrGroups([1])).toBe(false)
  })
})

describe('设置里的 OCR 分组', () => {
  it('默认设置包含默认分组；保存后规范化并持久化', async () => {
    const storage = new MemStorage()
    const service = new AppService(storage)
    const initial = await service.getSettings()
    expect(initial.ocrGroups).toEqual(['chi_sim+chi_tra+eng', 'jpn'])

    const saved = await service.saveSettings({ ...initial, ocrGroups: ['kor', 'chi_sim+eng'] })
    expect(saved.ocrGroups).toEqual(['kor', 'chi_sim+eng'])
    expect((await service.getSettings()).ocrGroups).toEqual(['kor', 'chi_sim+eng'])
    expect((await storage.readJson<Settings>('settings.json', initial as Settings)).ocrGroups).toEqual(['kor', 'chi_sim+eng'])
  })

  it('旧设置文件没有 ocrGroups 时读取默认分组；非法分组在读取时回退默认', async () => {
    const storage = new MemStorage()
    const service = new AppService(storage)
    await storage.writeJson('settings.json', { server: 'global', minGames: 3, theme: DEFAULT_THEME })
    expect((await service.getSettings()).ocrGroups).toEqual(['chi_sim+chi_tra+eng', 'jpn'])
    await storage.writeJson('settings.json', { server: 'global', minGames: 3, theme: DEFAULT_THEME, ocrGroups: ['bogus', ''] })
    expect((await service.getSettings()).ocrGroups).toEqual(['chi_sim+chi_tra+eng', 'jpn'])
  })

  it('保存非法分组会被拒绝', async () => {
    const service = new AppService(new MemStorage())
    const s = await service.getSettings()
    await expect(service.saveSettings({ ...s, ocrGroups: [] })).rejects.toThrow()
    await expect(service.saveSettings({ ...s, ocrGroups: ['chi_sim+chi_sim'] })).rejects.toThrow()
    await expect(service.saveSettings({ ...s, ocrGroups: ['unknown'] })).rejects.toThrow()
  })
})
