// 프로젝트 설정 (한 곳에서 관리). vite.web.config.ts·스크립트·앱이 함께 읽는다.
// 이 파일에는 브라우저/번들 전용 API를 쓰지 않는다 (Node 스크립트에서도 그대로 import 한다).

export interface AppConfig {
  /** 로컬 전용 모드: 로그인·동기화·공유 통계·관리 화면을 끈다. VITE_LOCAL_ONLY=0 으로만 끌 수 있다(시험용) */
  localOnly: boolean
  /** 사이트 하위 경로. 예: '/' 또는 '/BA-Plana-Report-Rev/' (VITE_BASE_PATH 로 덮어쓴다) */
  basePath: string
  /** 学生数据主显示语言（SchaleDB 语言代码；'zh' = 民译简体中文，'cn' = 国服简中） */
  dataLang: string
  /** 缘分台词的语音文本语言（SchaleDB 的 zh 台词几乎未翻译，默认用 cn 的中文文本） */
  dataVoiceLang: string
  /** OCR 언어 그룹 (tesseract 학습 데이터 이름 조합) */
  ocrGroups: string[]
  /** 打包进站点的 OCR 语言（设置界面只能从这里选择；默认包含简中/繁中/日文/英文/韩文） */
  ocrLangs: string[]
  /** 시즌이 하나도 없을 때 자동으로 만드는 시즌 이름 */
  defaultSeasonName: string
  /** 예전에 기록을 모아 두던 임시 시즌 이름 */
  scratchSeasonName: string
  /** fork 저장소 주소 (README·설정 링크) */
  projectUrl: string
}

/** 기본값 (환경 변수 없이 스크립트·시험에서 쓸 때) */
export const DEFAULT_APP_CONFIG: AppConfig = {
  localOnly: true,
  basePath: '/',
  dataLang: 'zh',
  dataVoiceLang: 'cn',
  ocrGroups: ['chi_sim+chi_tra+eng', 'jpn'],
  ocrLangs: ['chi_sim', 'chi_tra', 'jpn', 'eng', 'kor'],
  defaultSeasonName: '默认赛季',
  scratchSeasonName: '临时赛季',
  projectUrl: 'https://github.com/Agent-0808/BA-Plana-Report-Rev',
}

/** '/' 또는 'xxx/' 형태로 맞춘다. 빈 값이면 '/' */
export function normalizeBasePath(raw: string | undefined | null): string {
  const v = (raw ?? '').trim()
  if (!v || v === '/') return '/'
  return `/${v.replace(/^\/+|\/+$/g, '')}/`
}

/** 环境变量(VITE_LOCAL_ONLY, VITE_BASE_PATH, VITE_DATA_LANG, VITE_VOICE_LANG, VITE_OCR_GROUPS, VITE_OCR_LANGS)를 반영한 설정 */
export function resolveAppConfig(env: Record<string, string | undefined> = {}): AppConfig {
  const base = env.VITE_BASE_PATH !== undefined && env.VITE_BASE_PATH.trim() !== '' ? env.VITE_BASE_PATH : DEFAULT_APP_CONFIG.basePath
  const lang = env.VITE_DATA_LANG?.trim()
  const voiceLang = env.VITE_VOICE_LANG?.trim()
  const splitList = (raw: string | undefined) => (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const groups = splitList(env.VITE_OCR_GROUPS)
  const ocrLangs = splitList(env.VITE_OCR_LANGS)
  return {
    ...DEFAULT_APP_CONFIG,
    localOnly: env.VITE_LOCAL_ONLY !== '0',
    basePath: normalizeBasePath(base),
    dataLang: lang || DEFAULT_APP_CONFIG.dataLang,
    dataVoiceLang: voiceLang || DEFAULT_APP_CONFIG.dataVoiceLang,
    ...(groups.length ? { ocrGroups: groups } : {}),
    ...(ocrLangs.length ? { ocrLangs } : {}),
  }
}
