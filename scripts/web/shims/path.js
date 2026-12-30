// 浏览器端 node:path 垫片：只实现 main 中用到的 POSIX 子集。
export const sep = "/";

export function normalize(p) {
  if (typeof p !== "string") throw new TypeError("path must be a string");
  if (p === "") return ".";
  const abs = p.startsWith("/");
  const parts = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length && parts[parts.length - 1] !== "..") parts.pop();
      else if (!abs) parts.push("..");
    } else {
      parts.push(seg);
    }
  }
  const body = parts.join("/");
  if (abs) return `/${body}`;
  return body || ".";
}

export function join(...parts) {
  const list = parts.filter((p) => typeof p === "string" && p !== "");
  if (!list.length) return ".";
  return normalize(list.join("/"));
}

export function resolve(...parts) {
  let resolved = "";
  for (let i = parts.length - 1; i >= -1; i--) {
    const p = i >= 0 ? parts[i] : "/";
    if (!p) continue;
    resolved = resolved ? `${p}/${resolved}` : p;
    if (p.startsWith("/")) break;
  }
  const n = normalize(resolved);
  return n.startsWith("/") ? n : `/${n}`;
}

export function dirname(p) {
  const s = String(p);
  if (s === "/") return "/";
  const idx = s.lastIndexOf("/");
  if (idx < 0) return ".";
  if (idx === 0) return "/";
  return s.slice(0, idx);
}

export function basename(p, ext = "") {
  const s = String(p).replace(/\/+$/, "");
  const idx = s.lastIndexOf("/");
  const base = idx < 0 ? s : s.slice(idx + 1);
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
}

export function relative(from, to) {
  const f = resolve(from).split("/").filter(Boolean);
  const t = resolve(to).split("/").filter(Boolean);
  let i = 0;
  while (i < f.length && i < t.length && f[i] === t[i]) i++;
  return [...f.slice(i).map(() => ".."), ...t.slice(i)].join("/");
}

export function isAbsolute(p) {
  return String(p).startsWith("/");
}

export default { sep, normalize, join, resolve, dirname, basename, relative, isAbsolute };
