// ==UserScript==
// @name         al1s → Plana Report Rev（复制参考解法）
// @namespace    ba-plana-report-rev
// @version      1.0.0
// @description  在 al1s.xyz 竞技场查询结果页读取当前查询与结果卡片，一键复制为 Plana Report Rev 可导入的 JSON（匹配页 → 导入参考解法）
// @match        https://al1s.xyz/*
// @match        https://www.al1s.xyz/*
// @run-at       document-idle
// @grant        GM_setClipboard
// ==/UserScript==
//
// 用法：
// 1. 在 Tampermonkey 中新建脚本，粘贴本文件全部内容并保存。
// 2. 打开 al1s.xyz 的竞技场查询页，选好「进攻作业 / 防守作业」并查询出结果。
// 3. 点右下角的「复制到 Plana Report Rev」。
// 4. 回到 Plana Report Rev 的编成匹配页，点「导入参考解法」，粘贴后确认。
//
// 说明：
// - 只读取当前页面的 DOM，不额外请求 al1s 的接口，也不保存任何东西。
// - 结果卡片以卡片自身显示的防守方/进攻方为准（而不是查询输入），
//   每张卡片 = 一条参考解法：被查询的对方编成 + 我方解法 + al1s 胜率 + 来源（贡献者与时间）。
// - 页面语言请保持中文（脚本按「进攻作业/防守作业」「防守方/进攻方」「胜率」「来源」识别）。

