// 浏览器端 node:fs 垫片：把 main 里的 BA-DATA 文件操作映射到 IndexedDB 虚拟文件系统。
import * as vfs from "../vfs.js";
import * as path from "./path.js";

const ROOT = "/ba-data";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

function enoent(p) {
  const err = new Error(`ENOENT: no such file or directory, '${p}'`);
  err.code = "ENOENT";
  return err;
}

function einval(p) {
  const err = new Error(`Invalid path outside virtual data root: ${p}`);
  err.code = "EINVAL";
  return err;
}

function toKey(p) {
  const full = path.join("/", String(p));
  if (full === ROOT) return "";
  if (!full.startsWith(`${ROOT}/`)) throw einval(p);
  return full.slice(ROOT.length + 1);
}

function isDir(key) {
  if (key === "") return true;
  const prefix = `${key}/`;
  return vfs.list().some((k) => k.startsWith(prefix));
}

function toStored(data) {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw new TypeError("Unsupported file data type");
}

function decode(record, options) {
  const encoding = typeof options === "string" ? options : options?.encoding;
  if (encoding) {
    if (typeof record.data === "string") return record.data;
    return decoder.decode(record.data);
  }
  if (typeof record.data === "string") return encoder.encode(record.data);
  return record.data;
}

function sizeOf(record) {
  return typeof record.data === "string" ? encoder.encode(record.data).length : record.data.byteLength;
}

function dirent(name, directory) {
  return {
    name,
    isFile: () => !directory,
    isDirectory: () => directory,
    isSymbolicLink: () => false,
  };
}

const promises = {
  async access(file) {
    const key = toKey(file);
    if (key === "") return;
    if (vfs.has(key) || isDir(key)) return;
    throw enoent(file);
  },

  async mkdir(dir) {
    toKey(dir);
  },

  async readFile(file, options) {
    const record = await vfs.get(toKey(file));
    if (!record) throw enoent(file);
    return decode(record, options);
  },

  async writeFile(file, data) {
    const key = toKey(file);
    if (key === "") throw einval(file);
    await vfs.put(key, toStored(data));
  },

  async copyFile(src, dest) {
    const record = await vfs.get(toKey(src));
    if (!record) throw enoent(src);
    await vfs.put(toKey(dest), record.data);
  },

  async rename(oldPath, newPath) {
    const from = toKey(oldPath);
    const to = toKey(newPath);
    const record = await vfs.get(from);
    if (record) {
      await vfs.put(to, record.data);
      await vfs.del(from);
      return;
    }
    const prefix = `${from}/`;
    const moved = vfs.list().filter((k) => k.startsWith(prefix));
    if (!moved.length) throw enoent(oldPath);
    for (const key of moved) {
      const item = await vfs.get(key);
      if (item) await vfs.put(to + key.slice(from.length), item.data);
    }
    for (const key of moved) await vfs.del(key);
  },

  async rm(file, options = {}) {
    const key = toKey(file);
    const keys = vfs.list();
    const targets = key === "" ? keys : keys.filter((k) => k === key || (options.recursive && k.startsWith(`${key}/`)));
    if (!targets.length) {
      if (options.force) return;
      throw enoent(file);
    }
    if (!options.recursive && targets.some((k) => k !== key)) {
      const err = new Error(`EISDIR: illegal operation on a directory, '${file}'`);
      err.code = "EISDIR";
      throw err;
    }
    for (const k of targets) await vfs.del(k);
  },

  async readdir(dir, options = {}) {
    const key = toKey(dir);
    if (key !== "" && !isDir(key)) throw enoent(dir);
    const prefix = key === "" ? "" : `${key}/`;
    const entries = new Map();
    for (const k of vfs.list()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      if (!rest) continue;
      const slash = rest.indexOf("/");
      if (slash < 0) {
        if (!entries.has(rest)) entries.set(rest, false);
      } else {
        entries.set(rest.slice(0, slash), true);
      }
    }
    if (options.recursive) {
      const out = new Set();
      for (const k of vfs.list()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (!rest) continue;
        // 与 Node 一致：递归结果同时包含目录名和文件名（相对 dir 的路径）
        for (let idx = rest.indexOf("/"); idx >= 0; idx = rest.indexOf("/", idx + 1)) {
          out.add(rest.slice(0, idx));
        }
        out.add(rest);
      }
      return [...out].sort();
    }
    const result = [...entries.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (options.withFileTypes) return result.map(([name, directory]) => dirent(name, directory));
    return result.map(([name]) => name);
  },

  async stat(file) {
    const key = toKey(file);
    if (key === "") return { size: 0, isFile: () => false, isDirectory: () => true };
    const record = await vfs.get(key);
    if (record) {
      const size = sizeOf(record);
      return { size, isFile: () => true, isDirectory: () => false };
    }
    if (isDir(key)) return { size: 0, isFile: () => false, isDirectory: () => true };
    throw enoent(file);
  },
};

export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };

function unsupported(name) {
  return () => {
    throw new Error(`${name} is not supported in the web build`);
  };
}

export const mkdirSync = unsupported("mkdirSync");
export const copyFileSync = unsupported("copyFileSync");
export { promises };
export default { promises, constants };
