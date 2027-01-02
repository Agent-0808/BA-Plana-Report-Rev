// 화면 밖에 떠 있는 것(모모톡 창)에서 화면 옮기기. 화면 전환은 App이 이벤트로 받는다

const NAVIGATE = 'ba:navigate'

/** 이 화면으로 옮긴다 (App의 화면 이름: 'defense', 'students' 등) */
export function navigateTo(page: string): void {
  window.dispatchEvent(new CustomEvent(NAVIGATE, { detail: page }))
}

/** App: 화면 전환 요청을 받는다. 정리 함수를 돌려준다 */
export function onNavigate(go: (page: string) => void): () => void {
  const handler = (e: Event) => go((e as CustomEvent<string>).detail)
  window.addEventListener(NAVIGATE, handler)
  return () => window.removeEventListener(NAVIGATE, handler)
}
