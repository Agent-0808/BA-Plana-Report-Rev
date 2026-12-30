#!/usr/bin/env node
/**
 * 构建期从上游 data 分支获取学生数据（JSON + icons + portraits）。
 * 采用 codeload 源码包一次性下载并解压，避免 git 逐 blob 拉取在慢网络下卡住；
 * 可用 --no-portraits 跳过约 40MB 的 portraits。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REPO = "https://github.com/NXYUI/BA-Plana-Report.git";
const DEFAULT_REF = "data";
const DEFAULT_OUT = join(ROOT, "dist-web", "data");
const JSON_FILES = ["students.json", "skills.json", "bond.json", "meta.json"];
const ICONS_DIR = "icons";
const PORTRAITS_DIR = "portraits";

function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, repo: DEFAULT_REPO, ref: DEFAULT_REF, portraits: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" && argv[i + 1]) opts.out = resolve(argv[++i]);
    else if (a === "--repo" && argv[i + 1]) opts.repo = argv[++i];
    else if (a === "--ref" && argv[i + 1]) opts.ref = argv[++i];
    else if (a === "--no-portraits") opts.portraits = false;
  }
  return opts;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function resolveCommit(repo, ref) {
  try {
    return git(["ls-remote", repo, `refs/heads/${ref}`]).trim().split(/\s+/)[0] || null;
  } catch {
    return null;
  }
}

function archiveUrl(repo, ref) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(repo);
  if (!m) throw new Error(`无法从仓库地址推导 codeload 下载地址: ${repo}`);
  return `https://codeload.github.com/${m[1]}/${m[2]}/tar.gz/refs/heads/${encodeURIComponent(ref)}`;
}

async function download(url, file) {
  // 使用 curl 而非 Node fetch：本机 Node 不信任 Windows 证书库中的代理证书
  execFileSync("curl", ["-L", "--fail", "--silent", "--show-error", "--retry", "3", "-o", file, url], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  return statSync(file).size;
}

async function main() {
  const { out, repo, ref, portraits } = parseArgs(process.argv.slice(2));
  const tmp = mkdtempSync(join(tmpdir(), "ba-plana-data-"));
  try {
    const commit = resolveCommit(repo, ref);
    const url = archiveUrl(repo, ref);
    const archive = join(tmp, "data.tar.gz");
    console.log(`[fetch-data] downloading ${url} ...`);
    const bytes = await download(url, archive);
    console.log(`[fetch-data] downloaded ${(bytes / 1024 / 1024).toFixed(1)} MB`);

    const extractDir = join(tmp, "src");
    mkdirSync(extractDir, { recursive: true });
    execFileSync("tar", ["-xzf", archive, "-C", extractDir], { stdio: ["ignore", "ignore", "inherit"] });
    const top = readdirSync(extractDir)
      .map((n) => join(extractDir, n))
      .find((p) => statSync(p).isDirectory());
    if (!top) throw new Error("源码包解压后未找到顶层目录");

    const meta = JSON.parse(readFileSync(join(top, "meta.json"), "utf8"));
    const expected = [
      ["students.json", meta.sha256],
      ["skills.json", meta.skills?.sha256],
      ["bond.json", meta.bond?.sha256],
    ];
    for (const [name, want] of expected) {
      if (!want) throw new Error(`meta.json missing sha256 for ${name}`);
      const got = sha256(join(top, name));
      if (got !== want) throw new Error(`sha256 mismatch for ${name}: ${got} != ${want}`);
    }
    console.log("[fetch-data] sha256 verified: students.json, skills.json, bond.json");

    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    for (const name of JSON_FILES) cpSync(join(top, name), join(out, name));
    if (existsSync(join(top, ICONS_DIR))) {
      cpSync(join(top, ICONS_DIR), join(out, ICONS_DIR), { recursive: true });
    } else {
      console.warn("[fetch-data] warning: icons/ not found upstream");
    }
    if (portraits) {
      if (existsSync(join(top, PORTRAITS_DIR))) {
        cpSync(join(top, PORTRAITS_DIR), join(out, PORTRAITS_DIR), { recursive: true });
      } else {
        console.warn("[fetch-data] warning: portraits/ not found upstream");
      }
    } else {
      console.log("[fetch-data] skipped portraits (--no-portraits)");
    }
    writeFileSync(
      join(out, "fetch-info.json"),
      JSON.stringify({ source: repo, ref, commit, fetchedAt: new Date().toISOString() }, null, 2) + "\n"
    );
    console.log(`[fetch-data] done -> ${out} (upstream commit ${commit ? commit.slice(0, 12) : "unknown"})`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(`[fetch-data] ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
