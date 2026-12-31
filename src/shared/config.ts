// 앱이 쓰는 설정 값 (app.config.ts). 웹 빌드는 vite가 __APP_CONFIG__로 넣어 주고,
// 주입이 없는 곳(Electron 빌드·시험)은 기본값을 쓴다.

import { DEFAULT_APP_CONFIG, type AppConfig } from '../../app.config'

declare const __APP_CONFIG__: Partial<AppConfig> | undefined

const injected = typeof __APP_CONFIG__ !== 'undefined' ? __APP_CONFIG__ : undefined

export const APP_CONFIG: AppConfig = { ...DEFAULT_APP_CONFIG, ...injected }
