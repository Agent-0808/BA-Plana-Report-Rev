// 웹 버전 빌드 (Cloudflare Pages 등 정적 호스팅용). Electron과 같은 화면 코드를 쓰고 '@platform'만 웹 구현으로 바꾼다.
//   npm run dev:web    개발 서버
//   npm run build:web  dist-web/ 에 결과물 (_headers 포함)
//   npm run build:web:desktop  Tauri용 (mode=desktop)：不打包立绘，base 为 /
// 정적 파일은 .web-public/ 에 모아 publicDir로 쓴다: 공용 아이콘, 서비스 워커, OCR 작업 스레드·엔진·한국어 데이터.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cspPlugin, webHeaders, webSecurityHeaders } from './csp.config'
import { resolveAppConfig, type AppConfig } from './app.config'

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const tesseractVersion = (JSON.parse(readFileSync('node_modules/tesseract.js/package.json', 'utf8')) as { version: string }).version
const coreVersion = (JSON.parse(readFileSync('node_modules/tesseract.js-core/package.json', 'utf8')) as { version: string }).version
/** tesseract 语言包的数据版本（@tesseract.js-data/<lang> 的目录名） */
const tesseractDataDir = '4.0.0_best_int'

const publicDir = resolve('.web-public')

/** 크기가 다를 때만 복사 (개발 서버를 켤 때마다 수 MB를 다시 쓰지 않게) */
function copyIfChanged(from: string, to: string): void {
  if (existsSync(to) && statSync(to).size === statSync(from).size) return
  mkdirSync(dirname(to), { recursive: true })
  cpSync(from, to)
}

/** .web-public/ 준비. OCR은 LSTM 전용 엔진만 쓰므로(OEM 1) 그 세 가지(일반·SIMD·relaxed SIMD)만 올린다 */
function webAssets(appConfig: AppConfig, tesseractDir: string): Plugin {
  return {
    name: 'ba-web-assets',
    config() {
      // 예전 버전 OCR 폴더는 지운다
      const tess = join(publicDir, 'tesseract')
      if (existsSync(tess)) {
        for (const name of readdirSync(tess)) {
          if (`tesseract/${name}` !== tesseractDir) rmSync(join(tess, name), { recursive: true, force: true })
        }
      }
      cpSync('src/renderer/public', publicDir, { recursive: true })
      cpSync('web/sw.js', join(publicDir, 'sw.js'))
      cpSync('web/privacy.html', join(publicDir, 'privacy.html'))
      copyIfChanged('node_modules/tesseract.js/dist/worker.min.js', join(publicDir, tesseractDir, 'worker.min.js'))
      for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
        const file = `tesseract-core-${variant}.wasm.js`
        copyIfChanged(join('node_modules/tesseract.js-core', file), join(publicDir, tesseractDir, 'core', file))
      }
      for (const lang of [...new Set(appConfig.ocrLangs)].sort()) {
        const from = `node_modules/@tesseract.js-data/${lang}/${tesseractDataDir}/${lang}.traineddata.gz`
        if (!existsSync(from)) throw new Error(`缺少 OCR 语言包: ${from}（请先 npm install 或检查 app.config.ts 的 ocrLangs）`)
        copyIfChanged(from, join(publicDir, tesseractDir, 'lang', `${lang}.traineddata.gz`))
      }
    },
  }
}

/** 桌面便携版：拷贝完成后删掉 dist-web 里的立绘（约 41MB），页面回退为头像或隐藏立绘位 */
function stripPortraits(): Plugin {
  return {
    name: 'ba-strip-portraits',
    apply: 'build',
    closeBundle() {
      rmSync(resolve('dist-web', 'data', 'portraits'), { recursive: true, force: true })
    },
  }
}

/** Cloudflare Pages가 읽는 보안·캐시 헤더 */
function pagesHeaders(): Plugin {
  return {
    name: 'ba-pages-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: webHeaders() })
    },
  }
}

export default defineConfig(({ mode }) => {
  const appConfig = resolveAppConfig(process.env, { desktop: mode === 'desktop' })
  /** 打包进站点的 OCR 语言（来自 app.config.ts 的 ocrLangs，排序后写进目录名以便稳定缓存） */
  const ocrLangs = [...new Set(appConfig.ocrLangs)].sort()
  /** 任务线程、引擎与语言包版本都在路径里，因此可以长期缓存 */
  const tesseractDir = `tesseract/${tesseractVersion}-core${coreVersion}-${ocrLangs.map((l) => `${l}${tesseractDataDir}`).join('-')}`
  /** 사이트 하위 경로 (GitHub Pages 등). VITE_BASE_PATH 또는 app.config.ts의 basePath */
  const basePath = appConfig.basePath

  return {
    root: resolve('src/renderer'),
    base: basePath,
    publicDir,
    plugins: [
      webAssets(appConfig, tesseractDir),
      ...(appConfig.includePortraits ? [] : [stripPortraits()]),
      react(),
      cspPlugin('web'),
      pagesHeaders(),
    ],
    resolve: { alias: { '@platform': resolve('src/renderer/src/platform/web.ts') } },
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __TESSERACT_DIR__: JSON.stringify(tesseractDir),
      __APP_CONFIG__: JSON.stringify(appConfig),
    },
    worker: { format: 'es' },
    build: {
      outDir: resolve('dist-web'),
      emptyOutDir: true,
      target: 'es2022',
      // Pretendard 가변 글꼴(2MB)은 한 파일로 둔다
      chunkSizeWarningLimit: 1500,
    },
    server: { port: 5180, strictPort: true },
    // 미리보기는 배포(_headers)와 같은 보안 헤더로 띄워, CSP 아래에서도 작업 스레드·OCR이 도는지 확인할 수 있게 한다
    preview: { port: 5181, strictPort: true, headers: webSecurityHeaders() },
  }
})
