// 浏览器端 node:url 垫片：main 里只在桌面窗口逻辑（已截断）中引用。
export function pathToFileURL(value) {
  return new URL(`file://${String(value)}`);
}

export function fileURLToPath(value) {
  const url = value instanceof URL ? value : new URL(String(value));
  return decodeURIComponent(url.pathname);
}

export default { pathToFileURL, fileURLToPath };
