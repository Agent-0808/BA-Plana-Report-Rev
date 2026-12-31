import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { cspPlugin } from './csp.config'
import { DEFAULT_APP_CONFIG } from './app.config'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react(), cspPlugin('electron')],
    // 데스크톱 앱은 서버 기능을 그대로 쓸 수 있다 (로컬 전용 모드는 웹 기본값)
    define: { __APP_CONFIG__: JSON.stringify({ ...DEFAULT_APP_CONFIG, localOnly: false }) },
    // 플랫폼마다 다른 부분(작업 스레드 생성, 시작 준비)은 이 한 파일로 갈아 끼운다
    resolve: { alias: { '@platform': resolve('src/renderer/src/platform/electron.ts') } },
    publicDir: resolve('src/renderer/public'),
    worker: { format: 'es' },
  },
})
