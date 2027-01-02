// Electron: preload가 내놓은 다리(window.baDesktop)로 window.api를 조립한다.
// 작업 스레드는 인라인(blob)으로 만든다. file://로 연 화면에서 별도 파일 Worker는 막히기 쉽기 때문이다.

import RecognizeWorker from '../workers/recognize.worker?worker&inline'
import type { BaApi, DesktopBridge } from '../../../preload/api'
import type { Platform } from './types'

let setup: Promise<void> | null = null

async function start(): Promise<void> {
  const bridge = window.baDesktop
  if (!bridge) throw new Error('앱을 준비하지 못했어요. 다시 실행해 주세요.')
  const api: BaApi = { ...bridge.api, platform: 'electron' }
  window.api = api
}

export const platform: Platform = {
  init() {
    setup ??= start().catch((e: unknown) => {
      setup = null
      throw e
    })
    return setup
  },
  createRecognizeWorker: () => new RecognizeWorker(),
}

declare global {
  interface Window {
    /** preload가 내놓은 다리 (Electron만) */
    baDesktop?: DesktopBridge
  }
}