(function () {
  'use strict'

  const KIND = 'al1s-matchups'
  const VERSION = 1
  const SLOT_COUNT = 6

  /** 读一张结果卡片里的一侧横幅：优先逐个槽位的 title，再用 img alt 交叉校验 */
  function readTeamArtwork(art) {
    const img = art.querySelector('img')
    const alt = (img && img.getAttribute('alt') ? img.getAttribute('alt') : '').trim()
    const altNames = alt ? alt.split(/\s*\/\s*/).map((s) => s.trim()).filter(Boolean) : []
    const slotNames = Array.from(art.querySelectorAll('.team-artwork-member'))
      .map((el) => (el.getAttribute('title') || '').trim())
      .filter(Boolean)
    if (slotNames.length) {
      if (slotNames.length !== SLOT_COUNT) throw new Error(`横幅槽位数量不是 ${SLOT_COUNT}（实际 ${slotNames.length}）`)
      if (altNames.length && (altNames.length !== slotNames.length || altNames.some((n, i) => n !== slotNames[i]))) {
        throw new Error('横幅图片 alt 与槽位名字不一致，页面结构可能已变化')
      }
      return slotNames
    }
    if (altNames.length === SLOT_COUNT) return altNames
    throw new Error('横幅里没有找到 6 名学生的名字')
  }

  /** 卡片里的防守方 / 进攻方横幅 → { defense, attack } */
  function readCardDecks(card, cardNo) {
    const arts = Array.from(card.querySelectorAll('.solution-lineup-frame .team-artwork'))
    if (arts.length !== 2) throw new Error(`第 ${cardNo} 张结果卡片里应该有防守方与进攻方两套编成（实际 ${arts.length} 个）`)
    const sides = {}
    arts.forEach((art, i) => {
      const label = (art.parentElement && art.parentElement.querySelector('span') ? art.parentElement.querySelector('span').textContent : '').trim()
      let side = null
      if (/防守|defen/i.test(label)) side = 'defense'
      else if (/进攻|attack/i.test(label)) side = 'attack'
      if (!side) side = i === 0 ? 'defense' : 'attack'
      if (sides[side]) throw new Error(`第 ${cardNo} 张结果卡片里出现了两套${side === 'defense' ? '防守方' : '进攻方'}编成`)
      sides[side] = readTeamArtwork(art)
    })
    if (!sides.defense || !sides.attack) throw new Error(`第 ${cardNo} 张结果卡片缺少防守方或进攻方编成`)
    return sides
  }

  /** 卡片里「胜率 100.0%」→ 100；没有就省略 */
  function readWinRate(card) {
    const m = /胜率\s*([0-9]+(?:\.[0-9]+)?)\s*%/.exec(card.textContent || '')
    if (!m) return undefined
    const v = Number(m[1])
    return Number.isFinite(v) && v >= 0 && v <= 100 ? v : undefined
  }

  /** 卡片里「来源：DEAD · 2026年12月30日 20:00」→ { name, at }（时间取 <time datetime>） */
  function readSource(card) {
    const el = Array.from(card.querySelectorAll('div,span,p')).find((x) => /^\s*来源[：:]/.test(x.textContent || '') && x.querySelector('time'))
    if (!el) return undefined
    const timeEl = el.querySelector('time')
    const at = (timeEl.getAttribute('datetime') || '').trim()
    const timeText = (timeEl.textContent || '').trim()
    const name = (el.textContent || '')
      .replace(/^\s*来源[：:]\s*/, '')
      .replace(timeText, '')
      .replace(/[·・•]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120)
    if (!name && !at) return undefined
    return { ...(name ? { name } : {}), ...(at ? { at } : {}) }
  }

  /** 查询区已选槽位的学生名（按 STRIKER 1~4、SPECIAL 1~2 的顺序） */
  function readQuery() {
    const buttons = Array.from(document.querySelectorAll('.lineup-slot-row button[aria-label]'))
    const names = []
    for (const btn of buttons) {
      // 已选槽位才有头像（空槽位没有这个 img）
      const img = btn.querySelector('img[src*="/avatars/collection/"]')
      if (!img) continue
      const label = (btn.getAttribute('aria-label') || '').trim()
      let name = label
        .replace(/^[^：:]*[：:]\s*/, '')
        .replace(/[，,]\s*点击清除\s*$/, '')
        .trim()
      if (!name) {
        const lines = (btn.innerText || '')
          .split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean)
        name = lines[0] || ''
      }
      if (name) names.push(name)
    }
    return names
  }

  /** 当前模式：进攻作业 → attack（我方解法是进攻方），防守作业 → defense */
  function readMode(query, firstCard) {
    const selected = Array.from(document.querySelectorAll('.ant-segmented-item-selected'))
      .map((el) => (el.textContent || '').trim())
      .filter((t) => /作业|进攻|防守/.test(t))
    const joined = selected.join(' ')
    if (/进攻/.test(joined)) return 'attack'
    if (/防守/.test(joined)) return 'defense'
    // 页面语言不是中文时，用查询编成与第一张卡片两侧的对比来推断
    if (query.length && firstCard) {
      const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
      if (same(query, firstCard.defense)) return 'attack'
      if (same(query, firstCard.attack)) return 'defense'
    }
    return null
  }

  function collect() {
    const cards = Array.from(document.querySelectorAll('.browse-result-card'))
    if (!cards.length) throw new Error('页面上没有找到查询结果，请先完成一次查询')
    const results = cards.map((card, i) => {
      const cardNo = i + 1
      const decks = readCardDecks(card, cardNo)
      const winRate = readWinRate(card)
      const source = readSource(card)
      return {
        defense: decks.defense,
        attack: decks.attack,
        ...(winRate !== undefined ? { winRate } : {}),
        ...(source ? { source } : {}),
      }
    })
    const query = readQuery()
    const mode = readMode(query, results[0])
    if (!mode) throw new Error('无法判断当前是「进攻作业」还是「防守作业」，请确认页面已加载完整且语言为中文')
    return {
      kind: KIND,
      version: VERSION,
      mode,
      ...(query.length ? { query } : {}),
      exportedAt: new Date().toISOString(),
      results,
    }
  }

  async function copyText(text) {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text')
      return
    }
    await navigator.clipboard.writeText(text)
  }

  // ── 右下角按钮 ─────────────────────────────────────────────
  const wrap = document.createElement('div')
  wrap.id = 'pra-al1s-export'
  wrap.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;display:none;flex-direction:column;align-items:flex-end;gap:8px;font:13px/1.4 system-ui,sans-serif;'
  const status = document.createElement('div')
  status.style.cssText = 'display:none;max-width:280px;padding:8px 10px;border-radius:8px;background:rgba(15,23,42,.92);color:#fff;font-size:12px;white-space:pre-wrap;word-break:break-word;box-shadow:0 4px 16px rgba(0,0,0,.25);'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = '复制到 Plana Report Rev'
  button.style.cssText = 'padding:10px 14px;border:0;border-radius:999px;background:#2563eb;color:#fff;font-weight:600;font-size:13px;cursor:pointer;box-shadow:0 4px 16px rgba(37,99,235,.35);'
  wrap.append(status, button)
  document.body.append(wrap)

  let statusTimer = 0
  function showStatus(text, isError) {
    status.textContent = text
    status.style.display = 'block'
    status.style.background = isError ? 'rgba(185,28,28,.94)' : 'rgba(15,23,42,.92)'
    clearTimeout(statusTimer)
    statusTimer = setTimeout(() => {
      status.style.display = 'none'
    }, isError ? 6000 : 4000)
  }

  button.addEventListener('click', async () => {
    if (button.disabled) return
    button.disabled = true
    try {
      const data = collect()
      await copyText(JSON.stringify(data, null, 2))
      showStatus(`已复制 ${data.results.length} 条结果\n到 Plana Report Rev 的「导入参考解法」粘贴`, false)
    } catch (e) {
      showStatus('复制失败：' + (e && e.message ? e.message : String(e)), true)
    } finally {
      button.disabled = false
    }
  })

  // 只在有查询区域的页面显示（al1s 是单页应用，用 MutationObserver 跟着切换）
  let refreshTimer = 0
  function refreshVisibility() {
    const has = !!document.querySelector('#browse-heading, .browse-result-card')
    wrap.style.display = has ? 'flex' : 'none'
  }
  const observer = new MutationObserver(() => {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(refreshVisibility, 300)
  })
  observer.observe(document.documentElement, { childList: true, subtree: true })
  refreshVisibility()
})()
