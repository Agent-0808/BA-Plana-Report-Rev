// 浏览器版 Service Worker：拦截 ./vfs/* 图片请求。
// 先查 IndexedDB 里的用户数据，读不到再回退到构建期打包在 ./data 下的只读资源。
const DB_NAME = "ba-plana-report-vfs";
const STORE_NAME = "files";
const VFS_DIR = "vfs/";

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "path" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function readFile(rel) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(rel);
    req.onsuccess = () => resolve(req.result ? req.result.data : null);
    req.onerror = () => reject(req.error);
  });
}

function contentTypeOf(rel) {
  if (rel.endsWith(".webp")) return "image/webp";
  if (rel.endsWith(".png")) return "image/png";
  if (rel.endsWith(".jpg") || rel.endsWith(".jpeg")) return "image/jpeg";
  if (rel.endsWith(".json")) return "application/json";
  if (rel.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function toBody(data) {
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

async function handle(request, url, prefix) {
  let rel;
  try {
    rel = decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    const data = await readFile(rel);
    if (data !== null && data !== undefined) {
      return new Response(toBody(data), {
        status: 200,
        headers: { "Content-Type": contentTypeOf(rel), "Cache-Control": "no-store" },
      });
    }
  } catch {
    // 读取失败时继续尝试内置资源
  }
  const bundled = new URL(`data/${rel.split("/").map(encodeURIComponent).join("/")}`, self.registration.scope);
  return fetch(bundled, { cache: "force-cache" });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin) return;
  const prefix = `${scope.pathname}${VFS_DIR}`;
  if (!url.pathname.startsWith(prefix)) return;
  event.respondWith(handle(event.request, url, prefix));
});
