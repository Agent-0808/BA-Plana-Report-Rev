"use strict";
const electron = require("electron");
const node_fs = require("node:fs");
const node_path = require("node:path");
const node_url = require("node:url");
const node_os = require("node:os");
const fflate = require("fflate");
const tesseract_js = require("tesseract.js");
const node_http = require("node:http");
const node_crypto = require("node:crypto");
const SLOT_COUNT = 6;
const DATA_DIR_NAME = "BA-DATA";
const APP_DIR_NAME = "BA Plana Report";
const LEGACY_APP_DIR_NAMES = ["BA Combat", "BA Tactical Analyzer"];
const SCRATCH_SEASON_NAME = "임시 기록";
const SITE_URL = "https://plana.report";
const OFFICIAL_SEASONS_URL = `${SITE_URL}/api/seasons`;
const PRIVACY_URL = `${SITE_URL}/privacy.html`;
const OWNED_MAX = 800;
const FAVORITES_MAX = 100;
const COMMUNITY_URL = "https://discord.gg/bP3QCEsqsH";
const PROJECT_URL = "https://github.com/NXYUI/BA-Plana-Report";
const EXTERNAL_LINKS = [COMMUNITY_URL, PROJECT_URL, PRIVACY_URL];
function testDataRoot() {
  const v = process.env.BA_TEST_DATA_ROOT;
  if (!v) return null;
  if (!electron.app.isPackaged) return v;
  const rel = node_path.relative(node_path.resolve(node_os.tmpdir()), node_path.resolve(v));
  return rel && !rel.startsWith("..") && !node_path.isAbsolute(rel) ? v : null;
}
function resolveDataPaths() {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const appData = electron.app.getPath("appData");
  const testRoot2 = testDataRoot();
  if (testRoot2) {
    return { primary: node_path.join(testRoot2, DATA_DIR_NAME), mirror: node_path.join(testRoot2, "mirror", DATA_DIR_NAME), portable: false, legacyMirrors: [] };
  }
  const suffix = electron.app.isPackaged ? "" : " (dev)";
  const mirrorOf = (name) => node_path.join(appData, `${name}${suffix}`, DATA_DIR_NAME);
  const legacyMirrors = LEGACY_APP_DIR_NAMES.map(mirrorOf);
  if (!electron.app.isPackaged) {
    return { primary: node_path.join(electron.app.getAppPath(), DATA_DIR_NAME), mirror: mirrorOf(APP_DIR_NAME), portable: false, legacyMirrors };
  }
  const baseDir = portableDir ?? node_path.dirname(process.execPath);
  return { primary: node_path.join(baseDir, DATA_DIR_NAME), mirror: mirrorOf(APP_DIR_NAME), portable: Boolean(portableDir), legacyMirrors };
}
async function migrateLegacyMirror(paths2) {
  const exists2 = (p) => node_fs.promises.access(p).then(
    () => true,
    () => false
  );
  if (await exists2(paths2.mirror)) return null;
  for (const legacy of paths2.legacyMirrors) {
    if (!await exists2(legacy)) continue;
    await node_fs.promises.mkdir(node_path.dirname(paths2.mirror), { recursive: true });
    await node_fs.promises.rename(legacy, paths2.mirror);
    return legacy;
  }
  return null;
}
const IMAGE_PATHS = [
  /^icons\/\d{1,7}\.webp$/,
  /^refs\/\d{1,7}\/[0-9a-f-]{16,36}(-(left|right)-\d)?\.png$/,
  /^battles\/[0-9a-f-]{36}\.jpg$/,
  /^skill-icons\/[A-Za-z0-9_]{1,80}\.webp$/,
  // 학생 전신 일러스트 (당번·학생 뽑기)
  /^portraits\/\d{1,7}\.webp$/
];
const CACHE_PATHS = [
  /^student-skills\.json$/,
  /^alias-presets\.json$/,
  /^skill-icons\/[A-Za-z0-9_]{1,80}\.webp$/,
  // 학생 프로필·대사 (src/shared/bond.ts), 전신 일러스트
  /^student-bond\.json$/,
  /^portraits\/\d{1,7}\.webp$/
];
const LOCAL_PATHS = [/^duty\.json$/];
const DATA_PATHS = [
  /^data\.json$/,
  /^roster\.json$/,
  /^settings\.json$/,
  // 서버의 공식 시즌 목록을 받아 둔 것 (오프라인·데스크톱용 캐시)
  /^official-seasons\.json$/,
  // 상대 기록: 이 기기에만 두고 서버로 보내지 않는다 (로컬 백업에는 넣는다)
  /^opponents\.json$/,
  // 내 부대 (매치업 찾기 프리셋): 백업에 넣고, 웹에서 로그인하면 계정과 동기화한다
  /^squads\.json$/,
  // 인연 기록 (당번 근무·말 걸기·선물·생일 축하, src/shared/bondLog.ts): 백업에 넣고 계정과 동기화한다
  /^bond-log\.json$/,
  ...CACHE_PATHS,
  ...LOCAL_PATHS,
  ...IMAGE_PATHS
];
const isDataPath = (rel) => DATA_PATHS.some((re) => re.test(rel));
const isBackupPath = (rel) => isDataPath(rel) && ![...CACHE_PATHS, ...LOCAL_PATHS].some((re) => re.test(rel));
const isImagePath = (rel) => IMAGE_PATHS.some((re) => re.test(rel));
function contentTypeOf(rel) {
  if (rel.endsWith(".webp")) return "image/webp";
  if (rel.endsWith(".png")) return "image/png";
  if (rel.endsWith(".jpg")) return "image/jpeg";
  if (rel.endsWith(".json")) return "application/json";
  return "application/octet-stream";
}
function isDataShape(d) {
  const x = d;
  return !!x && Array.isArray(x.seasons) && Array.isArray(x.battles);
}
const MARKER = "data.json";
async function exists(p) {
  try {
    await node_fs.promises.access(p, node_fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
async function isValidJson(file) {
  try {
    JSON.parse(await node_fs.promises.readFile(file, "utf8"));
    return true;
  } catch {
    return false;
  }
}
async function backupJson(file) {
  if (file.endsWith(".json") && await exists(file) && await isValidJson(file)) await node_fs.promises.copyFile(file, `${file}.bak`);
}
async function atomicWrite(file, data) {
  await node_fs.promises.mkdir(node_path.dirname(file), { recursive: true });
  await backupJson(file);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await node_fs.promises.writeFile(tmp, data);
  await node_fs.promises.rename(tmp, file);
}
async function atomicCopy(from, to) {
  await node_fs.promises.mkdir(node_path.dirname(to), { recursive: true });
  await backupJson(to);
  const tmp = `${to}.${process.pid}.${Date.now()}.tmp`;
  await node_fs.promises.copyFile(from, tmp);
  await node_fs.promises.rename(tmp, to);
}
async function readMetaFile(file) {
  if (!await exists(file)) return { state: "missing", dataId: null, revision: 0 };
  try {
    const d = JSON.parse(await node_fs.promises.readFile(file, "utf8"));
    if (!isDataShape(d)) return { state: "corrupt", dataId: null, revision: 0 };
    return { state: "ok", dataId: d.dataId ?? null, revision: d.revision ?? 0 };
  } catch {
    return { state: "corrupt", dataId: null, revision: 0 };
  }
}
const readMeta = (dir) => readMetaFile(node_path.join(dir, MARKER));
async function syncTree(src, dst) {
  let copied = 0;
  for (const rel of await walkDataFiles(src)) {
    if (rel === MARKER) continue;
    const from = node_path.join(src, ...rel.split("/"));
    const to = node_path.join(dst, ...rel.split("/"));
    if (!rel.endsWith(".json")) {
      const [s, d] = await Promise.all([node_fs.promises.stat(from), node_fs.promises.stat(to).catch(() => null)]);
      if (d && d.size === s.size) continue;
    }
    await atomicCopy(from, to);
    copied++;
  }
  const marker = node_path.join(src, MARKER);
  if (await exists(marker)) {
    await atomicCopy(marker, node_path.join(dst, MARKER));
    copied++;
  }
  return copied;
}
async function walkDataFiles(root, dir = root) {
  const out = [];
  const entries = await node_fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const full = node_path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walkDataFiles(root, full));
    else if (e.isFile()) {
      const rel = node_path.relative(root, full).split(node_path.sep).join("/");
      if (isDataPath(rel)) out.push(rel);
    }
  }
  return out;
}
class DataStore {
  primary;
  mirror;
  status = { ok: true, lastError: null, restoredFromMirror: false };
  /** 기본 폴더에 쓸 수 없어서 미러만 쓰는 중인지 */
  primaryWritable = true;
  queue = Promise.resolve();
  constructor(primary, mirror) {
    this.primary = primary;
    this.mirror = mirror;
  }
  async init() {
    try {
      await node_fs.promises.mkdir(this.primary, { recursive: true });
      const probe = node_path.join(this.primary, ".write-test");
      await node_fs.promises.writeFile(probe, "ok");
      await node_fs.promises.rm(probe);
    } catch (e) {
      this.primaryWritable = false;
      this.status.lastError = `기본 데이터 폴더에 쓸 수 없어 %APPDATA% 폴더만 사용해요: ${e.message}`;
      this.primary = this.mirror;
      await node_fs.promises.mkdir(this.mirror, { recursive: true });
      if ((await readMeta(this.mirror)).state === "corrupt") await this.recoverCorrupt(this.mirror, "%APPDATA%");
      return;
    }
    try {
      let p = await readMeta(this.primary);
      if (p.state === "corrupt") p = await this.recoverCorrupt(this.primary, "기본 폴더");
      let m = await readMeta(this.mirror);
      if (m.state === "corrupt") m = await this.recoverCorrupt(this.mirror, "%APPDATA% 미러");
      if (p.state !== "ok") {
        if (m.state === "ok") {
          await syncTree(this.mirror, this.primary);
          this.status.restoredFromMirror = true;
        }
        return;
      }
      if (m.state === "ok" && m.dataId !== null && p.dataId !== null && m.dataId !== p.dataId) {
        const keep = `${this.mirror}.other-${m.dataId.slice(0, 8)}-${Date.now()}`;
        await node_fs.promises.rename(this.mirror, keep);
        this.status.lastError = `미러 폴더에 다른 데이터가 있어서 따로 보관했어요: ${keep}`;
        await this.mirrorSafely(() => syncTree(this.primary, this.mirror));
        return;
      }
      if (m.state === "ok" && m.revision > p.revision) {
        await syncTree(this.mirror, this.primary);
        this.status.restoredFromMirror = true;
        return;
      }
      await this.mirrorSafely(() => syncTree(this.primary, this.mirror));
    } catch (e) {
      this.status.ok = false;
      this.status.lastError = `데이터 폴더를 맞추지 못했어요: ${e.message}`;
    }
  }
  /** 깨진 data.json은 이름을 바꿔 남겨 두고, 직전 판(.bak)이 멀쩡하면 그것으로 되돌린다 */
  async recoverCorrupt(dir, label) {
    const file = node_path.join(dir, MARKER);
    await node_fs.promises.rename(file, `${file}.corrupt-${Date.now()}`);
    const bak = await readMetaFile(`${file}.bak`);
    if (bak.state === "ok") {
      await atomicCopy(`${file}.bak`, file);
      this.status.lastError = `${label}의 data.json이 손상돼서 직전 판으로 되돌렸어요.`;
      return bak;
    }
    this.status.lastError = `${label}의 data.json이 손상됐어요. 손상된 파일은 data.json.corrupt-…로 남겨 뒀어요.`;
    return { state: "missing", dataId: null, revision: 0 };
  }
  async mirrorSafely(fn) {
    if (!this.primaryWritable) return;
    try {
      await fn();
      this.status.ok = true;
    } catch (e) {
      this.status.ok = false;
      this.status.lastError = `%APPDATA% 미러에 쓰지 못했어요: ${e.message}`;
    }
  }
  enqueue(job) {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => void 0);
    return run;
  }
  resolve(rel) {
    const full = node_path.join(this.primary, rel);
    const back = node_path.relative(this.primary, full);
    if (back.startsWith("..") || back.includes(`..${node_path.sep}`)) throw new Error(`데이터 폴더 밖의 경로예요: ${rel}`);
    return full;
  }
  async readJson(rel, fallback) {
    try {
      return JSON.parse(await node_fs.promises.readFile(this.resolve(rel), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return fallback;
      throw e;
    }
  }
  writeJson(rel, value) {
    return this.writeFile(rel, JSON.stringify(value, null, 2));
  }
  writeFile(rel, data) {
    return this.enqueue(async () => {
      await atomicWrite(this.resolve(rel), data);
      await this.mirrorSafely(() => atomicWrite(node_path.join(this.mirror, rel), data));
    });
  }
  removeFile(rel) {
    return this.enqueue(async () => {
      await node_fs.promises.rm(this.resolve(rel), { force: true });
      await this.mirrorSafely(() => node_fs.promises.rm(node_path.join(this.mirror, rel), { force: true }));
    });
  }
  async fileExists(rel) {
    return exists(this.resolve(rel));
  }
  async readFile(rel) {
    try {
      return new Uint8Array(await node_fs.promises.readFile(this.resolve(rel)));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  listFiles() {
    return walkDataFiles(this.primary);
  }
  /**
   * 로그아웃하며 이 기기 기록을 지울 때: 지금 데이터 폴더와 미러에서 지운 기록이 남는 사본을 지운다
   * (직전 판 *.json.bak, 쓰다 남은 *.tmp, 손상본 *.corrupt-…, 복원 전 보관·준비 폴더). 남겨 두면 공용 PC의 다음 사람이 읽을 수 있다.
   * 다른 데이터 묶음을 옮겨 둔 미러 옆 폴더(.other-…)는 건드리지 않는다. 지우지 못한 것이 있으면 끝까지 해 본 뒤 알린다
   */
  purgeHistory() {
    return this.enqueue(async () => {
      let failed = 0;
      for (const dir of [this.primary, this.mirror]) {
        const names = await node_fs.promises.readdir(dir, { recursive: true }).catch(() => []);
        const doomed = names.filter(
          (n) => /^(before-restore-|\.restore-staging-)[^\\/]*$/.test(n) || n.endsWith(".json.bak") || n.endsWith(".tmp") || /\.corrupt-\d+$/.test(n)
        );
        for (const n of doomed) await node_fs.promises.rm(node_path.join(dir, n), { recursive: true, force: true }).catch(() => failed++);
      }
      if (failed) throw new Error(`데이터 폴더의 사본 ${failed}개를 지우지 못했어요. 다른 프로그램이 열고 있을 수 있어요. 앱을 닫고 데이터 폴더에서 직접 지워 주세요.`);
    });
  }
  /**
   * 백업 복원. 지금 파일들은 지우지 않고 before-restore-<시각> 폴더로 옮겨 보관한 뒤 새 파일로 바꾼다.
   * 1) 새 파일을 먼저 옆 준비 폴더에 모두 쓴다 — 디스크 부족·잠김은 여기서 걸리고, 지금 데이터는 그대로다
   * 2) 지금 파일을 보관 폴더로, 준비한 파일을 제자리로 옮긴다 (같은 드라이브 안 이름 바꾸기라 빠르고 거의 실패하지 않는다)
   * 2단계에서 실패하면 옮긴 것을 모두 되돌린다. 미러는 기본 폴더가 바뀐 뒤 같은 내용으로 다시 만든다.
   */
  replaceAll(files) {
    return this.enqueue(async () => {
      for (const rel of files.keys()) this.resolve(rel);
      const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
      const staging = node_path.join(this.primary, `.restore-staging-${stamp}`);
      const keep = node_path.join(this.primary, `before-restore-${stamp}`);
      const ordered = [...files.keys()].sort((a, b) => a === MARKER ? 1 : b === MARKER ? -1 : 0);
      try {
        for (const rel of ordered) {
          const to = node_path.join(staging, ...rel.split("/"));
          await node_fs.promises.mkdir(node_path.dirname(to), { recursive: true });
          await node_fs.promises.writeFile(to, files.get(rel));
        }
      } catch (e) {
        await node_fs.promises.rm(staging, { recursive: true, force: true }).catch(() => void 0);
        throw new Error(`복원할 파일을 쓰지 못했어요 (지금 데이터는 그대로예요): ${e.message}`);
      }
      const baks = (await node_fs.promises.readdir(this.primary)).filter((n) => /^(data|roster|settings)\.json\.bak$/.test(n));
      const current = [...await walkDataFiles(this.primary), ...baks];
      const moved = [];
      const placed = [];
      const move = async (from, to) => {
        await node_fs.promises.mkdir(node_path.dirname(to), { recursive: true });
        await node_fs.promises.rename(from, to);
      };
      try {
        for (const rel of current) {
          await move(this.resolve(rel), node_path.join(keep, ...rel.split("/")));
          moved.push(rel);
        }
        for (const rel of ordered) {
          await move(node_path.join(staging, ...rel.split("/")), this.resolve(rel));
          placed.push(rel);
        }
      } catch (e) {
        for (const rel of placed) await node_fs.promises.rm(this.resolve(rel), { force: true }).catch(() => void 0);
        for (const rel of moved) await move(node_path.join(keep, ...rel.split("/")), this.resolve(rel)).catch(() => void 0);
        await node_fs.promises.rm(staging, { recursive: true, force: true }).catch(() => void 0);
        await node_fs.promises.rm(keep, { recursive: true, force: true }).catch(() => void 0);
        throw new Error(`복원하지 못하고 원래 데이터로 되돌렸어요: ${e.message}`);
      }
      await node_fs.promises.rm(staging, { recursive: true, force: true }).catch(() => void 0);
      await this.mirrorSafely(async () => {
        for (const rel of await walkDataFiles(this.mirror)) await node_fs.promises.rm(node_path.join(this.mirror, rel), { force: true });
        for (const name of ["data.json.bak", "roster.json.bak", "settings.json.bak"]) await node_fs.promises.rm(node_path.join(this.mirror, name), { force: true });
        for (const rel of ordered) await atomicWrite(node_path.join(this.mirror, rel), files.get(rel));
      });
      return current.length ? keep : null;
    });
  }
}
const SCHALEDB_STUDENTS_URL = "https://schaledb.com/data/kr/students.min.json";
const STUDENT_DATA_SOURCES = [
  { url: "https://raw.githubusercontent.com/NXYUI/BA-Plana-Report/data/students.json", kind: "mirror" },
  { url: "https://cdn.jsdelivr.net/gh/NXYUI/BA-Plana-Report@data/students.json", kind: "mirror" },
  { url: SCHALEDB_STUDENTS_URL, kind: "schaledb" }
];
const MIN_STUDENTS = 100;
const MAX_STUDENTS$1 = 3e3;
const schaleIconUrl = (id) => `https://schaledb.com/images/student/icon/${id}.webp`;
const MIRROR_BASES = ["https://raw.githubusercontent.com/NXYUI/BA-Plana-Report/data", "https://cdn.jsdelivr.net/gh/NXYUI/BA-Plana-Report@data"];
const studentIconUrls = (id) => [...MIRROR_BASES.map((b) => `${b}/icons/student/${id}.webp`), schaleIconUrl(id)];
const iconPath = (id) => `icons/${id}.webp`;
const ownsAliases = (s) => s.aliasesOwn ?? s.aliases.length > 0;
const word = (v) => typeof v === "string" && /^[A-Za-z]{1,32}$/.test(v) ? v : null;
const adaptation = (v) => Number.isInteger(v) && v >= 0 && v <= 5 ? v : null;
function hasProfileAttributes(raw) {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
  return list.slice(0, 50).some((s) => typeof s?.WeaponType === "string");
}
function toForm(s) {
  const street = adaptation(s.StreetBattleAdaptation);
  const outdoor = adaptation(s.OutdoorBattleAdaptation);
  const indoor = adaptation(s.IndoorBattleAdaptation);
  const form = {
    id: s.Id,
    bullet: word(s.BulletType),
    armor: word(s.ArmorType),
    weapon: word(s.WeaponType),
    cover: typeof s.Cover === "boolean" ? s.Cover : null,
    range: Number.isInteger(s.Range) && s.Range > 0 && s.Range < 1e4 ? s.Range : null,
    position: word(s.Position),
    role: word(s.TacticRole),
    school: word(s.School),
    terrain: street !== null && outdoor !== null && indoor !== null ? { street, outdoor, indoor } : null
  };
  const known = [form.bullet, form.armor, form.weapon, form.cover, form.range, form.position, form.role, form.school, form.terrain];
  return known.some((v) => v !== null) ? form : null;
}
function splitVariant(name) {
  const paren = /^(.+?)\((.+)\)$/.exec(name);
  if (paren) return { baseName: paren[1].trim(), variant: paren[2].trim() };
  const star = name.indexOf("*");
  if (star > 0) return { baseName: name.slice(0, star).trim(), variant: name.slice(star + 1).trim() };
  return { baseName: name, variant: null };
}
function buildRoster(raw, previous = []) {
  if (!raw || typeof raw !== "object") return [];
  const list = (Array.isArray(raw) ? raw : Object.values(raw)).slice(0, MAX_STUDENTS$1);
  const byName = /* @__PURE__ */ new Map();
  for (const s of list) {
    if (!Number.isInteger(s?.Id) || s.Id <= 0 || s.Id > 9999999) continue;
    if (typeof s?.Name !== "string" || !s.Name.trim() || s.Name.length > 64) continue;
    const group = byName.get(s.Name) ?? [];
    group.push(s);
    byName.set(s.Name, group);
  }
  const prevById = /* @__PURE__ */ new Map();
  for (const p of previous) for (const id of p.ids) prevById.set(id, p);
  const students = [];
  for (const [name, group] of byName) {
    group.sort((a, b) => a.Id - b.Id);
    const ids = group.map((s) => s.Id);
    const first = group[0];
    const squad = first.SquadType === "Support" ? "special" : "striker";
    const { baseName, variant } = splitVariant(name);
    const prev = ids.map((id) => prevById.get(id)).find(Boolean);
    const forms = group.map(toForm);
    students.push({
      key: String(ids[0]),
      ids,
      name,
      baseName,
      variant,
      squad,
      released: {
        jp: group.some((s) => s.IsReleased?.[0] === true),
        global: group.some((s) => s.IsReleased?.[1] === true)
      },
      aliases: prev?.aliases ?? [],
      ...prev?.aliasesOwn !== void 0 ? { aliasesOwn: prev.aliasesOwn } : {},
      order: Math.min(...group.map((s) => s.DefaultOrder ?? s.Id)),
      icons: ids.map(iconPath),
      refs: prev?.refs ?? [],
      // 속성이 있는 데이터에서 받았을 때만 (없으면 예전 명부 값을 이어 쓴다)
      ...forms.every((f) => f !== null) ? { forms } : prev?.forms && prev.ids.join() === ids.join() ? { forms: prev.forms } : {}
    });
  }
  students.sort((a, b) => a.order - b.order);
  return students;
}
function contentKey(b) {
  const side2 = (s) => `${s.role}/${s.outcome}/${s.slots.map((x) => `${x.studentKey ?? "-"}@${x.damage ?? "?"}`).join(",")}`;
  return `${side2(b.left)}#${side2(b.right)}`;
}
const SCHALEDB_LOCALIZATION_URL = "https://schaledb.com/data/kr/localization.min.json";
const SKILL_ICON_NAME = /^[A-Za-z0-9_]{1,80}$/;
const isSkillIconName = (v) => typeof v === "string" && SKILL_ICON_NAME.test(v);
const skillIconUrls = (name) => [...MIRROR_BASES.map((b) => `${b}/icons/skill/${name}.webp`), `https://schaledb.com/images/skill/${name}.webp`];
const skillIconPath = (name) => `skill-icons/${name}.webp`;
const SKILL_DATA_SOURCES = [
  { url: "https://raw.githubusercontent.com/NXYUI/BA-Plana-Report/data/skills.json", kind: "mirror" },
  { url: "https://cdn.jsdelivr.net/gh/NXYUI/BA-Plana-Report@data/skills.json", kind: "mirror" },
  { url: SCHALEDB_STUDENTS_URL, terms: SCHALEDB_LOCALIZATION_URL, kind: "schaledb" }
];
const isObj$6 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v, max) => typeof v === "string" && v.length <= max ? v : null;
function last(v, ok) {
  if (!Array.isArray(v) || !v.length || v.length > 20) return null;
  const x = v[v.length - 1];
  return ok(x) ? x : null;
}
const isShortStr = (x) => typeof x === "string" && x.length <= 200;
const isCost = (x) => Number.isInteger(x) && x >= 0 && x <= 20;
const TAG_PREFIX = { b: "Buff_", d: "Debuff_", c: "CC_", s: "Special_" };
function renderSkillText(desc, params, terms) {
  const values = Array.isArray(params) ? params.map((p) => last(p, isShortStr) ?? "") : [];
  const filled = desc.replace(/<\?(\d{1,2})>/g, (_, n) => values[Number(n) - 1] ?? "");
  return filled.replace(/<([a-z]{1,3}):([A-Za-z0-9_]{1,64})>/g, (_, tag, name) => {
    if (tag === "kb") return "일정 거리";
    const prefix = TAG_PREFIX[tag[0]];
    return prefix && terms[`${prefix}${name}`] || name;
  }).replace(/<[^>]{0,80}>/g, "").replace(/[ \t]*\/[ \t]*\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}
function skill(raw, terms) {
  if (!isObj$6(raw)) return null;
  const name = str(raw.Name, 80);
  const desc = str(raw.Desc, 3e3);
  if (!name || desc === null) return null;
  return {
    name,
    icon: isSkillIconName(raw.Icon) ? raw.Icon : null,
    cost: last(raw.Cost, isCost),
    desc: renderSkillText(desc, raw.Parameters, terms).slice(0, 1500)
  };
}
function toStudentSkills(raw, terms) {
  if (!isObj$6(raw)) return null;
  const ex = skill(raw.Ex, terms);
  const normal = skill(raw.Public, terms);
  const passive = skill(raw.Passive, terms);
  const sub = skill(raw.ExtraPassive, terms);
  if (!ex && !normal && !passive && !sub) return null;
  const up = (s) => s ? { name: s.name, desc: s.desc } : null;
  return {
    ex: ex && { ...ex, upgraded: null },
    normal: normal && { ...normal, cost: null, upgraded: up(skill(raw.GearPublic, terms)) },
    passive: passive && { ...passive, cost: null, upgraded: up(skill(raw.WeaponPassive, terms)) },
    sub: sub && { ...sub, cost: null, upgraded: null }
  };
}
function toTerms(raw) {
  const out = {};
  if (!isObj$6(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(0, 2e3)) {
    if (/^[A-Za-z0-9_]{1,80}$/.test(k) && typeof v === "string" && v.length <= 60) out[k] = v;
  }
  return out;
}
const hasSkillIcons = (students) => Object.values(students).some((s) => s.ex?.icon || s.normal?.icon || s.passive?.icon || s.sub?.icon);
function buildSkills(rawStudents, terms, minStudents = 100) {
  const list = Array.isArray(rawStudents) ? rawStudents : isObj$6(rawStudents) ? Object.values(rawStudents) : [];
  const out = {};
  for (const s of list.slice(0, 3e3)) {
    if (!isObj$6(s) || !Number.isInteger(s.Id) || s.Id <= 0 || s.Id > 9999999) continue;
    const skills = toStudentSkills(s.Skills, terms);
    if (skills) out[String(s.Id)] = skills;
  }
  if (Object.keys(out).length < minStudents) throw new Error(`스킬 데이터가 ${Object.keys(out).length}명 분뿐이에요.`);
  return out;
}
const isSkill = (v) => v === null || isObj$6(v) && typeof v.name === "string" && v.name.length <= 80 && (v.icon === null || isSkillIconName(v.icon)) && typeof v.desc === "string" && v.desc.length <= 1500 && (v.cost === null || isCost(v.cost)) && (v.upgraded === null || isObj$6(v.upgraded) && typeof v.upgraded.name === "string" && typeof v.upgraded.desc === "string");
function isSkillsCache(v) {
  if (!isObj$6(v) || v.schema !== 2 || typeof v.fetchedAt !== "string" || v.source !== "mirror" && v.source !== "schaledb" || !isObj$6(v.students)) return false;
  return Object.entries(v.students).every(
    ([id, s]) => /^\d{1,7}$/.test(id) && isObj$6(s) && isSkill(s.ex) && isSkill(s.normal) && isSkill(s.passive) && isSkill(s.sub)
  );
}
const THEME_PRESETS = [
  { id: "blue", label: "파랑", swatch: ["#1e40af", "#93c5fd"] },
  { id: "sky", label: "하늘", swatch: ["#0369a1", "#7dd3fc"] },
  { id: "violet", label: "보라", swatch: ["#6d28d9", "#c4b5fd"] },
  { id: "pink", label: "분홍", swatch: ["#be185d", "#f9a8d4"] },
  { id: "teal", label: "청록", swatch: ["#0f766e", "#5eead4"] },
  { id: "graphite", label: "먹색", swatch: ["#334155", "#cbd5e1"] }
];
const DEFAULT_THEME = { mode: "system", preset: "blue" };
function normalizeTheme(v) {
  const t = v ?? {};
  const mode = t.mode === "light" || t.mode === "dark" || t.mode === "system" ? t.mode : DEFAULT_THEME.mode;
  const preset = THEME_PRESETS.some((p) => p.id === t.preset) ? t.preset : DEFAULT_THEME.preset;
  return { mode, preset };
}
const OPPONENTS_SCHEMA = 3;
const EXCLUDED = "excluded";
const isAnonymousName = (name) => ["익명", "anonymous"].includes(name.replace(/\s+/g, "").toLowerCase());
const ANONYMOUS_NAME_MESSAGE = '익명은 여러 사람이 섞일 수 있어 상대 이름으로 쓰지 않아요. 누구인지 알면 그 상대를, 모르면 "분석 제외"를 골라 주세요.';
const ANONYMOUS_LINK_MESSAGE = '이름이 "익명"인 상대에는 더 연결하지 않아요. 누구인지 알면 그 상대의 이름을 바꾸고, 모르면 "분석 제외"를 골라 주세요.';
function targetOf(file, battleId) {
  return file.links[battleId] ?? (file.excluded.includes(battleId) ? EXCLUDED : null);
}
const OPPONENT_LIMITS = { opponents: 2e3, links: 2e4, name: 30, note: 200 };
const emptyOpponents = () => ({ schema: OPPONENTS_SCHEMA, opponents: [], links: {}, excluded: [] });
const UUID$4 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isObj$5 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function normalizeOpponents(v) {
  const fail2 = (what) => {
    throw new Error(`상대 기록 형식이 틀렸어요: ${what}`);
  };
  if (isObj$5(v) && typeof v.schema === "number" && v.schema > OPPONENTS_SCHEMA) fail2("더 새 버전의 앱에서 만든 파일");
  if (!isObj$5(v) || v.schema !== 1 && v.schema !== 2 && v.schema !== OPPONENTS_SCHEMA || !Array.isArray(v.opponents) || !isObj$5(v.links)) fail2("파일");
  const raw = v;
  if (raw.opponents.length > OPPONENT_LIMITS.opponents) fail2("상대 수");
  const ids = /* @__PURE__ */ new Set();
  const opponents = raw.opponents.map((o, i) => {
    if (!isObj$5(o) || typeof o.id !== "string" || !UUID$4.test(o.id) || ids.has(o.id)) fail2(`opponents[${i}].id`);
    const x = o;
    if (typeof x.seasonId !== "string" || !UUID$4.test(x.seasonId)) fail2(`opponents[${i}].seasonId`);
    if (typeof x.name !== "string" || !x.name.trim() || x.name.length > OPPONENT_LIMITS.name) fail2(`opponents[${i}].name`);
    if (typeof x.note !== "string" || x.note.length > OPPONENT_LIMITS.note) fail2(`opponents[${i}].note`);
    if (typeof x.createdAt !== "string" || x.createdAt.length > 40) fail2(`opponents[${i}].createdAt`);
    ids.add(x.id);
    return { id: x.id, seasonId: x.seasonId, name: x.name.trim(), note: x.note, createdAt: x.createdAt };
  });
  const entries = Object.entries(raw.links);
  if (entries.length > OPPONENT_LIMITS.links) fail2("연결 수");
  const links = {};
  for (const [battleId, opponentId] of entries) {
    if (!UUID$4.test(battleId) || typeof opponentId !== "string" || !ids.has(opponentId)) fail2(`links.${battleId}`);
    links[battleId] = opponentId;
  }
  const rawExcluded = v.excluded ?? [];
  if (!Array.isArray(rawExcluded) || rawExcluded.length > OPPONENT_LIMITS.links) fail2("excluded");
  const excluded = /* @__PURE__ */ new Set();
  for (const id of rawExcluded) {
    if (typeof id !== "string" || !UUID$4.test(id) || excluded.has(id) || links[id]) fail2(`excluded.${String(id)}`);
    excluded.add(id);
  }
  return { schema: OPPONENTS_SCHEMA, opponents, links, excluded: [...excluded] };
}
const isUtcIso = (v) => typeof v === "string" && v.length === 24 && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;
const UUID$3 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STUDENT_KEY$3 = /^\d{1,7}$/;
const HEX$1 = /^[0-9a-f]*$/;
const MAX_PNG_BYTES = 512 * 1024;
const MAX_JPEG_BYTES = 5 * 1024 * 1024;
function fail$1(what) {
  throw new Error(`잘못된 입력이에요: ${what}`);
}
const isUuid = (v) => typeof v === "string" && UUID$3.test(v);
function assertSide(s, name) {
  const x = s;
  if (!x || x.role !== "attack" && x.role !== "defense") fail$1(`${name}.role`);
  if (x.outcome !== "win" && x.outcome !== "lose") fail$1(`${name}.outcome`);
  if (!Array.isArray(x.slots) || x.slots.length !== 6) fail$1(`${name}.slots`);
  x.slots.forEach((slot, i) => {
    if (!slot || slot.studentKey !== null && !(typeof slot.studentKey === "string" && STUDENT_KEY$3.test(slot.studentKey))) fail$1(`${name}.slots[${i}].studentKey`);
    if (slot.damage !== null && !(Number.isInteger(slot.damage) && slot.damage >= 0 && slot.damage < 1e10)) fail$1(`${name}.slots[${i}].damage`);
  });
}
function assertSides(b) {
  assertSide(b.left, "left");
  assertSide(b.right, "right");
  const l = b.left;
  const r = b.right;
  if (l.role === r.role || l.outcome === r.outcome) fail$1("양쪽 역할·승패가 서로 반대여야 해요");
}
const okTime = (v) => v === void 0 || v === null || isUtcIso(v);
const okTimeSource = (b) => b.playedAtSource === void 0 || b.playedAtSource === null || !!b.playedAt && (b.playedAtSource === "file" || b.playedAtSource === "manual");
function assertNewBattle(b) {
  const x = b;
  if (!x || typeof x.seasonId !== "string" || x.seasonId.length > 64) fail$1("seasonId");
  if (!okTime(x.playedAt) || !okTimeSource(x)) fail$1("playedAt");
  if (typeof x.fileHash !== "string" || x.fileHash.length !== 64 || !HEX$1.test(x.fileHash)) fail$1("fileHash");
  if (typeof x.panelHash !== "string" || x.panelHash.length > 128 || !HEX$1.test(x.panelHash)) fail$1("panelHash");
  assertSides(x);
}
function assertRecordEdit(b) {
  const x = b;
  if (!x || !isUuid(x.id)) fail$1("id");
  if (typeof x.seasonId !== "string" || x.seasonId.length > 64) fail$1("seasonId");
  if (!okTime(x.playedAt) || !okTimeSource(x)) fail$1("playedAt");
  assertSides(x);
}
function assertRefSource(s) {
  const x = s;
  if (!x || !isUuid(x.battleId)) fail$1("battleId");
  if (x.side !== "left" && x.side !== "right") fail$1("side");
  if (!Number.isInteger(x.slot) || x.slot < 0 || x.slot > 5) fail$1("slot");
}
function assertStudentKey(k) {
  if (typeof k !== "string" || !STUDENT_KEY$3.test(k)) fail$1("학생 키");
}
function assertBytes(v, max, name) {
  if (!(v instanceof Uint8Array) || v.length === 0 || v.length > max) fail$1(name);
}
function assertText(v, max, name) {
  if (typeof v !== "string" || v.length > max) fail$1(name);
}
const okKeys = (v, max) => v === void 0 || v === null || Array.isArray(v) && v.length <= max && v.every((k) => typeof k === "string" && STUDENT_KEY$3.test(k)) && new Set(v).size === v.length;
const okOwned = (v) => okKeys(v, OWNED_MAX);
const okFavorites = (v) => okKeys(v, FAVORITES_MAX);
const okKeyTotal = (owned, favorites) => (Array.isArray(owned) ? owned.length : 0) + (Array.isArray(favorites) ? favorites.length : 0) <= OWNED_MAX;
function assertKeyToggle(field, on, off) {
  if (field !== "owned" && field !== "favorites") fail$1("field");
  for (const list of [on, off]) if (!Array.isArray(list) || list.length > OWNED_MAX || !list.every((k) => typeof k === "string" && STUDENT_KEY$3.test(k))) fail$1("학생 키");
}
function assertSettings(s) {
  const x = s;
  if (!x || x.server !== "global" && x.server !== "jp") fail$1("server");
  if (!Number.isInteger(x.minGames) || x.minGames < 1 || x.minGames > 999) fail$1("minGames");
  if (!okOwned(x.owned)) fail$1("owned");
  if (!okFavorites(x.favorites)) fail$1("favorites");
  if (!okKeyTotal(x.owned, x.favorites)) fail$1("owned+favorites");
}
const BATTLE_IMAGE = /^battles\/[0-9a-f-]{36}\.jpg$/;
const ICON_PATH = /^icons\/\d{1,7}\.webp$/;
const MAX_SEASONS = 1e3;
const MAX_BATTLES = 2e5;
const isPlainObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const shortText = (v, max) => typeof v === "string" && v.length <= max;
function assertDataFile(d, officialIds = /* @__PURE__ */ new Set()) {
  if (!isPlainObject(d) || !Array.isArray(d.seasons) || !Array.isArray(d.battles)) fail$1("data.json 형식");
  if (d.seasons.length > MAX_SEASONS || d.battles.length > MAX_BATTLES) fail$1("data.json 항목 수");
  const seasonIds = /* @__PURE__ */ new Set();
  d.seasons.forEach((s, i) => {
    if (!isPlainObject(s) || !shortText(s.id, 64) || !s.id || !shortText(s.name, 40) || !shortText(s.createdAt, 40)) fail$1(`seasons[${i}]`);
    if (seasonIds.has(s.id)) fail$1(`seasons[${i}] 중복 ID`);
    seasonIds.add(s.id);
  });
  const battleIds = /* @__PURE__ */ new Set();
  d.battles.forEach((b, i) => {
    const at = `battles[${i}]`;
    if (!isPlainObject(b) || !isUuid(b.id)) fail$1(`${at}.id`);
    if (battleIds.has(b.id)) fail$1(`${at} 중복 ID`);
    battleIds.add(b.id);
    if (typeof b.seasonId !== "string" || !(seasonIds.has(b.seasonId) || officialIds.has(b.seasonId) || isUuid(b.seasonId))) fail$1(`${at}.seasonId`);
    if (!shortText(b.createdAt, 40)) fail$1(`${at}.createdAt`);
    if (!okTime(b.playedAt) || !okTimeSource(b)) fail$1(`${at}.playedAt`);
    if (typeof b.fileHash !== "string" || b.fileHash.length !== 64 || !HEX$1.test(b.fileHash)) fail$1(`${at}.fileHash`);
    if (typeof b.panelHash !== "string" || b.panelHash.length > 128 || !HEX$1.test(b.panelHash)) fail$1(`${at}.panelHash`);
    if (!shortText(b.contentKey, 4e3)) fail$1(`${at}.contentKey`);
    if (b.image !== null && !(typeof b.image === "string" && BATTLE_IMAGE.test(b.image))) fail$1(`${at}.image`);
    assertSides(b);
  });
}
function assertRosterFile(r) {
  if (!isPlainObject(r) || !Array.isArray(r.students) || r.students.length > 3e3) fail$1("roster.json 형식");
  if (r.syncedAt !== null && r.syncedAt !== void 0 && !shortText(r.syncedAt, 40)) fail$1("roster.syncedAt");
  const keys = /* @__PURE__ */ new Set();
  r.students.forEach((s, i) => {
    const at = `students[${i}]`;
    if (!isPlainObject(s) || typeof s.key !== "string" || !STUDENT_KEY$3.test(s.key)) fail$1(`${at}.key`);
    if (keys.has(s.key)) fail$1(`${at} 중복 키`);
    keys.add(s.key);
    if (!Array.isArray(s.ids) || !s.ids.length || s.ids.length > 20 || !s.ids.every((id) => Number.isInteger(id) && id > 0 && id < 1e7)) fail$1(`${at}.ids`);
    if (!shortText(s.name, 64) || !s.name || !shortText(s.baseName, 64) || !(s.variant === null || shortText(s.variant, 64))) fail$1(`${at}.name`);
    if (s.squad !== "striker" && s.squad !== "special") fail$1(`${at}.squad`);
    const rel = s.released;
    if (!isPlainObject(rel) || typeof rel.jp !== "boolean" || typeof rel.global !== "boolean") fail$1(`${at}.released`);
    if (!Array.isArray(s.aliases) || s.aliases.length > 20 || !s.aliases.every((a) => shortText(a, 30))) fail$1(`${at}.aliases`);
    if (typeof s.order !== "number" || !Number.isFinite(s.order)) fail$1(`${at}.order`);
    if (!Array.isArray(s.icons) || s.icons.length > 20 || !s.icons.every((p) => typeof p === "string" && ICON_PATH.test(p))) fail$1(`${at}.icons`);
    const refPrefix = `refs/${s.key}/`;
    if (!Array.isArray(s.refs) || s.refs.length > 50 || !s.refs.every((p) => typeof p === "string" && p.startsWith(refPrefix) && isDataPath(p))) {
      fail$1(`${at}.refs`);
    }
    if (s.forms !== void 0) assertForms(s.forms, s.ids, at);
    if (s.aliasesOwn !== void 0 && typeof s.aliasesOwn !== "boolean") fail$1(`${at}.aliasesOwn`);
  });
}
const WORD = /^[A-Za-z]{1,32}$/;
const wordOrNull = (v) => v === null || typeof v === "string" && WORD.test(v);
const level = (v) => Number.isInteger(v) && v >= 0 && v <= 5;
function assertForms(forms, ids, at) {
  if (!Array.isArray(forms) || forms.length !== ids.length) fail$1(`${at}.forms`);
  forms.forEach((f, i) => {
    const w = `${at}.forms[${i}]`;
    if (!isPlainObject(f) || f.id !== ids[i]) fail$1(w);
    for (const k of ["bullet", "armor", "weapon", "position", "role", "school"]) if (!wordOrNull(f[k])) fail$1(`${w}.${k}`);
    if (!(f.cover === null || typeof f.cover === "boolean")) fail$1(`${w}.cover`);
    if (!(f.range === null || Number.isInteger(f.range) && f.range > 0 && f.range < 1e4)) fail$1(`${w}.range`);
    const t = f.terrain;
    if (!(t === null || isPlainObject(t) && level(t.street) && level(t.outdoor) && level(t.indoor))) fail$1(`${w}.terrain`);
  });
}
function assertSettingsFile(s) {
  if (!isPlainObject(s)) fail$1("settings.json 형식");
  if (s.server !== void 0 && s.server !== "global" && s.server !== "jp") fail$1("settings.server");
  if (s.minGames !== void 0 && !(Number.isInteger(s.minGames) && s.minGames >= 1 && s.minGames <= 999)) fail$1("settings.minGames");
  if (s.theme !== void 0 && !isPlainObject(s.theme)) fail$1("settings.theme");
  if (!okOwned(s.owned)) fail$1("settings.owned");
  if (!okFavorites(s.favorites)) fail$1("settings.favorites");
  if (!okKeyTotal(s.owned, s.favorites)) fail$1("settings.owned+favorites");
}
const SQUADS_SCHEMA = 1;
const SQUAD_LIMITS = { create: 50, file: 500, name: 30 };
const emptySquads = () => ({ schema: SQUADS_SCHEMA, squads: [] });
const UUID$2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STUDENT_KEY$2 = /^\d{1,7}$/;
const isObj$4 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function normalizeSquad(v, where = "부대") {
  const fail2 = (what) => {
    throw new Error(`${where} 형식이 틀렸어요: ${what}`);
  };
  if (!isObj$4(v)) fail2("값");
  const x = v;
  if (typeof x.id !== "string" || !UUID$2.test(x.id)) fail2("id");
  if (typeof x.name !== "string" || !x.name.trim() || x.name.trim().length > SQUAD_LIMITS.name) fail2("이름");
  if (x.role !== "attack" && x.role !== "defense") fail2("역할");
  if (!Array.isArray(x.slots) || x.slots.length !== SLOT_COUNT) fail2("편성");
  const slots = x.slots.map((k) => {
    if (k === null) return null;
    if (typeof k !== "string" || !STUDENT_KEY$2.test(k)) fail2("편성의 학생");
    return k;
  });
  const filled = slots.filter((k) => k !== null);
  if (!filled.length) fail2("빈 부대");
  if (new Set(filled).size !== filled.length) fail2("같은 학생이 둘");
  if (typeof x.updatedAt !== "string" || x.updatedAt.length > 40 || Number.isNaN(Date.parse(x.updatedAt))) fail2("고친 시각");
  return { id: x.id, name: x.name.trim(), role: x.role, slots, updatedAt: x.updatedAt };
}
function normalizeSquads(v) {
  if (isObj$4(v) && typeof v.schema === "number" && v.schema > SQUADS_SCHEMA) throw new Error("내 부대 형식이 틀렸어요: 더 새 버전의 앱에서 만든 파일");
  if (!isObj$4(v) || v.schema !== SQUADS_SCHEMA || !Array.isArray(v.squads)) throw new Error("내 부대 형식이 틀렸어요: 파일");
  if (v.squads.length > SQUAD_LIMITS.file) throw new Error("내 부대 형식이 틀렸어요: 부대 수");
  const ids = /* @__PURE__ */ new Set();
  const squads = v.squads.map((s, i) => {
    const n = normalizeSquad(s, `squads[${i}]`);
    if (ids.has(n.id)) throw new Error(`내 부대 형식이 틀렸어요: squads[${i}].id 겹침`);
    ids.add(n.id);
    return n;
  });
  return { schema: SQUADS_SCHEMA, squads };
}
const BOND_POINTS = { duty: 2, talk: 1, gift: 3, birthday: 10 };
const BOND_LIMITS = { keysPerList: 1e3, giftCount: 999, days: 2e4, gifts: 2e4 };
const DATE$2 = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^\d{1,7}$/;
const UUID$1 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const emptyBondLog = () => ({ schema: 1, days: [], gifts: [] });
function bad(what) {
  throw new Error(`인연 기록이 잘못됐어요: ${what}`);
}
const isObj$3 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const keyList = (v, what) => {
  if (v === void 0) return [];
  if (!Array.isArray(v) || !v.every((k) => typeof k === "string" && KEY.test(k))) bad(what);
  return [...new Set(v)].sort();
};
function normalizeBondDay(v, date) {
  if (!isObj$3(v)) bad("day");
  const d = date ?? v.date;
  if (typeof d !== "string" || !DATE$2.test(d)) bad("day.date");
  const day = { date: d, duty: keyList(v.duty, "day.duty"), talk: keyList(v.talk, "day.talk"), birthday: keyList(v.birthday, "day.birthday") };
  if (Math.max(day.duty.length, day.talk.length, day.birthday.length) > BOND_LIMITS.keysPerList) bad("day.size");
  return day;
}
function normalizeBondGift(v, id) {
  if (!isObj$3(v)) bad("gift");
  const gid = id ?? v.id;
  if (typeof gid !== "string" || !UUID$1.test(gid)) bad("gift.id");
  if (typeof v.date !== "string" || !DATE$2.test(v.date)) bad("gift.date");
  if (typeof v.key !== "string" || !KEY.test(v.key)) bad("gift.key");
  if (!Number.isInteger(v.count) || v.count < 1 || v.count > BOND_LIMITS.giftCount) bad("gift.count");
  return { id: gid, date: v.date, key: v.key, count: v.count };
}
function mergeBondDay(a, b) {
  const u = (x, y) => [.../* @__PURE__ */ new Set([...x, ...y])].sort();
  return { date: a.date, duty: u(a.duty, b.duty), talk: u(a.talk, b.talk), birthday: u(a.birthday, b.birthday) };
}
function normalizeBondLog(v) {
  if (!isObj$3(v) || !Array.isArray(v.days) || !Array.isArray(v.gifts)) bad("파일 형식");
  if (v.days.length > BOND_LIMITS.days || v.gifts.length > BOND_LIMITS.gifts) bad("항목 수");
  const days = /* @__PURE__ */ new Map();
  for (const raw of v.days) {
    const d = normalizeBondDay(raw);
    const cur = days.get(d.date);
    days.set(d.date, cur ? mergeBondDay(cur, d) : d);
  }
  const gifts = /* @__PURE__ */ new Map();
  for (const raw of v.gifts) {
    const g = normalizeBondGift(raw);
    gifts.set(g.id, g);
  }
  return {
    schema: 1,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    gifts: [...gifts.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  };
}
function bondExtras(log) {
  const out = /* @__PURE__ */ new Map();
  const add = (k, n) => out.set(k, (out.get(k) ?? 0) + n);
  for (const d of log.days) {
    for (const k of d.duty) add(k, BOND_POINTS.duty);
    for (const k of d.talk) add(k, BOND_POINTS.talk);
    for (const k of d.birthday) add(k, BOND_POINTS.birthday);
  }
  for (const g of log.gifts) add(g.key, BOND_POINTS.gift * g.count);
  return out;
}
const winsOf = (battles) => {
  let n = 0;
  for (const b of battles) if (b.left.outcome === "win") n++;
  return n;
};
function giftState(log, wins, today) {
  const perDay = /* @__PURE__ */ new Map();
  for (const g of log.gifts) perDay.set(g.date, (perDay.get(g.date) ?? 0) + g.count);
  let spent = 0;
  for (const n of perDay.values()) spent += Math.max(0, n - 1);
  const stock = wins - spent;
  const freeToday = !perDay.get(today);
  return { earned: wins, spent, stock, freeToday, available: Math.max(0, stock) + (freeToday ? 1 : 0) };
}
function applyGrant(log, g) {
  if (g.type === "gift") {
    if (log.gifts.some((x) => x.id === g.id)) return null;
    const gift = normalizeBondGift({ id: g.id, date: g.date, key: g.key, count: g.count });
    return { ...log, gifts: [...log.gifts, gift].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)) };
  }
  const cur = log.days.find((d) => d.date === g.date) ?? normalizeBondDay({}, g.date);
  if (cur[g.type].includes(g.key)) return null;
  const next = normalizeBondDay({ ...cur, [g.type]: [...cur[g.type], g.key] });
  return { ...log, days: [...log.days.filter((d) => d.date !== g.date), next].sort((a, b) => a.date.localeCompare(b.date)) };
}
const SYNC_KINDS = ["season", "battle", "alias", "settings", "squad", "bondDay", "gift"];
const SETTINGS_ID = "main";
new TextEncoder();
const recordKey = (kind, id) => `${kind}:${id}`;
function stableStringify(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v;
  return `{${Object.keys(o).filter((k) => o[k] !== void 0).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
}
function hashDto(v) {
  const s = stableStringify(v);
  let h1 = 2166136261;
  let h2 = 3421674724;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 16777619 + i) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
function fail(what) {
  throw new Error(`잘못된 동기화 데이터: ${what}`);
}
const isObj$2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v, max, what, min = 0) => {
  if (typeof v !== "string" || v.length > max || v.trim().length < min) fail(what);
  return v;
};
const HEX = /^[0-9a-f]*$/;
const STUDENT_KEY$1 = /^\d{1,7}$/;
function side(s) {
  return { role: s.role, outcome: s.outcome, slots: s.slots.map((x) => ({ studentKey: x.studentKey, damage: x.damage })) };
}
function normalizeSeason(v) {
  if (!isObj$2(v)) fail("season");
  return { name: text(v.name, 40, "season.name", 1).trim(), createdAt: text(v.createdAt, 40, "season.createdAt") };
}
function normalizeBattle(v) {
  if (!isObj$2(v)) fail("battle");
  if (!isUuid(v.seasonId)) fail("battle.seasonId");
  const fileHash = text(v.fileHash, 64, "battle.fileHash");
  if (fileHash.length !== 64 || !HEX.test(fileHash)) fail("battle.fileHash");
  const panelHash = text(v.panelHash, 128, "battle.panelHash");
  if (!HEX.test(panelHash)) fail("battle.panelHash");
  try {
    assertSides(v);
  } catch {
    fail("battle.sides");
  }
  const playedAt = v.playedAt === void 0 || v.playedAt === null ? null : isUtcIso(v.playedAt) ? v.playedAt : fail("battle.playedAt");
  const source = v.playedAtSource === "file" || v.playedAtSource === "manual" ? v.playedAtSource : null;
  if (v.playedAtSource !== void 0 && v.playedAtSource !== null && (!source || !playedAt)) fail("battle.playedAtSource");
  return {
    seasonId: v.seasonId,
    createdAt: text(v.createdAt, 40, "battle.createdAt"),
    ...playedAt !== null ? { playedAt, ...source ? { playedAtSource: source } : {} } : {},
    fileHash,
    panelHash,
    left: side(v.left),
    right: side(v.right)
  };
}
function normalizeAlias(v) {
  if (!isObj$2(v) || !Array.isArray(v.aliases) || v.aliases.length > 20) fail("alias");
  const aliases = [...new Set(v.aliases.map((a) => text(a, 30, "alias.aliases", 1).trim()))];
  return { aliases };
}
const MODES$1 = ["system", "light", "dark"];
function normalizeSettings(v) {
  if (!isObj$2(v)) fail("settings");
  if (v.server !== "global" && v.server !== "jp") fail("settings.server");
  if (!Number.isInteger(v.minGames) || v.minGames < 1 || v.minGames > 999) fail("settings.minGames");
  const t = v.theme;
  if (!isObj$2(t) || !MODES$1.includes(t.mode) || !THEME_PRESETS.some((p) => p.id === t.preset)) fail("settings.theme");
  if (!okOwned(v.owned)) fail("settings.owned");
  if (!okFavorites(v.favorites)) fail("settings.favorites");
  if (!okKeyTotal(v.owned, v.favorites)) fail("settings.owned+favorites");
  return {
    server: v.server,
    minGames: v.minGames,
    theme: { mode: t.mode, preset: t.preset },
    // 정했을 때만 (정하지 않은 사람의 설정 해시가 바뀌지 않게)
    ...Array.isArray(v.owned) ? { owned: [...v.owned].sort() } : {},
    ...Array.isArray(v.favorites) ? { favorites: [...v.favorites].sort() } : {}
  };
}
function normalizeSquadDto(v) {
  if (!isObj$2(v)) fail("squad");
  try {
    const { id: _id, ...dto } = normalizeSquad({ ...v, id: "00000000-0000-4000-8000-000000000000" });
    return dto;
  } catch {
    return fail("squad");
  }
}
const bondDayDto = ({ date: _date, ...dto }) => dto;
const giftDto = ({ id: _id, ...dto }) => dto;
function normalizeRecord(kind, id, data) {
  switch (kind) {
    case "season":
      if (!isUuid(id)) fail("season.id");
      return normalizeSeason(data);
    case "battle":
      if (!isUuid(id)) fail("battle.id");
      return normalizeBattle(data);
    case "alias":
      if (typeof id !== "string" || !STUDENT_KEY$1.test(id)) fail("alias.id");
      return normalizeAlias(data);
    case "settings":
      if (id !== SETTINGS_ID) fail("settings.id");
      return normalizeSettings(data);
    case "squad":
      if (!isUuid(id)) fail("squad.id");
      return normalizeSquadDto(data);
    case "bondDay":
      return bondDayDto(normalizeBondDay(data, id));
    case "gift":
      return giftDto(normalizeBondGift(data, id));
    default:
      return fail("kind");
  }
}
const DATE$1 = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (s) => DATE$1.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && (/* @__PURE__ */ new Date(`${s}T00:00:00Z`)).toISOString().startsWith(s);
function optionalDate(v, what) {
  if (v === null || v === void 0 || v === "") return null;
  if (typeof v !== "string" || !isRealDate(v)) fail(what);
  return v;
}
function normalizeSeasonInput(v) {
  if (!isObj$2(v)) fail("season");
  if (v.region !== "global" && v.region !== "jp") fail("season.region");
  const name = text(v.name, 40, "season.name", 1).trim();
  const startsOn = optionalDate(v.startsOn, "season.startsOn");
  const endsOn = optionalDate(v.endsOn, "season.endsOn");
  if (startsOn && endsOn && startsOn > endsOn) fail("시작일이 종료일보다 늦어요");
  return { region: v.region, name, startsOn, endsOn };
}
function normalizeOfficialList(v) {
  if (!isObj$2(v) || !Number.isSafeInteger(v.version) || !Array.isArray(v.seasons) || v.seasons.length > 1e3) fail("seasons");
  const seasons = v.seasons.map((s) => {
    if (!isObj$2(s) || !isUuid(s.id)) fail("seasons.id");
    return { id: s.id, archived: s.archived === true, ...normalizeSeasonInput(s) };
  });
  return { version: v.version, seasons };
}
const TEAM_KEY = /^(?:\d{1,7}|-)(?:>(?:\d{1,7}|-)){3}\|(?:\d{1,7}|-)\+(?:\d{1,7}|-)$/;
const count = (v, what) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) fail(what);
  return v;
};
function normalizeSharedStats(v) {
  if (!isObj$2(v) || !isUuid(v.seasonId) || !["none", "pending", "ready"].includes(v.status)) fail("stats");
  const r = v.rules;
  const s = v.stats;
  if (!isObj$2(r) || !isObj$2(s) || !Array.isArray(s.compositions) || s.compositions.length > 2e3) fail("stats.body");
  const students = Array.isArray(s.students) ? s.students : [];
  if (students.length > 3e3) fail("stats.students");
  const teams = isObj$2(s.teams) ? s.teams : {};
  const ownerTeams = isObj$2(s.ownerTeams) ? s.ownerTeams : {};
  const teamCount = (v2) => v2 === null || v2 === void 0 ? null : count(v2, "stats.teams");
  return {
    seasonId: v.seasonId,
    status: v.status,
    stale: v.stale === true,
    recomputing: v.reason === "recomputing",
    frozen: v.frozen === true,
    builtAt: typeof v.builtAt === "string" && !Number.isNaN(Date.parse(v.builtAt)) ? v.builtAt : null,
    rules: {
      perTeamCap: count(r.perTeamCap, "rules"),
      perPersonCap: count(r.perPersonCap, "rules"),
      minPeople: count(r.minPeople, "rules"),
      maxCompositions: count(r.maxCompositions, "rules")
    },
    stats: {
      battles: s.battles === null ? null : count(s.battles, "stats.battles"),
      people: s.people === null ? null : count(s.people, "stats.people"),
      ownerOnly: s.ownerOnly === true || s.ownerOnly === 1,
      compositions: s.compositions.map((c) => {
        if (!isObj$2(c) || c.role !== "attack" && c.role !== "defense" || typeof c.team !== "string" || !TEAM_KEY.test(c.team)) fail("stats.composition");
        const games = count(c.games, "games");
        const wins = Math.min(count(c.wins, "wins"), games);
        const rate = typeof c.rate === "number" && c.rate >= 0 && c.rate <= 1 ? c.rate : games ? wins / games : 0;
        return { role: c.role, team: c.team, games, wins, rate, people: count(c.people, "people"), ownerOnly: c.ownerOnly === true || c.ownerOnly === 1 };
      }),
      teams: { attack: teamCount(teams.attack), defense: teamCount(teams.defense) },
      ownerTeams: { attack: teamCount(ownerTeams.attack), defense: teamCount(ownerTeams.defense) },
      students: students.map((x) => {
        if (!isObj$2(x) || x.role !== "attack" && x.role !== "defense" || typeof x.key !== "string" || !STUDENT_KEY$1.test(x.key)) fail("stats.student");
        if (!Array.isArray(x.slots) || x.slots.length !== 6) fail("stats.student.slots");
        const games = count(x.games, "games");
        const wins = Math.min(count(x.wins, "wins"), games);
        const rate = typeof x.rate === "number" && x.rate >= 0 && x.rate <= 1 ? x.rate : games ? wins / games : 0;
        return {
          role: x.role,
          key: x.key,
          games,
          wins,
          rate,
          people: count(x.people, "people"),
          slots: x.slots.map((v2) => count(v2, "slots")),
          ownerOnly: x.ownerOnly === true || x.ownerOnly === 1
        };
      })
    }
  };
}
function normalizeAliasPresets(v) {
  if (!isObj$2(v) || !Number.isSafeInteger(v.version) || !isObj$2(v.presets)) fail("aliasPresets");
  const entries = Object.entries(v.presets);
  if (entries.length > 5e3) fail("aliasPresets.size");
  const presets = {};
  for (const [key, aliases] of entries) {
    if (!STUDENT_KEY$1.test(key)) fail("aliasPresets.key");
    const list = normalizeAlias({ aliases }).aliases;
    if (list.length) presets[key] = list;
  }
  return { version: v.version, presets };
}
const isSyncKind = (v) => SYNC_KINDS.includes(v);
function normalizeSyncPatch(v) {
  if (!Array.isArray(v) || v.length > 2e5) fail("patch");
  return v.map((it) => {
    if (!isObj$2(it)) fail("patch item");
    const { kind, id, op, data, expect } = it;
    if (!isSyncKind(kind)) fail("patch.kind");
    if (typeof id !== "string" || !id || id.length > 64) fail("patch.id");
    if (expect !== null && !(typeof expect === "string" && expect.length <= 128)) fail("patch.expect");
    if (op === "delete") return { kind, id, op, expect };
    if (op !== "upsert") fail("patch.op");
    return { kind, id, op, data: normalizeRecord(kind, id, data), expect };
  });
}
const seasonDto = (s) => normalizeSeason({ name: s.name, createdAt: s.createdAt });
const squadDto = (s) => normalizeSquadDto({ name: s.name, role: s.role, slots: s.slots, updatedAt: s.updatedAt });
const battleDto = (b) => normalizeBattle({ seasonId: b.seasonId, createdAt: b.createdAt, playedAt: b.playedAt, playedAtSource: b.playedAtSource, fileHash: b.fileHash, panelHash: b.panelHash, left: b.left, right: b.right });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isObj$1 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const itemKey = (it) => it.t === "o" ? `o:${it.id}` : `l:${it.b}`;
const hashItem = (it) => hashDto(it);
const isLinkKey = (k) => k.startsWith("l:");
function normalizeItem(v) {
  if (!isObj$1(v)) throw new Error("잘못된 금고 항목");
  if (v.t === "o") {
    if (!UUID.test(String(v.id)) || !UUID.test(String(v.seasonId))) throw new Error("잘못된 금고 항목: 상대 ID");
    if (typeof v.name !== "string" || !v.name.trim() || v.name.length > OPPONENT_LIMITS.name) throw new Error("잘못된 금고 항목: 이름");
    if (typeof v.note !== "string" || v.note.length > OPPONENT_LIMITS.note) throw new Error("잘못된 금고 항목: 메모");
    if (typeof v.createdAt !== "string" || v.createdAt.length > 40) throw new Error("잘못된 금고 항목: 시각");
    return { t: "o", id: v.id, seasonId: v.seasonId, name: v.name, note: v.note, createdAt: v.createdAt };
  }
  if (v.t === "l") {
    if (!UUID.test(String(v.b))) throw new Error("잘못된 금고 항목: 전투 ID");
    const to = v.to === null || v.to === EXCLUDED || UUID.test(String(v.to)) ? v.to : null;
    if (v.to !== null && to === null) throw new Error("잘못된 금고 항목: 연결");
    return { t: "l", b: v.b, to };
  }
  throw new Error("잘못된 금고 항목: 종류");
}
const opponentItem = (o) => ({ t: "o", id: o.id, seasonId: o.seasonId, name: o.name, note: o.note, createdAt: o.createdAt });
function normalizeVaultPatch(v) {
  if (!Array.isArray(v) || v.length > 2e5) throw new Error("잘못된 금고 변경");
  return v.map((it) => {
    if (!isObj$1(it)) throw new Error("잘못된 금고 변경");
    const { key, op, data, expect } = it;
    if (typeof key !== "string" || !/^[ol]:/.test(key) || key.length > 80) throw new Error("잘못된 금고 변경: 키");
    if (expect !== null && !(typeof expect === "string" && expect.length <= 128)) throw new Error("잘못된 금고 변경: 해시");
    if (op === "delete") return { key, op, expect };
    if (op !== "upsert") throw new Error("잘못된 금고 변경: 종류");
    const item = normalizeItem(data);
    if (itemKey(item) !== key) throw new Error("잘못된 금고 변경: 키");
    return { key, op, data: item, expect };
  });
}
async function fetchBytes(url, { timeoutMs, maxBytes }) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new Error(`응답이 너무 커요 (${declared} 바이트)`);
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error("응답이 너무 커요");
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => void 0);
      throw new Error("응답이 너무 커요");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
const isWebp = (b) => b.length > 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP";
async function fetchBytesFirst(urls, limits, { skip, accept } = {}) {
  const errors = [];
  for (const url of urls) {
    const host = new URL(url).host;
    if (skip?.has(host)) continue;
    try {
      const bytes = await fetchBytes(url, limits);
      if (accept && !accept(bytes)) throw new Error("형식이 달라요");
      return bytes;
    } catch (e) {
      const message = e.message;
      if (!/^HTTP 4\d\d$/.test(message)) skip?.add(host);
      errors.push(`${host}: ${message}`);
    }
  }
  throw new Error(errors.join(" / ") || "받을 곳이 없어요");
}
async function fetchJson(url, limits) {
  return JSON.parse(new TextDecoder().decode(await fetchBytes(url, limits)));
}
const SCHALEDB_VOICE_URL = "https://schaledb.com/data/kr/voice.min.json";
const BOND_DATA_SOURCES = [
  ...MIRROR_BASES.map((b) => ({ url: `${b}/bond.json`, kind: "mirror" })),
  { url: SCHALEDB_STUDENTS_URL, voice: SCHALEDB_VOICE_URL, terms: SCHALEDB_LOCALIZATION_URL, kind: "schaledb" }
];
const portraitUrls = (id) => [...MIRROR_BASES.map((b) => `${b}/portraits/${id}.webp`), `https://schaledb.com/images/student/portrait/${id}.webp`];
const portraitPath = (id) => `portraits/${id}.webp`;
const LINE_KINDS = ["enter", "idle", "birthday", "halloween", "xmas", "newyear", "join", "tacticWin", "battleWin", "formation", "bondUp"];
const LINE_GROUPS = {
  UILobbyEnter: "enter",
  UILobbyIdle: "idle",
  UILobbyStudentBDay: "birthday",
  UILobbyHalloween: "halloween",
  UILobbyXmas: "xmas",
  UILobbyNewYear: "newyear",
  CharacterGetIdle: "join",
  TacticVictory: "tacticWin",
  BattleVictory: "battleWin",
  FormationIn: "formation",
  RelationshipUp: "bondUp"
};
const MAX_LINE = 300;
const MAX_PARTS = 8;
const MAX_SEQUENCES = 30;
const MAX_STUDENTS = 3e3;
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const clean = (v, max) => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\r?\n/g, " ").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return s && s.length <= max ? s : null;
};
const validId = (v) => Number.isInteger(v) && v > 0 && v < 1e7;
function parseMonthDay(v) {
  if (typeof v !== "string") return null;
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(v.trim());
  if (!m) return null;
  const mo = Number(m[1]);
  const d = Number(m[2]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? [mo, d] : null;
}
function groupLines(entries) {
  const out = {};
  if (!Array.isArray(entries)) return out;
  const byGroup = /* @__PURE__ */ new Map();
  for (const e of entries.slice(0, 500)) {
    if (!isObj(e) || typeof e.Group !== "string" || e.Group.length > 64) continue;
    const kind = LINE_GROUPS[e.Group.replace(/\d+$/, "")];
    const text2 = clean(e.Transcription, MAX_LINE);
    if (!kind || !text2) continue;
    let g = byGroup.get(e.Group);
    if (!g) {
      g = { kind, parts: [] };
      byGroup.set(e.Group, g);
    }
    if (g.parts.length < MAX_PARTS) g.parts.push(text2);
  }
  for (const { kind, parts } of byGroup.values()) {
    const list = out[kind] ??= [];
    if (list.length < MAX_SEQUENCES) list.push(parts);
  }
  return out;
}
function normalizeLines(v) {
  const out = {};
  if (!isObj(v)) return out;
  for (const kind of LINE_KINDS) {
    const list = v[kind];
    if (!Array.isArray(list)) continue;
    const seqs = list.slice(0, MAX_SEQUENCES).map((seq) => Array.isArray(seq) ? seq.slice(0, MAX_PARTS).map((p) => clean(p, MAX_LINE)).filter((p) => p !== null) : []).filter((seq) => seq.length > 0);
    if (seqs.length) out[kind] = seqs;
  }
  return out;
}
function normalizeProfile(v) {
  const p = isObj(v) ? v : {};
  const md = Array.isArray(p.birthMonthDay) && p.birthMonthDay.length === 2 ? parseMonthDay(`${p.birthMonthDay[0]}/${p.birthMonthDay[1]}`) : null;
  return {
    familyName: clean(p.familyName, 40),
    personalName: clean(p.personalName, 40),
    schoolYear: clean(p.schoolYear, 20),
    age: clean(p.age, 20),
    birthday: clean(p.birthday, 20),
    birthMonthDay: md,
    hobby: clean(p.hobby, 120),
    intro: clean(p.intro, 1200),
    school: typeof p.school === "string" && /^[A-Za-z]{1,32}$/.test(p.school) ? p.school : null,
    schoolName: clean(p.schoolName, 60),
    club: clean(p.club, 60),
    star: Number.isInteger(p.star) && p.star >= 1 && p.star <= 5 ? p.star : null,
    voice: clean(p.voice, 60),
    illustrator: clean(p.illustrator, 60)
  };
}
function profileFromSchale(s, terms) {
  const school = typeof s.School === "string" && /^[A-Za-z]{1,32}$/.test(s.School) ? s.School : null;
  const club = typeof s.Club === "string" ? s.Club : null;
  const name = (map, key) => key && isObj(map) ? clean(map[key], 60) : null;
  return normalizeProfile({
    familyName: s.FamilyName,
    personalName: s.PersonalName,
    schoolYear: s.SchoolYear,
    age: s.CharacterAge,
    birthday: s.Birthday,
    birthMonthDay: parseMonthDay(s.BirthDay),
    hobby: s.Hobby,
    intro: s.ProfileIntroduction,
    school,
    schoolName: name(terms?.SchoolLong, school),
    club: name(terms?.Club, club),
    star: s.StarGrade,
    voice: s.CharacterVoice,
    illustrator: s.Illustrator
  });
}
function buildBondFromSchale(students, voice, terms) {
  const list = Array.isArray(students) ? students : isObj(students) ? Object.values(students) : [];
  const voices = isObj(voice) ? voice : {};
  const t = isObj(terms) ? terms : null;
  const out = {};
  for (const s of list.slice(0, MAX_STUDENTS)) {
    if (!isObj(s) || !validId(s.Id)) continue;
    const v = voices[String(s.Id)];
    const entries = isObj(v) ? [v.Normal, v.Battle, v.Lobby, v.Event].flatMap((g) => Array.isArray(g) ? g : []) : [];
    out[String(s.Id)] = { profile: profileFromSchale(s, t), lines: groupLines(entries) };
  }
  return out;
}
function buildBondFromMirror(v) {
  if (!isObj(v) || v.schema !== 1 || !Array.isArray(v.students)) throw new Error("형식이 달라요");
  const out = {};
  for (const s of v.students.slice(0, MAX_STUDENTS)) {
    if (!isObj(s) || !validId(s.Id)) continue;
    out[String(s.Id)] = { profile: normalizeProfile(s.profile), lines: normalizeLines(s.lines) };
  }
  return out;
}
function normalizeBondCache(v) {
  if (!isObj(v) || v.schema !== 1 || typeof v.fetchedAt !== "string" || Number.isNaN(Date.parse(v.fetchedAt))) return null;
  if (v.source !== "mirror" && v.source !== "schaledb") return null;
  if (!isObj(v.students)) return null;
  const students = {};
  for (const [id, s] of Object.entries(v.students).slice(0, MAX_STUDENTS)) {
    if (!validId(Number(id)) || !isObj(s)) continue;
    students[id] = { profile: normalizeProfile(s.profile), lines: normalizeLines(s.lines) };
  }
  return { schema: 1, fetchedAt: v.fetchedAt, source: v.source, students };
}
const MAX_BOND_RANK = 100;
function bondTallies(battles, extras = /* @__PURE__ */ new Map()) {
  const out = /* @__PURE__ */ new Map();
  for (const b of battles) {
    const keys = new Set(b.left.slots.flatMap((s) => s.studentKey ? [s.studentKey] : []));
    const win = b.left.outcome === "win";
    for (const k of keys) {
      const t = out.get(k) ?? { games: 0, wins: 0, points: 0 };
      t.games++;
      if (win) t.wins++;
      t.points = t.games + t.wins;
      out.set(k, t);
    }
  }
  for (const [k, n] of extras) {
    const t = out.get(k) ?? { games: 0, wins: 0, points: 0 };
    t.points += n;
    out.set(k, t);
  }
  return out;
}
const bondRankOf = (tallies, key) => bondRank(tallies.get(key)?.points ?? 0);
function bondRank(points) {
  if (!(points > 0)) return 0;
  return Math.min(MAX_BOND_RANK, Math.floor((1 + Math.sqrt(1 + 4 * points)) / 2));
}
const MODES = ["random", "fixed", "off"];
const POOLS = ["owned", "all"];
const STUDENT_KEY = /^\d{1,7}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
function defaultDuty() {
  return { schema: 1, mode: "random", pool: "owned", key: null, last: null };
}
function normalizeDuty(v) {
  const x = typeof v === "object" && v !== null ? v : {};
  const d = defaultDuty();
  const t = x.last;
  return {
    ...d,
    mode: MODES.includes(x.mode) ? x.mode : d.mode,
    pool: POOLS.includes(x.pool) ? x.pool : d.pool,
    key: typeof x.key === "string" && STUDENT_KEY.test(x.key) ? x.key : null,
    last: t && typeof t.date === "string" && DATE.test(t.date) && typeof t.key === "string" && STUDENT_KEY.test(t.key) ? { date: t.date, key: t.key } : null
  };
}
const BACKUP_FORMAT = "ba-plana-report-backup";
const LEGACY_BACKUP_FORMATS = ["ba-combat-backup"];
const BACKUP_VERSION = 5;
const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1536 * 1024 * 1024;
const MAX_ENTRIES = 5e4;
const MB = 1024 * 1024;
function maxBytesFor(path) {
  if (path === "manifest.json") return 16 * MB;
  if (path.endsWith(".json")) return 128 * MB;
  if (path.startsWith("battles/")) return 5 * MB;
  return 512 * 1024;
}
function parseJson(files, path) {
  const raw = files.get(path);
  if (!raw) return void 0;
  try {
    return JSON.parse(fflate.strFromU8(raw));
  } catch {
    throw new Error(`백업의 ${path}가 손상됐어요.`);
  }
}
function checkContent(path, value, check) {
  try {
    check(value);
  } catch (e) {
    throw new Error(`백업의 ${path} 내용이 올바르지 않아요 (${e.message.replace(/^잘못된 입력이에요: /, "")}).`);
  }
}
async function sha256Hex(data) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function buildBackup(files, appVersion) {
  const manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: (/* @__PURE__ */ new Date()).toISOString(), appVersion, files: [] };
  const zip = {};
  for (const [path, data] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    manifest.files.push({ path, size: data.length, sha256: await sha256Hex(data) });
    zip[path] = [data, { level: path.endsWith(".json") ? 6 : 0 }];
  }
  zip["manifest.json"] = fflate.strToU8(JSON.stringify(manifest, null, 2));
  return fflate.zipSync(zip);
}
async function readBackup(bytes) {
  if (bytes.length > MAX_BACKUP_BYTES) throw new Error("백업 파일이 너무 커요 (최대 1GB).");
  let entries;
  try {
    let count2 = 0;
    let declared = 0;
    entries = fflate.unzipSync(bytes, {
      filter: (f) => {
        if (++count2 > MAX_ENTRIES) throw new Error("파일이 너무 많아요");
        const wanted = f.name === "manifest.json" || isBackupPath(f.name);
        if (!wanted) return false;
        const limit = maxBytesFor(f.name);
        if (f.originalSize > limit || f.size > limit) throw new Error(`${f.name}이 너무 커요`);
        declared += Math.max(f.originalSize, f.size);
        if (declared > MAX_TOTAL_BYTES) throw new Error("백업이 너무 커요");
        return true;
      }
    });
  } catch (e) {
    throw new Error(`백업 파일을 열 수 없어요: ${e.message}`);
  }
  let actual = 0;
  for (const [name, data2] of Object.entries(entries)) {
    if (data2.length > maxBytesFor(name)) throw new Error(`백업의 ${name}이 너무 커요.`);
    actual += data2.length;
  }
  if (actual > MAX_TOTAL_BYTES) throw new Error("백업이 너무 커요.");
  const rawManifest = entries["manifest.json"];
  if (!rawManifest) throw new Error("BA Plana Report 백업 파일이 아니에요 (manifest.json 없음).");
  let manifest;
  try {
    manifest = JSON.parse(fflate.strFromU8(rawManifest));
  } catch {
    throw new Error("백업 정보(manifest.json)가 손상됐어요.");
  }
  if (manifest.format !== BACKUP_FORMAT && !LEGACY_BACKUP_FORMATS.includes(manifest.format)) throw new Error("BA Plana Report 백업 파일이 아니에요.");
  if (!Number.isInteger(manifest.version) || manifest.version < 1) throw new Error("백업 정보(manifest.json)가 손상됐어요.");
  if (manifest.version > BACKUP_VERSION) throw new Error("더 새 버전의 앱에서 만든 백업이에요. 앱을 업데이트한 뒤 가져와 주세요.");
  if (!Array.isArray(manifest.files) || manifest.files.length > MAX_ENTRIES) throw new Error("백업 정보(manifest.json)가 손상됐어요.");
  const files = /* @__PURE__ */ new Map();
  for (const f of manifest.files) {
    if (!f || typeof f.path !== "string" || !isBackupPath(f.path)) throw new Error(`백업에 허용되지 않는 파일이 있어요: ${String(f?.path)}`);
    if (files.has(f.path)) throw new Error(`백업 정보에 같은 파일이 두 번 있어요: ${f.path}`);
    const data2 = entries[f.path];
    if (!data2) throw new Error(`백업에서 파일이 빠졌어요: ${f.path}`);
    if (data2.length !== f.size || await sha256Hex(data2) !== f.sha256) throw new Error(`백업 파일이 손상됐어요: ${f.path}`);
    files.set(f.path, data2);
  }
  if (!files.has("data.json")) throw new Error("백업에 기록(data.json)이 없어요.");
  const official = parseJson(files, "official-seasons.json");
  let officialIds = /* @__PURE__ */ new Set();
  if (official !== void 0) {
    checkContent("official-seasons.json", official, (v) => {
      officialIds = new Set(normalizeOfficialList(v).seasons.map((s) => s.id));
    });
  }
  const data = parseJson(files, "data.json");
  checkContent("data.json", data, (v) => assertDataFile(v, officialIds));
  const roster = parseJson(files, "roster.json");
  if (roster !== void 0) checkContent("roster.json", roster, assertRosterFile);
  const settings = parseJson(files, "settings.json");
  if (settings !== void 0) checkContent("settings.json", settings, assertSettingsFile);
  const opponents = parseJson(files, "opponents.json");
  if (opponents !== void 0) checkContent("opponents.json", opponents, normalizeOpponents);
  const squads = parseJson(files, "squads.json");
  if (squads !== void 0) checkContent("squads.json", squads, normalizeSquads);
  const bond = parseJson(files, "bond-log.json");
  if (bond !== void 0) checkContent("bond-log.json", bond, normalizeBondLog);
  return { manifest, files, battles: data.battles.length };
}
const DATA = "data.json";
const ROSTER = "roster.json";
const SETTINGS = "settings.json";
const OFFICIAL = "official-seasons.json";
const SKILLS = "student-skills.json";
const ALIAS_PRESETS = "alias-presets.json";
const OPPONENTS = "opponents.json";
const SQUADS = "squads.json";
const BOND_LOG = "bond-log.json";
const BOND = "student-bond.json";
const DUTY = "duty.json";
const PORTRAIT_MAX_BYTES = 1024 * 1024;
const REFS_PER_STUDENT = 8;
const DEFAULT_SETTINGS = { server: "global", minGames: 3, theme: DEFAULT_THEME };
const sideKeys = (side2) => side2.slots.map((s) => s.studentKey).filter((k) => !!k);
const PATCH_ORDER = {
  "season:upsert": 0,
  "battle:upsert": 1,
  "alias:upsert": 2,
  "alias:delete": 2,
  "settings:upsert": 3,
  "squad:upsert": 3,
  "squad:delete": 3,
  "bondDay:upsert": 3,
  "bondDay:delete": 3,
  "gift:upsert": 3,
  "gift:delete": 3,
  "battle:delete": 4,
  "season:delete": 5
};
const refPath = (key, src) => `refs/${key}/${src.battleId}-${src.side}-${src.slot}.png`;
function parseRef(rel) {
  const m = /\/([0-9a-f-]{36})-(left|right)-(\d)\.png$/.exec(rel);
  return m ? { battleId: m[1], side: m[2], slot: Number(m[3]) } : null;
}
const hasFullDamage = (b) => [...b.left.slots, ...b.right.slots].every((s) => !s.studentKey || s.damage !== null);
class AppService {
  store;
  opts;
  data = null;
  /** data.json에 지금 dataId가 저장돼 있음을 확인했다 (dataId()) */
  dataIdSaved = false;
  roster = null;
  official = void 0;
  /** 스킬 데이터를 받는 중이면 그 작업 (여러 프로필을 한꺼번에 열어도 한 번만 받는다) */
  skillsFetch = null;
  /** 받는 중인 스킬 아이콘 (같은 아이콘을 두 번 받지 않게) */
  skillIconFetches = /* @__PURE__ */ new Map();
  /** 학생 프로필·대사를 받는 중이면 그 작업 */
  bondFetch = null;
  /** 받는 중인 전신 일러스트 */
  portraitFetches = /* @__PURE__ */ new Map();
  /** 받아 둔 별칭 프리셋 (undefined = 아직 안 읽음) */
  presets = void 0;
  presetsRefresh = Promise.resolve();
  /** 공식 시즌 목록 받기를 한 번에 하나씩 하도록 잇는 줄 */
  officialRefresh = Promise.resolve();
  lock = Promise.resolve();
  refsPruned = false;
  /** 상대 기록 (undefined = 아직 안 읽음) */
  opponents = void 0;
  squads = void 0;
  /** 인연 기록 (undefined = 아직 안 읽음) */
  bondLog = void 0;
  constructor(store2, options = {}) {
    this.store = store2;
    this.opts = {
      listTimeoutMs: 2e4,
      listMaxBytes: 20 * 1024 * 1024,
      iconTimeoutMs: 15e3,
      iconMaxBytes: 512 * 1024,
      iconBudgetMs: 18e4,
      seasonsUrl: "",
      ...options
    };
  }
  exclusive(job) {
    const run = this.lock.then(job, job);
    this.lock = run.catch(() => void 0);
    return run;
  }
  async loadData() {
    if (!this.data) {
      const d = await this.store.readJson(DATA, null);
      if (d !== null && !isDataShape(d)) {
        throw new Error("기록(data.json) 형식이 올바르지 않아요. 백업에서 복구해 주세요.");
      }
      this.data = {
        version: 1,
        dataId: d?.dataId ?? crypto.randomUUID(),
        revision: d?.revision ?? 0,
        seasons: d?.seasons ?? [],
        battles: d?.battles ?? []
      };
    }
    return this.data;
  }
  /** 복사본을 저장하고, 성공한 뒤에 메모리 상태로 삼는다 */
  async commitData(next) {
    next.revision = (this.data?.revision ?? next.revision) + 1;
    await this.store.writeJson(DATA, next);
    this.data = next;
  }
  async draft() {
    return structuredClone(await this.loadData());
  }
  /** 지우기는 기록이 이미 저장된 뒤라, 파일 하나가 잠겨 있어도 나머지 정리를 막지 않는다 */
  async removeQuietly(rel) {
    await this.store.removeFile(rel).catch(() => void 0);
  }
  // ── 공식 시즌 ─────────────────────────────────────────
  async loadOfficial() {
    if (this.official === void 0) {
      const raw = await this.store.readJson(OFFICIAL, null).catch(() => null);
      try {
        this.official = raw === null ? null : { ...normalizeOfficialList(raw), fetchedAt: raw.fetchedAt ?? null };
      } catch {
        this.official = null;
      }
    }
    return this.official;
  }
  async officialIds() {
    return new Set((await this.loadOfficial())?.seasons.map((s) => s.id) ?? []);
  }
  /** 받아 둔 공식 시즌 목록 (없으면 null) */
  getOfficialSeasons() {
    return this.exclusive(() => this.loadOfficial());
  }
  /**
   * 서버에서 공식 시즌 목록을 받는다. 실패하면 받아 둔 목록을 그대로 쓰고 이유를 함께 돌려준다.
   * 네트워크를 기다리는 동안은 다른 작업을 막지 않는다. 받기는 한 번에 하나씩: 겹쳐 부르면 앞의 것이 끝난 뒤 받으므로
   * 늦게 온 옛 응답이 새 목록을 덮지 않는다.
   * fresh: 방금 시즌을 고친 관리자·직접 새로고침처럼 HTTP 캐시(최대 60초)를 건너뛰어야 할 때
   */
  refreshOfficialSeasons(fresh = false) {
    const run = this.officialRefresh.then(() => this.fetchOfficialSeasons(fresh));
    this.officialRefresh = run.then(
      () => void 0,
      () => void 0
    );
    return run;
  }
  async fetchOfficialSeasons(fresh) {
    if (!this.opts.seasonsUrl) return { list: await this.getOfficialSeasons(), error: null };
    try {
      const url = new URL(this.opts.seasonsUrl);
      if (fresh) url.searchParams.set("fresh", String(Date.now()));
      const list = normalizeOfficialList(await fetchJson(url.href, { timeoutMs: 15e3, maxBytes: 512 * 1024 }));
      return await this.exclusive(async () => {
        const cur = await this.loadOfficial();
        if (cur && cur.version === list.version && cur.seasons.length === list.seasons.length) return { list: cur, error: null };
        const next = { ...list, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() };
        await this.store.writeJson(OFFICIAL, next);
        this.official = next;
        return { list: next, error: null };
      });
    } catch (e) {
      return { list: await this.getOfficialSeasons(), error: `시즌 목록을 받지 못했어요: ${e.message}` };
    }
  }
  /**
   * 공유 통계(누구나 보는 집계)를 받는다. 저장하지 않는다. 시즌 목록과 같은 서버의 /api/stats/:id
   * fresh: 직접 새로고침 (HTTP 캐시를 건너뜀)
   */
  async fetchSharedStats(seasonId, fresh = false) {
    assertText(seasonId, 64, "시즌");
    if (!this.opts.seasonsUrl) throw new Error("공유 통계를 받을 서버가 없어요.");
    const url = new URL(`stats/${encodeURIComponent(seasonId)}`, new URL("./", this.opts.seasonsUrl));
    if (fresh) url.searchParams.set("fresh", String(Date.now()));
    return normalizeSharedStats(await fetchJson(url.href, { timeoutMs: 15e3, maxBytes: 1024 * 1024 }));
  }
  /**
   * 학생 스킬 (SchaleDB Id별). 받아 둔 파일이 없거나 명부를 그 뒤에 다시 동기화했으면(새 학생) 다시 받는다.
   * 찾는 학생이 없을 때는 받은 지 한 시간이 지났을 때만 다시 받는다. 받지 못하면 받아 둔 것과 이유를 돌려준다
   */
  async getStudentSkills(ids) {
    if (!Array.isArray(ids) || ids.length > 20 || !ids.every((id) => Number.isInteger(id) && id > 0 && id < 1e7)) throw new Error("잘못된 학생이에요.");
    const pick = (c) => Object.fromEntries(ids.flatMap((id) => c?.students[String(id)] ? [[String(id), c.students[String(id)]]] : []));
    const cached = await this.exclusive(async () => {
      const v = await this.store.readJson(SKILLS, null);
      return isSkillsCache(v) ? v : null;
    });
    const syncedAt = (await this.getRoster()).syncedAt;
    const age = cached ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;
    const stale = !cached || syncedAt !== null && cached.fetchedAt < syncedAt || ids.some((id) => !cached.students[String(id)]) && age > 36e5;
    if (!stale) return { skills: pick(cached), error: null };
    try {
      this.skillsFetch ??= this.fetchSkills().finally(() => {
        this.skillsFetch = null;
      });
      return { skills: pick(await this.skillsFetch), error: null };
    } catch (e) {
      return { skills: pick(cached), error: `스킬 정보를 받지 못했어요: ${e.message}` };
    }
  }
  /** 미러(작은 파일) → SchaleDB(학생 목록 + 용어 사전) 순서로 받아 저장한다 */
  async fetchSkills() {
    const errors = [];
    for (const src of SKILL_DATA_SOURCES) {
      try {
        let students;
        if (src.kind === "mirror") {
          const v = await fetchJson(src.url, { timeoutMs: this.opts.listTimeoutMs, maxBytes: 8 * 1024 * 1024 });
          if (v?.schema !== 1) throw new Error("형식이 달라요");
          students = buildSkills(v.students, toTerms(v.terms));
          if (!hasSkillIcons(students)) throw new Error("아이콘 정보가 없는 옛 형식이에요");
        } else {
          const [raw, loc] = await Promise.all([
            fetchJson(src.url, { timeoutMs: this.opts.listTimeoutMs, maxBytes: 32 * 1024 * 1024 }),
            fetchJson(src.terms, { timeoutMs: this.opts.listTimeoutMs, maxBytes: 4 * 1024 * 1024 })
          ]);
          students = buildSkills(raw, toTerms(loc?.BuffName));
        }
        const cache = { schema: 2, fetchedAt: (/* @__PURE__ */ new Date()).toISOString(), source: src.kind, students };
        await this.exclusive(() => this.store.writeJson(SKILLS, cache));
        return cache;
      } catch (e) {
        errors.push(`${new URL(src.url).hostname}: ${e.message}`);
      }
    }
    throw new Error(errors.join(" / "));
  }
  /**
   * 스킬 아이콘: 받아 둔 것은 그대로 쓰고, 없는 것만 SchaleDB에서 받는다. 화면에 보여 줄 수 있는 이름만 돌려준다.
   * 받지 못한 아이콘은 화면이 대신 스킬 종류 글자를 보여 주므로 오류로 보지 않는다
   */
  async ensureSkillIcons(names) {
    if (!Array.isArray(names) || names.length > 12 || !names.every(isSkillIconName)) throw new Error("잘못된 스킬 아이콘이에요.");
    const skip = /* @__PURE__ */ new Set();
    const ok = await Promise.all(
      [...new Set(names)].map(async (name) => {
        if (await this.store.fileExists(skillIconPath(name))) return name;
        let job = this.skillIconFetches.get(name);
        if (!job) {
          job = fetchBytesFirst(skillIconUrls(name), { timeoutMs: this.opts.iconTimeoutMs, maxBytes: this.opts.iconMaxBytes }, { skip, accept: isWebp }).then(async (bytes) => {
            await this.store.writeFile(skillIconPath(name), bytes);
            return true;
          }).catch(() => false).finally(() => this.skillIconFetches.delete(name));
          this.skillIconFetches.set(name, job);
        }
        return await job ? name : null;
      })
    );
    return ok.filter((n) => n !== null);
  }
  /**
   * 학생 프로필·대사 (SchaleDB Id별, src/shared/bond.ts). 스킬과 같은 규칙으로 다시 받는다: 받아 둔 파일이 없거나 명부를 그 뒤에
   * 다시 동기화했거나, 찾는 학생이 없고 받은 지 한 시간이 지났을 때. 받지 못하면 받아 둔 것과 이유를 돌려준다
   */
  async getStudentBond(ids) {
    if (!Array.isArray(ids) || ids.length > 20 || !ids.every((id) => Number.isInteger(id) && id > 0 && id < 1e7)) throw new Error("잘못된 학생이에요.");
    const pick = (c) => Object.fromEntries(ids.flatMap((id) => c?.students[String(id)] ? [[String(id), c.students[String(id)]]] : []));
    const cached = await this.exclusive(async () => normalizeBondCache(await this.store.readJson(BOND, null)));
    const syncedAt = (await this.getRoster()).syncedAt;
    const age = cached ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;
    const stale = !cached || syncedAt !== null && cached.fetchedAt < syncedAt || ids.some((id) => !cached.students[String(id)]) && age > 36e5;
    if (!stale) return { bonds: pick(cached), error: null };
    try {
      this.bondFetch ??= this.fetchBond().finally(() => {
        this.bondFetch = null;
      });
      return { bonds: pick(await this.bondFetch), error: null };
    } catch (e) {
      return { bonds: pick(cached), error: `학생 프로필을 받지 못했어요: ${e.message}` };
    }
  }
  /**
   * 모든 학생의 생일 (SchaleDB Id → [월, 일]). 당번을 고를 때 오늘 생일인 학생을 먼저 고르려고.
   * 받아 둔 것이 없거나 명부를 그 뒤에 다시 동기화했으면 받는다. 받지 못하면 받아 둔 것(없으면 빈 목록)
   */
  async getStudentBirthdays() {
    const cached = await this.exclusive(async () => normalizeBondCache(await this.store.readJson(BOND, null)));
    const syncedAt = (await this.getRoster()).syncedAt;
    let cache = cached;
    if (!cached || syncedAt !== null && cached.fetchedAt < syncedAt) {
      try {
        this.bondFetch ??= this.fetchBond().finally(() => {
          this.bondFetch = null;
        });
        cache = await this.bondFetch;
      } catch {
      }
    }
    return Object.fromEntries(Object.entries(cache?.students ?? {}).flatMap(([id, s]) => s.profile.birthMonthDay ? [[id, s.profile.birthMonthDay]] : []));
  }
  /** 미러(bond.json) → SchaleDB(학생 목록 + 대사 + 용어 사전) 순서로 받아 저장한다 */
  async fetchBond() {
    const errors = [];
    for (const src of BOND_DATA_SOURCES) {
      try {
        let students;
        if (src.kind === "mirror") {
          students = buildBondFromMirror(await fetchJson(src.url, { timeoutMs: this.opts.listTimeoutMs, maxBytes: 8 * 1024 * 1024 }));
        } else {
          const limits = { timeoutMs: this.opts.listTimeoutMs, maxBytes: 32 * 1024 * 1024 };
          const [raw, voice, terms] = await Promise.all([fetchJson(src.url, limits), fetchJson(src.voice, limits), fetchJson(src.terms, { ...limits, maxBytes: 4 * 1024 * 1024 })]);
          students = buildBondFromSchale(raw, voice, terms);
        }
        if (Object.keys(students).length < 100) throw new Error("학생이 너무 적어요");
        const cache = { schema: 1, fetchedAt: (/* @__PURE__ */ new Date()).toISOString(), source: src.kind, students };
        await this.exclusive(() => this.store.writeJson(BOND, cache));
        return cache;
      } catch (e) {
        errors.push(`${new URL(src.url).hostname}: ${e.message}`);
      }
    }
    throw new Error(errors.join(" / "));
  }
  /**
   * 학생 전신 일러스트: 받아 둔 것은 그대로 쓰고 없는 것만 받는다 (네 장씩). 화면에 보여 줄 수 있는 Id만 돌려준다.
   * 받지 못한 그림은 화면이 그 학생을 아이콘으로 대신하므로 오류로 보지 않는다
   */
  async ensurePortraits(ids) {
    if (!Array.isArray(ids) || ids.length > 400 || !ids.every((id) => Number.isInteger(id) && id > 0 && id < 1e7)) throw new Error("잘못된 학생이에요.");
    const skip = /* @__PURE__ */ new Set();
    const todo = [...new Set(ids)];
    const ok = /* @__PURE__ */ new Set();
    const one = async (id) => {
      if (await this.store.fileExists(portraitPath(id))) return true;
      let job = this.portraitFetches.get(id);
      if (!job) {
        job = fetchBytesFirst(portraitUrls(id), { timeoutMs: this.opts.iconTimeoutMs, maxBytes: PORTRAIT_MAX_BYTES }, { skip, accept: isWebp }).then(async (bytes) => {
          await this.store.writeFile(portraitPath(id), bytes);
          return true;
        }).catch(() => false).finally(() => this.portraitFetches.delete(id));
        this.portraitFetches.set(id, job);
      }
      return job;
    };
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < todo.length; i = next++) if (await one(todo[i])) ok.add(todo[i]);
    };
    await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
    return ids.filter((id) => ok.has(id));
  }
  /** 당번 설정 (이 기기에만, src/shared/duty.ts). 처음이면 기본값(열 때마다 바뀜)을 만들어 둔다 */
  getDuty() {
    return this.exclusive(async () => {
      const raw = await this.store.readJson(DUTY, null);
      const duty = normalizeDuty(raw);
      if (raw === null) await this.store.writeJson(DUTY, duty);
      return duty;
    });
  }
  /** 당번 설정 바꾸기 (지난번 당번은 고르는 방식·범위를 바꿔도 남긴다: 다음에 열 때 같은 학생을 피하려고) */
  saveDuty(patch) {
    return this.exclusive(async () => {
      const cur = normalizeDuty(await this.store.readJson(DUTY, null));
      const p = typeof patch === "object" && patch !== null ? patch : {};
      const next = normalizeDuty({
        ...cur,
        ...p.mode !== void 0 ? { mode: p.mode } : {},
        ...p.pool !== void 0 ? { pool: p.pool } : {},
        ...p.key !== void 0 ? { key: p.key } : {},
        last: p.last !== void 0 ? p.last : cur.last
      });
      if (p.mode !== void 0 && next.mode !== p.mode) throw new Error("잘못된 당번 설정이에요.");
      if (p.pool !== void 0 && next.pool !== p.pool) throw new Error("잘못된 당번 설정이에요.");
      if (p.key !== void 0 && p.key !== null && next.key !== p.key) throw new Error("잘못된 학생이에요.");
      if (p.last && (next.last?.key !== p.last.key || next.last.date !== p.last.date)) throw new Error("잘못된 당번 설정이에요.");
      await this.store.writeJson(DUTY, next);
      return next;
    });
  }
  /** 공식 시즌을 받지 못했을 때 쓸 임시 시즌 (예전 방식 시즌, 나중에 공식 시즌으로 옮긴다) */
  ensureScratchSeason() {
    return this.exclusive(async () => {
      const d = await this.draft();
      const found = d.seasons.find((s) => s.name === SCRATCH_SEASON_NAME);
      if (found) return found;
      const season = { id: crypto.randomUUID(), name: SCRATCH_SEASON_NAME, createdAt: (/* @__PURE__ */ new Date()).toISOString() };
      d.seasons.push(season);
      await this.commitData(d);
      return season;
    });
  }
  /**
   * 예전 시즌의 기록을 모두 공식 시즌으로 옮긴다 (전투 ID·이미지·기준 이미지는 그대로). 옮긴 수를 돌려준다.
   * 예전 시즌 자체는 지우지 않는다: 다른 기기가 아직 옛 상태일 때 시즌 삭제가 옮긴 기록을 지우지 않게
   */
  moveSeasonBattles(fromSeasonId, toSeasonId) {
    return this.exclusive(async () => {
      const d = await this.draft();
      if (!d.seasons.some((s) => s.id === fromSeasonId)) throw new Error("옮길 시즌을 찾지 못했어요.");
      if (!(await this.officialIds()).has(toSeasonId)) throw new Error("공식 시즌을 찾지 못했어요. 시즌 목록을 새로 받아 주세요.");
      let moved = 0;
      for (const b of d.battles) {
        if (b.seasonId !== fromSeasonId) continue;
        b.seasonId = toSeasonId;
        moved++;
      }
      if (moved) await this.commitData(d);
      return moved;
    });
  }
  /** 전투를 넣을 수 있는 시즌인지: 예전 시즌이거나 공식 시즌 */
  async seasonExists(d, id) {
    return d.seasons.some((s) => s.id === id) || (await this.officialIds()).has(id);
  }
  getData() {
    return this.exclusive(async () => {
      const d = await this.loadData();
      return { seasons: d.seasons, battles: d.battles };
    });
  }
  // ── 시즌 ─────────────────────────────────────────────
  createSeason(name) {
    return this.exclusive(async () => {
      assertText(name, 40, "시즌 이름");
      const d = await this.draft();
      const season = { id: crypto.randomUUID(), name: name.trim() || `시즌 ${d.seasons.length + 1}`, createdAt: (/* @__PURE__ */ new Date()).toISOString() };
      d.seasons.push(season);
      await this.commitData(d);
      return season;
    });
  }
  renameSeason(id, name) {
    return this.exclusive(async () => {
      assertText(name, 40, "시즌 이름");
      const d = await this.draft();
      const s = d.seasons.find((x) => x.id === id);
      if (!s) throw new Error("시즌을 찾지 못했어요.");
      const trimmed = name.trim();
      if (!trimmed) throw new Error("시즌 이름을 입력해 주세요.");
      s.name = trimmed;
      await this.commitData(d);
    });
  }
  /** 예전 시즌과 그 시즌의 기록을 함께 지운다 (공식 시즌은 관리자만 다룬다) */
  deleteSeason(id) {
    return this.exclusive(async () => {
      const d = await this.draft();
      if (!d.seasons.some((s) => s.id === id)) throw new Error("시즌을 찾지 못했어요.");
      const removed = d.battles.filter((b) => b.seasonId === id);
      d.seasons = d.seasons.filter((s) => s.id !== id);
      d.battles = d.battles.filter((b) => b.seasonId !== id);
      await this.commitData(d);
      await this.pruneRefs();
      await this.pruneOpponentRefs(d.battles, /* @__PURE__ */ new Set([id]));
      for (const b of removed) if (b.image) await this.removeQuietly(b.image);
    });
  }
  // ── 내 부대 (매치업 찾기 프리셋) ─────────────────────────
  async loadSquads() {
    if (this.squads === void 0) {
      const raw = await this.store.readJson(SQUADS, null);
      try {
        this.squads = raw === null ? emptySquads() : normalizeSquads(raw);
      } catch (e) {
        throw new Error(`내 부대 파일을 읽지 못했어요. 백업에서 복원하거나 파일을 지워 주세요. (${e.message})`);
      }
    }
    return this.squads;
  }
  async commitSquads(next) {
    const clean2 = normalizeSquads(next);
    await this.store.writeJson(SQUADS, clean2);
    this.squads = clean2;
    return clean2;
  }
  getSquads() {
    return this.exclusive(() => this.loadSquads());
  }
  /**
   * 부대 만들기(id 없음)·고치기. 새로 만드는 것만 SQUAD_LIMITS.create개까지 (동기화로 합쳐져 넘은 것은 그대로 둔다).
   * 같은 이름은 둘 수 없다 (불러오기 칩에서 헷갈리지 않게)
   */
  saveSquad(input) {
    return this.exclusive(async () => {
      if (!input || typeof input.name !== "string") throw new Error("잘못된 부대예요.");
      const f = await this.loadSquads();
      const cur = input.id ? f.squads.find((s) => s.id === input.id) : void 0;
      if (input.id && !cur) throw new Error("부대를 찾지 못했어요.");
      if (!cur && f.squads.length >= SQUAD_LIMITS.create) throw new Error(`내 부대는 ${SQUAD_LIMITS.create}개까지 만들 수 있어요. 쓰지 않는 부대를 지워 주세요.`);
      const name = input.name.trim();
      if (!name) throw new Error("부대 이름을 적어 주세요.");
      if (name.length > SQUAD_LIMITS.name) throw new Error(`부대 이름은 ${SQUAD_LIMITS.name}자까지예요.`);
      const same = f.squads.find((s) => s.id !== cur?.id && s.name.toLowerCase() === name.toLowerCase());
      if (same) throw new Error(`"${same.name}" 부대가 이미 있어요. 다른 이름을 붙여 주세요.`);
      const id = cur?.id ?? crypto.randomUUID();
      const next = normalizeSquad({ id, name, role: input.role, slots: input.slots, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
      const file = await this.commitSquads({ ...f, squads: cur ? f.squads.map((s) => s.id === id ? next : s) : [...f.squads, next] });
      return { file, id };
    });
  }
  deleteSquad(id) {
    return this.exclusive(async () => {
      const f = await this.loadSquads();
      if (!f.squads.some((s) => s.id === id)) return f;
      return this.commitSquads({ ...f, squads: f.squads.filter((s) => s.id !== id) });
    });
  }
  // ── 인연 기록 (전투 밖 출처: 당번 근무·말 걸기·선물·생일 축하) ─────────────
  async loadBondLog() {
    if (this.bondLog === void 0) {
      const raw = await this.store.readJson(BOND_LOG, null);
      try {
        this.bondLog = raw === null ? emptyBondLog() : normalizeBondLog(raw);
      } catch (e) {
        throw new Error(`인연 기록 파일을 읽지 못했어요. 백업에서 복원하거나 파일을 지워 주세요. (${e.message})`);
      }
    }
    return this.bondLog;
  }
  async commitBondLog(next) {
    const clean2 = normalizeBondLog(next);
    await this.store.writeJson(BOND_LOG, clean2);
    this.bondLog = clean2;
    return clean2;
  }
  getBondLog() {
    return this.exclusive(() => this.loadBondLog());
  }
  /**
   * 인연을 더한다 (당번 근무·말 걸기·생일 축하는 학생마다 하루 한 번, 선물은 줄 수 있는 만큼).
   * 더하기 전후의 인연 랭크를 한 번에 비교해 오른 랭크를 돌려준다 (화면이 그 자리에서 인연 랭크 업 카드를 띄운다)
   */
  grantBond(g) {
    return this.exclusive(async () => {
      if (!g || !["duty", "talk", "birthday", "gift"].includes(g.type) || typeof g.key !== "string" || typeof g.date !== "string") throw new Error("잘못된 요청이에요.");
      const log = await this.loadBondLog();
      const roster = await this.loadRoster();
      const student = roster.students.find((s) => s.key === g.key);
      if (!student) throw new Error("학생 명부에 없는 학생이에요.");
      const battles = (await this.loadData()).battles;
      if (g.type === "gift" && log.gifts.some((x) => x.id === g.id)) return { log, rankUp: null };
      if (g.type === "gift") {
        const available = giftState(log, winsOf(battles), g.date).available;
        if (!Number.isInteger(g.count) || g.count < 1) throw new Error("선물 수가 잘못됐어요.");
        if (g.count > available) throw new Error(available ? `지금 줄 수 있는 선물은 ${available}개예요.` : "지금 줄 수 있는 선물이 없어요. 전투에서 이기거나 내일 무료 선물을 받아 주세요.");
      }
      if (g.type === "birthday") {
        const bd = normalizeBondCache(await this.store.readJson(BOND, null));
        const [, m, d] = g.date.split("-").map(Number);
        const today = student.ids.some((id) => {
          const md = bd?.students[String(id)]?.profile.birthMonthDay;
          return !!md && md[0] === m && md[1] === d;
        });
        if (!today) throw new Error("오늘은 이 학생의 생일이 아니에요.");
      }
      const next = applyGrant(log, g);
      if (!next) return { log, rankUp: null };
      const from = bondRankOf(bondTallies(battles, bondExtras(log)), g.key);
      const saved = await this.commitBondLog(next);
      const to = bondRankOf(bondTallies(battles, bondExtras(saved)), g.key);
      return { log: saved, rankUp: to > from ? { key: g.key, from, to } : null };
    });
  }
  // ── 상대 기록 (이 기기에만) ───────────────────────────────
  async loadOpponents() {
    if (this.opponents === void 0) {
      const raw = await this.store.readJson(OPPONENTS, null);
      try {
        this.opponents = raw === null ? emptyOpponents() : normalizeOpponents(raw);
      } catch (e) {
        throw new Error(`상대 기록 파일을 읽지 못했어요. 백업에서 복원하거나 파일을 지워 주세요. (${e.message})`);
      }
      if (raw !== null && raw.schema !== OPPONENTS_SCHEMA) await this.store.writeJson(OPPONENTS, this.opponents);
    }
    return this.opponents;
  }
  /** 저장: 없어진 전투·상대를 가리키는 연결과, 없어진 전투의 "익명이라 뺌"은 버린다 */
  async commitOpponents(next) {
    const battleIds = new Set((await this.loadData()).battles.map((b) => b.id));
    const opponentIds = new Set(next.opponents.map((o) => o.id));
    const links = Object.fromEntries(Object.entries(next.links).filter(([b, o]) => battleIds.has(b) && opponentIds.has(o)));
    const excluded = next.excluded.filter((b) => battleIds.has(b) && !links[b]);
    const clean2 = normalizeOpponents({ schema: OPPONENTS_SCHEMA, opponents: next.opponents, links, excluded });
    await this.store.writeJson(OPPONENTS, clean2);
    this.opponents = clean2;
    return clean2;
  }
  /**
   * 전투·시즌을 지운 뒤(이 기기에서든 동기화로든) 상대 기록을 정리한다: 없어진 전투를 가리키는 연결·뺌과, 지운 시즌의 상대.
   * 상대 기록을 못 읽으면 건너뛴다 (삭제·동기화는 이미 끝났고, 방덱 분석 화면에서 오류를 보여 준다)
   */
  async pruneOpponentRefs(battles, removedSeasons = /* @__PURE__ */ new Set()) {
    let o;
    try {
      o = await this.loadOpponents();
    } catch {
      return;
    }
    const ids = new Set(battles.map((b) => b.id));
    const staleRefs = o.excluded.some((id) => !ids.has(id)) || Object.keys(o.links).some((id) => !ids.has(id));
    const staleOpponents = o.opponents.some((x) => removedSeasons.has(x.seasonId));
    if (staleRefs || staleOpponents) await this.commitOpponents({ ...o, opponents: o.opponents.filter((x) => !removedSeasons.has(x.seasonId)) });
  }
  getOpponents() {
    return this.exclusive(() => this.loadOpponents());
  }
  /** 상대 만들기·고치기 (id가 없으면 새로). 같은 시즌에 같은 이름은 둘 수 없다 */
  saveOpponent(input) {
    return this.exclusive(async () => {
      if (!input || typeof input.seasonId !== "string") throw new Error("잘못된 상대예요.");
      assertText(input.name, OPPONENT_LIMITS.name, "상대 이름");
      assertText(input.note ?? "", OPPONENT_LIMITS.note, "메모");
      const name = input.name.trim();
      if (!name) throw new Error("상대 이름을 적어 주세요.");
      const o = await this.loadOpponents();
      const cur = input.id ? o.opponents.find((x) => x.id === input.id) : void 0;
      if (input.id && !cur) throw new Error("상대를 찾지 못했어요.");
      if (isAnonymousName(name) && name !== cur?.name) throw new Error(ANONYMOUS_NAME_MESSAGE);
      const seasonId = cur?.seasonId ?? input.seasonId;
      if (!cur && !await this.seasonExists(await this.loadData(), seasonId)) throw new Error("시즌을 찾지 못했어요.");
      const same = o.opponents.find((x) => x.seasonId === seasonId && x.id !== cur?.id && x.name.toLowerCase() === name.toLowerCase());
      if (same) throw new Error(`이 시즌에 "${same.name}" 상대가 이미 있어요. 같은 상대라면 합치기를 써 주세요.`);
      const id = cur?.id ?? crypto.randomUUID();
      const next = { id, seasonId, name, note: input.note ?? cur?.note ?? "", createdAt: cur?.createdAt ?? (/* @__PURE__ */ new Date()).toISOString() };
      const file = await this.commitOpponents({ ...o, opponents: cur ? o.opponents.map((x) => x.id === id ? next : x) : [...o.opponents, next] });
      return { file, id };
    });
  }
  /** 상대 지우기: 그 상대와의 연결도 함께 (전투 기록은 그대로) */
  deleteOpponent(id) {
    return this.exclusive(async () => {
      const o = await this.loadOpponents();
      if (!o.opponents.some((x) => x.id === id)) throw new Error("상대를 찾지 못했어요.");
      return this.commitOpponents({
        ...o,
        opponents: o.opponents.filter((x) => x.id !== id),
        links: Object.fromEntries(Object.entries(o.links).filter(([, v]) => v !== id))
      });
    });
  }
  /** 같은 사람으로 확인한 두 상대를 합친다: from의 연결을 into로 옮기고 from은 지운다 */
  mergeOpponents(fromId, intoId) {
    return this.exclusive(async () => {
      const o = await this.loadOpponents();
      const from = o.opponents.find((x) => x.id === fromId);
      const into = o.opponents.find((x) => x.id === intoId);
      if (!from || !into || from.id === into.id) throw new Error("합칠 상대를 찾지 못했어요.");
      if (from.seasonId !== into.seasonId) throw new Error("같은 시즌의 상대끼리만 합칠 수 있어요.");
      if (isAnonymousName(into.name)) throw new Error(ANONYMOUS_LINK_MESSAGE);
      const note = [into.note, from.note].filter(Boolean).join(" / ").slice(0, OPPONENT_LIMITS.note);
      return this.commitOpponents({
        ...o,
        opponents: o.opponents.filter((x) => x.id !== fromId).map((x) => x.id === intoId ? { ...x, note } : x),
        links: Object.fromEntries(Object.entries(o.links).map(([b, v]) => [b, v === fromId ? intoId : v]))
      });
    });
  }
  /**
   * 내가 공격한 전투를 상대에 연결한다. EXCLUDED면 익명이라 상대 분석에서 빼고, null이면 연결과 뺌을 모두 푼다.
   * 상대에 연결할 때는 전투와 상대가 같은 시즌이어야 한다
   */
  linkBattle(battleId, target) {
    return this.linkBattles([battleId], target);
  }
  /**
   * 여러 전투를 한 번에 연결·뺌·해제: 모두 검사한 뒤 한 번만 저장한다 (하나라도 안 되면 아무것도 바꾸지 않는다).
   * 내가 공격한 판(상대의 방덱)과 상대가 나를 공격한 판(상대의 공덱) 모두 연결할 수 있다
   */
  linkBattles(battleIds, target) {
    return this.exclusive(async () => {
      if (!Array.isArray(battleIds) || !battleIds.length || battleIds.length > OPPONENT_LIMITS.links) throw new Error("연결할 전투가 없어요.");
      if (target !== null && typeof target !== "string") throw new Error("상대를 찾지 못했어요.");
      const all = new Map((await this.loadData()).battles.map((b) => [b.id, b]));
      const o = await this.loadOpponents();
      const opponent = target === null || target === EXCLUDED ? null : o.opponents.find((x) => x.id === target);
      if (target !== null && target !== EXCLUDED && !opponent) throw new Error("상대를 찾지 못했어요.");
      if (opponent && isAnonymousName(opponent.name)) throw new Error(ANONYMOUS_LINK_MESSAGE);
      const links = { ...o.links };
      const excluded = new Set(o.excluded);
      for (const id of new Set(battleIds)) {
        const battle = all.get(id);
        if (!battle) throw new Error("전투 기록을 찾지 못했어요.");
        delete links[id];
        excluded.delete(id);
        if (target === null) continue;
        if (!opponent) {
          excluded.add(id);
          continue;
        }
        if (opponent.seasonId !== battle.seasonId) throw new Error("전투와 같은 시즌의 상대만 연결할 수 있어요.");
        links[id] = opponent.id;
      }
      return this.commitOpponents({ ...o, links, excluded: [...excluded] });
    });
  }
  /**
   * 전투마다 다른 대상으로 한 번에 바꾼다 (상대 정리의 자동 분류와 그 되돌리기). 바꾸기 직전의 값이 expect와 다른 전투와
   * 그사이 지워진 전투는 건너뛴다. 나머지는 모두 검사한 뒤 한 번만 저장한다 (하나라도 안 되면 아무것도 바꾸지 않는다).
   * 실제로 바꾼 전투만 applied로 돌려준다 (되돌리기는 그것만 되돌린다)
   */
  applyLinks(changes) {
    return this.exclusive(async () => {
      if (!Array.isArray(changes) || !changes.length || changes.length > OPPONENT_LIMITS.links) throw new Error("바꿀 전투가 없어요.");
      const all = new Map((await this.loadData()).battles.map((b) => [b.id, b]));
      const o = await this.loadOpponents();
      const byId = new Map(o.opponents.map((x) => [x.id, x]));
      const links = { ...o.links };
      const excluded = new Set(o.excluded);
      const seen = /* @__PURE__ */ new Set();
      const applied = [];
      let skipped = 0;
      for (const c of changes) {
        if (!c || typeof c.battleId !== "string" || seen.has(c.battleId)) throw new Error("바꿀 전투 목록이 잘못됐어요.");
        seen.add(c.battleId);
        for (const t of [c.target, c.expect]) if (t !== null && typeof t !== "string") throw new Error("상대를 찾지 못했어요.");
        const battle = all.get(c.battleId);
        if (!battle || targetOf(o, c.battleId) !== c.expect) {
          skipped++;
          continue;
        }
        delete links[c.battleId];
        excluded.delete(c.battleId);
        applied.push(c.battleId);
        if (c.target === null) continue;
        if (c.target === EXCLUDED) {
          excluded.add(c.battleId);
          continue;
        }
        const opponent = byId.get(c.target);
        if (!opponent) throw new Error("상대를 찾지 못했어요.");
        if (isAnonymousName(opponent.name)) throw new Error(ANONYMOUS_LINK_MESSAGE);
        if (opponent.seasonId !== battle.seasonId) throw new Error("전투와 같은 시즌의 상대만 연결할 수 있어요.");
        links[c.battleId] = opponent.id;
      }
      const file = applied.length ? await this.commitOpponents({ ...o, links, excluded: [...excluded] }) : o;
      return { file, applied, skipped };
    });
  }
  // ── 상대 기록 금고 (웹 동기화, src/core/vault/engine.ts가 부른다. docs/opponent-vault.md) ──
  /** 금고 동기화용: 지금 상대 기록과 이 기기에 있는 전투 ID */
  vaultSnapshot() {
    return this.exclusive(async () => ({ file: structuredClone(await this.loadOpponents()), battleIds: (await this.loadData()).battles.map((b) => b.id) }));
  }
  /**
   * 금고에서 받은 변경을 한 번에 적용한다 (상대 먼저, 그다음 연결). 계획한 뒤 이 기기에서 바뀐 항목은 건너뛴다(skipped).
   * 연결 없음(null)은 항목이 없는 것과 같게 본다. 아직 이 기기에 없는 전투·상대를 가리키는 연결은 적용하지 않고 parked로 돌려준다.
   * reset이면 상대 기록을 비우고 받은 것으로 채운다
   */
  applyVaultPatch(items, opts = {}) {
    return this.exclusive(async () => {
      const reset = opts.reset === true;
      const cur = reset ? emptyOpponents() : await this.loadOpponents();
      const battles = new Set((await this.loadData()).battles.map((b) => b.id));
      const opponents = new Map(cur.opponents.map((o) => [o.id, o]));
      const links = { ...cur.links };
      const excluded = new Set(cur.excluded);
      const linkOf = (b) => links[b] ?? (excluded.has(b) ? EXCLUDED : null);
      const hashNow = (key) => {
        const id = key.slice(2);
        if (key.startsWith("o:")) {
          const o = opponents.get(id);
          return o ? hashItem(opponentItem(o)) : null;
        }
        const to = linkOf(id);
        return to === null ? null : hashItem({ t: "l", b: id, to });
      };
      const skipped = [];
      const parked = [];
      let changed = reset;
      const ordered = [...items].sort((a, b) => Number(isLinkKey(a.key)) - Number(isLinkKey(b.key)));
      for (const it of ordered) {
        const id = it.key.slice(2);
        const link = isLinkKey(it.key);
        const expect = link && it.expect === hashItem({ t: "l", b: id, to: null }) ? null : it.expect;
        if (!reset && hashNow(it.key) !== expect) {
          skipped.push(it.key);
          continue;
        }
        if (!link) {
          if (it.op === "delete") {
            opponents.delete(id);
            for (const [b, v] of Object.entries(links)) if (v === id) delete links[b];
          } else {
            const d = it.data;
            opponents.set(id, { id, seasonId: d.seasonId, name: d.name, note: d.note, createdAt: d.createdAt });
          }
          changed = true;
          continue;
        }
        const to = it.op === "delete" ? null : it.data.to;
        if (to !== null && (!battles.has(id) || to !== EXCLUDED && !opponents.has(to))) {
          parked.push(it.key);
          continue;
        }
        delete links[id];
        excluded.delete(id);
        if (to === EXCLUDED) excluded.add(id);
        else if (to) links[id] = to;
        changed = true;
      }
      if (changed) await this.commitOpponents({ schema: OPPONENTS_SCHEMA, opponents: [...opponents.values()], links, excluded: [...excluded] });
      return { skipped, parked };
    });
  }
  // ── 전투 기록 ─────────────────────────────────────────
  /** 같은 파일이 이미 저장돼 있으면 그 기록 (가져오기 단계에서 미리 거른다) */
  findFileDuplicate(fileHash) {
    return this.exclusive(async () => (await this.loadData()).battles.find((b) => b.fileHash === fileHash) ?? null);
  }
  /**
   * 저장. 같은 파일은 항상 막고, 같은 내용(역할·승패·학생·딜량)은 force가 아니면 막고 기존 기록을 알려 준다.
   * 중복 검사부터 저장까지 한 덩어리로 처리해서 동시에 두 번 저장돼도 한 건만 들어간다.
   */
  saveBattle(input, imageJpeg, force = false) {
    return this.exclusive(async () => {
      assertNewBattle(input);
      if (imageJpeg !== null) assertBytes(imageJpeg, MAX_JPEG_BYTES, "리포트 이미지");
      const d = await this.draft();
      if (!await this.seasonExists(d, input.seasonId)) throw new Error("시즌을 찾지 못했어요. 시즌 목록을 새로 받아 주세요.");
      const sameFile = d.battles.find((b) => b.fileHash === input.fileHash);
      if (sameFile) return { record: null, duplicate: "file", existing: sameFile };
      const key = contentKey(input);
      if (!force && hasFullDamage(input)) {
        const sameContent = d.battles.find((b) => b.contentKey === key);
        if (sameContent) return { record: null, duplicate: "content", existing: sameContent };
      }
      const id = crypto.randomUUID();
      let image = null;
      if (imageJpeg) {
        image = `battles/${id}.jpg`;
        await this.store.writeFile(image, imageJpeg);
      }
      const record = {
        seasonId: input.seasonId,
        fileHash: input.fileHash,
        panelHash: input.panelHash,
        left: input.left,
        right: input.right,
        id,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        ...input.playedAt ? { playedAt: input.playedAt, ...input.playedAtSource ? { playedAtSource: input.playedAtSource } : {} } : {},
        contentKey: key,
        image
      };
      d.battles.push(record);
      await this.commitData(d);
      await this.ownStudents(sideKeys(record.left));
      return { record, duplicate: null, existing: null };
    });
  }
  /**
   * 원본 이미지가 없는 기록(다른 기기에서 동기화로 받은 기록 등)에 같은 전투의 리포트 이미지를 붙인다.
   * 같은 파일(fileHash)이거나 같은 내용(contentKey)인 기록에만 붙이고, 이미 이미지가 있으면 바꾸지 않는다.
   * 이미지는 기기마다 따로라 서버로 보내지 않는다 (동기화하는 내용은 바뀌지 않는다)
   */
  attachBattleImage(battleId, match, imageJpeg) {
    return this.exclusive(async () => {
      if (typeof battleId !== "string" || typeof match?.fileHash !== "string" || typeof match.contentKey !== "string" || match.contentKey.length > 4e3) {
        throw new Error("형식이 틀렸어요.");
      }
      assertBytes(imageJpeg, MAX_JPEG_BYTES, "리포트 이미지");
      const d = await this.draft();
      const i = d.battles.findIndex((b2) => b2.id === battleId);
      if (i < 0) throw new Error("기록을 찾지 못했어요.");
      const b = d.battles[i];
      if (b.image) return b;
      if (b.fileHash !== match.fileHash && b.contentKey !== match.contentKey) throw new Error("같은 전투의 스크린샷이 아니에요.");
      const image = `battles/${b.id}.jpg`;
      await this.store.writeFile(image, imageJpeg);
      d.battles[i] = { ...b, image };
      await this.commitData(d);
      return d.battles[i];
    });
  }
  updateBattle(next) {
    return this.exclusive(async () => {
      assertRecordEdit(next);
      const d = await this.draft();
      const i = d.battles.findIndex((b) => b.id === next.id);
      if (i < 0) throw new Error("기록을 찾지 못했어요.");
      if (next.seasonId !== d.battles[i].seasonId && !await this.seasonExists(d, next.seasonId)) throw new Error("시즌을 찾지 못했어요.");
      const record = { ...d.battles[i], seasonId: next.seasonId, left: next.left, right: next.right };
      if (next.playedAt !== void 0) {
        delete record.playedAtSource;
        if (next.playedAt) {
          record.playedAt = next.playedAt;
          if (next.playedAtSource) record.playedAtSource = next.playedAtSource;
        } else delete record.playedAt;
      }
      record.contentKey = contentKey(record);
      d.battles[i] = record;
      await this.commitData(d);
      await this.ownStudents(sideKeys(record.left));
      await this.pruneRefs();
      return record;
    });
  }
  deleteBattle(id) {
    return this.exclusive(async () => {
      const d = await this.draft();
      const b = d.battles.find((x) => x.id === id);
      if (!b) return;
      d.battles = d.battles.filter((x) => x.id !== id);
      await this.commitData(d);
      await this.pruneRefs();
      await this.pruneOpponentRefs(d.battles);
      if (b.image) await this.removeQuietly(b.image);
    });
  }
  // ── 학생 명부 ─────────────────────────────────────────
  async loadRoster() {
    if (!this.roster) this.roster = await this.store.readJson(ROSTER, { syncedAt: null, students: [] });
    return this.roster;
  }
  async commitRoster(next) {
    await this.store.writeJson(ROSTER, next);
    this.roster = next;
  }
  getRoster() {
    return this.exclusive(async () => {
      if (!this.refsPruned) {
        this.refsPruned = true;
        await this.pruneRefs().catch(() => void 0);
      }
      return this.loadRoster();
    });
  }
  /**
   * 학생 목록(미러 → SchaleDB 순서)과 아이콘(SchaleDB)을 받아 명부를 갱신한다. 별칭과 기준 이미지는 유지한다.
   * 한 곳이 실패하거나 데이터가 이상하면(학생 수가 너무 적음) 다음 곳으로 넘어간다.
   * 받기마다 시간·크기 상한이 있어 공급처가 멈추거나 변조돼도 다른 작업을 오래 붙잡지 않는다.
   */
  syncRoster(onProgress) {
    return this.exclusive(async () => {
      const prev = await this.loadRoster();
      const sourceErrors = [];
      let students = null;
      let source;
      let outdated = null;
      for (const src of STUDENT_DATA_SOURCES) {
        try {
          const raw = await fetchJson(src.url, { timeoutMs: this.opts.listTimeoutMs, maxBytes: this.opts.listMaxBytes });
          const built = buildRoster(raw, prev.students);
          if (built.length < MIN_STUDENTS) throw new Error(`학생이 ${built.length}명뿐이에요`);
          if (!hasProfileAttributes(raw)) {
            outdated ??= { students: built, source: src.kind };
            sourceErrors.push(`${new URL(src.url).host}: 학생 속성이 없는 옛 데이터`);
            continue;
          }
          students = built;
          source = src.kind;
          break;
        } catch (e) {
          sourceErrors.push(`${new URL(src.url).host}: ${e.message}`);
        }
      }
      if (!students && outdated) ({ students, source } = outdated);
      if (!students) throw new Error(`학생 목록을 받지 못했어요. 인터넷 연결을 확인해 주세요. (${sourceErrors.join(" / ")})`);
      const missing = [];
      for (const s of students) for (const id of s.ids) if (!await this.store.fileExists(iconPath(id))) missing.push(id);
      let done = 0;
      const total = missing.length;
      onProgress(done, total);
      const failures = [];
      const deadline = Date.now() + this.opts.iconBudgetMs;
      const skip = /* @__PURE__ */ new Set();
      const worker = async () => {
        for (let id = missing.shift(); id !== void 0; id = missing.shift()) {
          try {
            if (Date.now() > deadline) throw new Error("시간 초과");
            const bytes = await fetchBytesFirst(studentIconUrls(id), { timeoutMs: this.opts.iconTimeoutMs, maxBytes: this.opts.iconMaxBytes }, { skip, accept: isWebp });
            await this.store.writeFile(iconPath(id), bytes);
          } catch {
            failures.push(id);
          }
          onProgress(++done, total);
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      const next = { syncedAt: (/* @__PURE__ */ new Date()).toISOString(), source, students };
      await this.commitRoster(next);
      if (failures.length) throw new Error(`아이콘 ${failures.length}개를 받지 못했어요. 다시 동기화하면 빠진 것만 받아요.`);
      return next;
    });
  }
  async editStudent(key, edit) {
    const next = structuredClone(await this.loadRoster());
    const s = next.students.find((x) => x.key === key);
    if (!s) throw new Error("학생을 찾지 못했어요.");
    edit(s);
    await this.commitRoster(next);
    return s;
  }
  updateStudent(key, patch) {
    return this.exclusive(() => {
      assertStudentKey(key);
      if (!Array.isArray(patch?.aliases) || patch.aliases.length > 20) throw new Error("별칭은 20개까지 붙일 수 있어요.");
      for (const a of patch.aliases) assertText(a, 30, "별칭");
      return this.loadPresets().then(
        (presets) => this.editStudent(key, (s) => {
          const next = [...new Set(patch.aliases.map((a) => a.trim()).filter(Boolean))];
          const preset = presets?.presets[key] ?? [];
          if (!ownsAliases(s) && next.join("\n") === preset.join("\n")) return;
          s.aliases = next;
          s.aliasesOwn = true;
        })
      );
    });
  }
  /** 이 학생의 별칭을 관리자 프리셋으로 되돌린다 (내 목록을 지우고 다시 프리셋을 따른다) */
  resetStudentAliases(key) {
    return this.exclusive(() => {
      assertStudentKey(key);
      return this.editStudent(key, (s) => {
        s.aliases = [];
        s.aliasesOwn = false;
      });
    });
  }
  /** 받아 둔 별칭 프리셋 */
  getAliasPresets() {
    return this.exclusive(() => this.loadPresets());
  }
  async loadPresets() {
    if (this.presets !== void 0) return this.presets;
    const raw = await this.store.readJson(ALIAS_PRESETS, null);
    try {
      this.presets = raw ? { ...normalizeAliasPresets(raw), fetchedAt: typeof raw.fetchedAt === "string" ? raw.fetchedAt : null } : null;
    } catch {
      this.presets = null;
    }
    return this.presets;
  }
  /** 서버에서 별칭 프리셋을 다시 받는다 (한 번에 하나씩). 실패하면 받아 둔 것과 이유. fresh면 HTTP 캐시를 건너뛴다 */
  refreshAliasPresets(fresh = false) {
    const run = this.presetsRefresh.then(async () => {
      if (!this.opts.seasonsUrl) return { presets: await this.getAliasPresets(), error: null };
      try {
        const url = new URL("aliases", new URL("./", this.opts.seasonsUrl));
        if (fresh) url.searchParams.set("fresh", String(Date.now()));
        const list = normalizeAliasPresets(await fetchJson(url.href, { timeoutMs: 15e3, maxBytes: 1024 * 1024 }));
        return await this.exclusive(async () => {
          const cur = await this.loadPresets();
          if (cur && cur.version === list.version) return { presets: cur, error: null };
          const next = { ...list, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() };
          await this.store.writeJson(ALIAS_PRESETS, next);
          this.presets = next;
          return { presets: next, error: null };
        });
      } catch (e) {
        return { presets: await this.getAliasPresets(), error: `별칭 프리셋을 받지 못했어요: ${e.message}` };
      }
    });
    this.presetsRefresh = run.then(
      () => void 0,
      () => void 0
    );
    return run;
  }
  /**
   * 사용자가 확인한 게임 화면 초상화를 그 학생의 기준 이미지로 추가 (학생당 최근 몇 장만).
   * 쓰기 전에 학생과 출처 기록(그 칸이 정말 그 학생인지)을 확인한다.
   */
  addStudentRef(key, png, source) {
    return this.exclusive(async () => {
      assertStudentKey(key);
      assertBytes(png, MAX_PNG_BYTES, "초상화 이미지");
      assertRefSource(source);
      const roster = await this.loadRoster();
      if (!roster.students.some((s2) => s2.key === key)) throw new Error("학생을 찾지 못했어요.");
      const battle = (await this.loadData()).battles.find((b) => b.id === source.battleId);
      if (battle?.[source.side].slots[source.slot]?.studentKey !== key) throw new Error("기록의 그 칸이 이 학생이 아니에요.");
      const rel = refPath(key, source);
      await this.store.writeFile(rel, png);
      let dropped = [];
      const s = await this.editStudent(key, (st) => {
        const next = [...st.refs.filter((r) => r !== rel), rel];
        dropped = next.slice(0, Math.max(0, next.length - REFS_PER_STUDENT));
        st.refs = next.slice(-REFS_PER_STUDENT);
      });
      for (const old of dropped) await this.removeQuietly(old);
      return s;
    });
  }
  /** 그 학생의 기준 이미지 목록에 있는 것만 지운다 (다른 파일을 지우지 못하게) */
  removeStudentRef(key, rel) {
    return this.exclusive(async () => {
      assertStudentKey(key);
      const roster = await this.loadRoster();
      const student = roster.students.find((s2) => s2.key === key);
      if (!student) throw new Error("학생을 찾지 못했어요.");
      if (!student.refs.includes(rel)) throw new Error("이 학생의 기준 이미지가 아니에요.");
      const s = await this.editStudent(key, (st) => {
        st.refs = st.refs.filter((r) => r !== rel);
      });
      await this.removeQuietly(rel);
      return s;
    });
  }
  /**
   * 출처 기록과 맞지 않는 기준 이미지(기록이 지워졌거나 그 칸의 학생이 바뀜)를 지운다.
   * 지난 변경 내역이 아니라 현재 기록과 비교하므로, 철회 도중 실패해도 다음 정리 때 다시 맞춰진다. (exclusive 안에서만 부른다)
   */
  async pruneRefs() {
    const d = await this.loadData();
    const byId = new Map(d.battles.map((b) => [b.id, b]));
    const valid = (key, rel) => {
      const src = parseRef(rel);
      if (!src) return true;
      return byId.get(src.battleId)?.[src.side].slots[src.slot]?.studentKey === key;
    };
    const roster = await this.loadRoster();
    const doomed = roster.students.flatMap((s) => s.refs.filter((r) => !valid(s.key, r)));
    if (!doomed.length) return;
    const next = structuredClone(roster);
    for (const s of next.students) s.refs = s.refs.filter((r) => valid(s.key, r));
    await this.commitRoster(next);
    for (const rel of doomed) await this.removeQuietly(rel);
  }
  // ── 서버 동기화 ───────────────────────────────────────
  /**
   * 이 데이터 묶음의 ID (data.json). 데스크톱 앱은 동기화 상태를 데이터 폴더 경로와 이 ID에 묶는다:
   * 같은 자리에 다른 데이터를 넣어도 옛 상태로 "지운 기록"을 계산하지 않게. 아직 저장한 적이 없으면 지금 저장해 둔다
   */
  dataId() {
    return this.exclusive(async () => {
      const d = await this.loadData();
      if (!this.dataIdSaved) {
        const raw = await this.store.readJson(DATA, null);
        if (raw?.dataId !== d.dataId) await this.commitData(structuredClone(d));
        this.dataIdSaved = true;
      }
      return d.dataId;
    });
  }
  /** 로그아웃하며 이 기기 기록을 지운 뒤: 저장소에 남은 직전 판·복원 전 보관본도 지운다 */
  purgeLocalHistory() {
    return this.exclusive(async () => {
      await this.store.purgeHistory?.();
    });
  }
  // 동기화 엔진(src/core/sync/engine.ts)이 부른다. 네트워크는 모르고, 로컬 상태를 꺼내 주고 받은 변경을 한 번에 저장한다.
  syncSnapshot() {
    return this.exclusive(async () => {
      const d = await this.loadData();
      const roster = await this.loadRoster();
      const records = [];
      for (const s of d.seasons) records.push({ kind: "season", id: s.id, data: seasonDto(s) });
      for (const b of d.battles) {
        try {
          records.push({ kind: "battle", id: b.id, data: battleDto(b) });
        } catch {
        }
      }
      for (const s of roster.students) if (ownsAliases(s)) records.push({ kind: "alias", id: s.key, data: normalizeAlias({ aliases: s.aliases }) });
      records.push({ kind: "settings", id: SETTINGS_ID, data: normalizeSettings(await this.getSettings()) });
      for (const s of (await this.loadSquads()).squads) records.push({ kind: "squad", id: s.id, data: squadDto(s) });
      const bond = await this.loadBondLog();
      for (const d2 of bond.days) records.push({ kind: "bondDay", id: d2.date, data: bondDayDto(d2) });
      for (const g of bond.gifts) records.push({ kind: "gift", id: g.id, data: giftDto(g) });
      return { records, studentKeys: roster.students.map((s) => s.key), seasonIds: [...d.seasons.map((s) => s.id), ...await this.officialIds()] };
    });
  }
  /**
   * 원격 변경을 한 번에 적용한다 (기록은 한 번 저장). reset이면 이 기기의 기록·별칭을 비우고 받은 것으로 채운다(다른 계정으로 바꿀 때).
   * 시즌이 하나도 남지 않으면 기본 시즌을 만든다. 적용 뒤 기준 이미지를 정리하고, 지운 전투의 리포트 이미지를 지운다.
   */
  applySyncPatch(items, opts = {}) {
    return this.exclusive(async () => {
      const d = await this.draft();
      const roster = structuredClone(await this.loadRoster());
      let settings = await this.getSettings();
      const removedImages = [];
      const removedSeasons = /* @__PURE__ */ new Set();
      const reset = opts.reset === true;
      let dataChanged = reset;
      let rosterChanged = reset;
      let settingsChanged = false;
      let squads = reset ? emptySquads() : structuredClone(await this.loadSquads());
      let squadsChanged = reset;
      let bond = reset ? emptyBondLog() : structuredClone(await this.loadBondLog());
      let bondChanged = reset;
      if (reset) {
        for (const b of d.battles) if (b.image) removedImages.push(b.image);
        d.seasons = [];
        d.battles = [];
        this.opponents = emptyOpponents();
        await this.store.removeFile(OPPONENTS);
        settings = { ...settings, owned: null, favorites: null };
        settingsChanged = true;
        for (const s of roster.students) {
          s.aliases = [];
          s.aliasesOwn = false;
        }
      }
      const localHash = (kind, id) => {
        if (kind === "season") {
          const s = d.seasons.find((x) => x.id === id);
          return s ? hashDto(seasonDto(s)) : null;
        }
        if (kind === "battle") {
          const b = d.battles.find((x) => x.id === id);
          if (!b) return null;
          try {
            return hashDto(battleDto(b));
          } catch {
            return "invalid";
          }
        }
        if (kind === "alias") {
          const s = roster.students.find((x) => x.key === id);
          return s && ownsAliases(s) ? hashDto(normalizeAlias({ aliases: s.aliases })) : null;
        }
        if (kind === "squad") {
          const s = squads.squads.find((x) => x.id === id);
          return s ? hashDto(squadDto(s)) : null;
        }
        if (kind === "bondDay") {
          const d2 = bond.days.find((x) => x.date === id);
          return d2 ? hashDto(bondDayDto(d2)) : null;
        }
        if (kind === "gift") {
          const g = bond.gifts.find((x) => x.id === id);
          return g ? hashDto(giftDto(g)) : null;
        }
        return hashDto(normalizeSettings(settings));
      };
      const skipped = [];
      const unknownAliases = [];
      const ordered = [...items].sort((a, b) => (PATCH_ORDER[`${a.kind}:${a.op}`] ?? 9) - (PATCH_ORDER[`${b.kind}:${b.op}`] ?? 9));
      for (const it of ordered) {
        const key = recordKey(it.kind, it.id);
        if (it.kind === "alias" && !roster.students.some((s) => s.key === it.id)) {
          if (it.op === "upsert") unknownAliases.push(it.id);
          continue;
        }
        if (!reset && it.kind !== "bondDay" && localHash(it.kind, it.id) !== it.expect) {
          skipped.push(key);
          continue;
        }
        if (it.kind === "season") {
          dataChanged = true;
          if (it.op === "delete") {
            removedSeasons.add(it.id);
            d.seasons = d.seasons.filter((s) => s.id !== it.id);
            for (const b of d.battles) if (b.seasonId === it.id && b.image) removedImages.push(b.image);
            d.battles = d.battles.filter((b) => b.seasonId !== it.id);
          } else {
            const dto = it.data;
            const s = d.seasons.find((x) => x.id === it.id);
            if (s) Object.assign(s, dto);
            else d.seasons.push({ id: it.id, ...dto });
          }
        } else if (it.kind === "battle") {
          dataChanged = true;
          const i = d.battles.findIndex((x) => x.id === it.id);
          if (it.op === "delete") {
            if (i >= 0) {
              if (d.battles[i].image) removedImages.push(d.battles[i].image);
              d.battles.splice(i, 1);
            }
          } else {
            const dto = it.data;
            const record = { id: it.id, ...dto, contentKey: contentKey(dto), image: i >= 0 ? d.battles[i].image : null };
            if (i >= 0) d.battles[i] = record;
            else d.battles.push(record);
          }
        } else if (it.kind === "alias") {
          rosterChanged = true;
          const s = roster.students.find((x) => x.key === it.id);
          s.aliases = it.op === "delete" ? [] : [...it.data.aliases];
          s.aliasesOwn = it.op !== "delete";
        } else if (it.kind === "settings" && it.op === "upsert") {
          settings = { ...it.data };
          settingsChanged = true;
        } else if (it.kind === "squad") {
          squadsChanged = true;
          const rest = squads.squads.filter((s) => s.id !== it.id);
          squads = { ...squads, squads: it.op === "delete" ? rest : [...rest, { id: it.id, ...it.data }] };
        } else if (it.kind === "bondDay") {
          bondChanged = true;
          const rest = bond.days.filter((d2) => d2.date !== it.id);
          if (it.op === "delete") bond = { ...bond, days: rest };
          else {
            const got = normalizeBondDay(it.data, it.id);
            const cur = bond.days.find((d2) => d2.date === it.id);
            bond = { ...bond, days: [...rest, cur ? mergeBondDay(cur, got) : got] };
          }
        } else if (it.kind === "gift") {
          bondChanged = true;
          const rest = bond.gifts.filter((g) => g.id !== it.id);
          bond = { ...bond, gifts: it.op === "delete" ? rest : [...rest, normalizeBondGift(it.data, it.id)] };
        }
      }
      d.seasons.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (dataChanged) {
        await this.commitData(d);
        await this.pruneOpponentRefs(d.battles, removedSeasons);
      }
      if (rosterChanged) await this.commitRoster(roster);
      if (settingsChanged) await this.store.writeJson(SETTINGS, settings);
      if (squadsChanged) {
        await this.commitSquads(squads);
      }
      if (bondChanged) await this.commitBondLog(bond);
      await this.pruneRefs();
      for (const rel of removedImages) await this.removeQuietly(rel);
      return { skipped, unknownAliases };
    });
  }
  // ── 설정 ─────────────────────────────────────────────
  async getSettings() {
    const stored = await this.store.readJson(SETTINGS, {});
    return { ...DEFAULT_SETTINGS, ...stored, theme: normalizeTheme(stored.theme) };
  }
  saveSettings(next) {
    return this.exclusive(async () => {
      assertSettings(next);
      const merged = { ...DEFAULT_SETTINGS, ...next, theme: normalizeTheme(next.theme) };
      await this.store.writeJson(SETTINGS, merged);
      return merged;
    });
  }
  /**
   * 내 기록 전체에서 내 편(왼쪽)으로 쓴 학생을 보유 학생에 더한다 (이 기능 전의 기록, 다른 기기에서 받은 기록).
   * 바뀌었으면 새 설정, 그대로면 null
   */
  /**
   * 보유 학생·즐겨찾기를 켜고 끈다: 저장된 설정에 이 학생들만 더하고 뺀다.
   * 읽고 바꾸고 쓰기를 한 번에 해서, 다른 칸(보유·즐겨찾기)이나 그사이 복원·동기화로 바뀐 값을 덮지 않는다
   */
  updateStudentKeys(field, on, off) {
    return this.exclusive(async () => {
      assertKeyToggle(field, on, off);
      const settings = await this.getSettings();
      const keys = new Set(settings[field] ?? []);
      for (const k of off) keys.delete(k);
      for (const k of on) keys.add(k);
      const next = { ...settings, [field]: [...keys].sort() };
      assertSettings(next);
      await this.store.writeJson(SETTINGS, next);
      return next;
    });
  }
  ownUsedStudents() {
    return this.exclusive(async () => {
      const d = await this.loadData();
      return this.ownStudents(d.battles.flatMap((b) => sideKeys(b.left)));
    });
  }
  /**
   * 전술대항전에는 가진 학생만 낼 수 있으므로, 내 편으로 나온 학생은 보유 학생으로 친다 (빼지는 않는다).
   * exclusive 안에서 부른다. 설정이 이상하면 전투 저장을 막지 않고 건너뛴다
   */
  async ownStudents(keys) {
    const settings = await this.getSettings();
    const owned = new Set(settings.owned ?? []);
    const before = owned.size;
    for (const k of keys) owned.add(k);
    if (owned.size === before || owned.size > OWNED_MAX) return null;
    const next = { ...settings, owned: [...owned].sort() };
    try {
      assertSettings(next);
    } catch {
      return null;
    }
    await this.store.writeJson(SETTINGS, next);
    return next;
  }
  // ── 백업 ─────────────────────────────────────────────
  /** 기록·명부·설정·아이콘·기준 이미지·리포트 이미지를 ZIP 하나로 */
  exportBackup(appVersion) {
    return this.exclusive(async () => {
      const d = await this.loadData();
      if (!await this.store.fileExists(DATA)) await this.commitData(structuredClone(d));
      await this.loadOpponents().catch(() => void 0);
      const files = /* @__PURE__ */ new Map();
      for (const rel of await this.store.listFiles()) {
        if (!isBackupPath(rel)) continue;
        const data = await this.store.readFile(rel);
        if (data) files.set(rel, data);
      }
      return buildBackup(files, appVersion);
    });
  }
  /** 백업으로 지금 데이터를 통째로 바꾼다. 검증에 실패하면 아무것도 바꾸지 않는다 */
  importBackup(bytes) {
    return this.exclusive(async () => {
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error("백업 파일이 비어 있어요.");
      const { files, battles } = await readBackup(bytes);
      const presets = await this.loadPresets();
      try {
        const previousSavedTo = await this.store.replaceAll(files);
        if (presets) await this.store.writeJson(ALIAS_PRESETS, presets).catch(() => void 0);
        return { battles, previousSavedTo };
      } finally {
        this.data = null;
        this.roster = null;
        this.official = void 0;
        this.opponents = void 0;
        this.squads = void 0;
        this.bondLog = void 0;
        this.dataIdSaved = false;
        this.refsPruned = false;
      }
    });
  }
}
const OCR_LANGS = ["eng", "jpn", "chi_sim", "chi_tra"];
// 中文/英文与日文分组识别：混在一个模型里时拉丁模型会把日文片假名认错，按置信度取较好结果
const OCR_GROUPS = { cjkEng: "chi_sim+chi_tra+eng", jpn: "jpn" };
const workers = /* @__PURE__ */ new Map();
function getWorker(lang, langPath) {
  let w = workers.get(lang);
  if (!w) {
    w = (async () => {
      const worker = await tesseract_js.createWorker(lang, 1, { langPath, cacheMethod: "none", gzip: true });
      await worker.setParameters({ tessedit_pageseg_mode: tesseract_js.PSM.SINGLE_LINE });
      return worker;
    })();
    w.catch(() => workers.delete(lang));
    workers.set(lang, w);
  }
  return w;
}
async function read(lang, png, langPath) {
  try {
    const w = await getWorker(lang, langPath);
    const { data } = await w.recognize(Buffer.from(png));
    const text2 = data.text.replace(/\s+/g, " ").trim();
    return text2 ? { text: text2, confidence: data.confidence } : null;
  } catch {
    return null;
  }
}
async function readBest(png, langPaths) {
  const [cjkEng, jpn] = await Promise.all([
    read(OCR_GROUPS.cjkEng, png, langPaths.cjkEng),
    read(OCR_GROUPS.jpn, png, langPaths.jpn ?? langPaths.cjkEng)
  ]);
  if (!cjkEng) return jpn;
  if (!jpn) return cjkEng;
  return jpn.confidence > cjkEng.confidence ? jpn : cjkEng;
}
async function ocrLine(png, langPath) {
  const r = await readBest(png, { cjkEng: langPath, jpn: langPath });
  return r ? r.text.replace(/\s+/g, "") || null : null;
}
async function ocrNickname(png, langPaths) {
  const mixed = await readBest(png, langPaths);
  return { mixed, kor: null };
}
async function disposeOcr() {
  const all = [...workers.values()];
  workers.clear();
  await Promise.all(all.map(async (w) => (await w).terminate().catch(() => void 0)));
}
const CH = {
  getInfo: "app:getInfo",
  getSettings: "settings:get",
  saveSettings: "settings:save",
  getRoster: "roster:get",
  syncRoster: "roster:sync",
  rosterProgress: "roster:progress",
  updateStudent: "roster:updateStudent",
  addStudentRef: "roster:addRef",
  removeStudentRef: "roster:removeRef",
  getData: "data:get",
  createSeason: "season:create",
  renameSeason: "season:rename",
  deleteSeason: "season:delete",
  getOfficialSeasons: "season:official",
  refreshOfficialSeasons: "season:refreshOfficial",
  ensureScratchSeason: "season:scratch",
  moveSeasonBattles: "season:move",
  getSharedStats: "stats:shared",
  getStudentSkills: "student:skills",
  ensureSkillIcons: "student:skillIcons",
  getStudentBond: "student:bond",
  getStudentBirthdays: "student:birthdays",
  ensurePortraits: "student:portraits",
  getDuty: "duty:get",
  saveDuty: "duty:save",
  getBondLog: "bond:get",
  grantBond: "bond:grant",
  getSquads: "squads:get",
  saveSquad: "squads:save",
  deleteSquad: "squads:delete",
  getOpponents: "opponents:get",
  saveOpponent: "opponents:save",
  deleteOpponent: "opponents:delete",
  mergeOpponents: "opponents:merge",
  linkBattle: "opponents:link",
  linkBattles: "opponents:linkMany",
  applyLinks: "opponents:apply",
  getAliasPresets: "alias:presets",
  refreshAliasPresets: "alias:refreshPresets",
  resetStudentAliases: "student:resetAliases",
  findFileDuplicate: "battle:findFileDuplicate",
  saveBattle: "battle:save",
  attachBattleImage: "battle:attachImage",
  updateBattle: "battle:update",
  deleteBattle: "battle:delete",
  ownUsedStudents: "settings:ownUsed",
  updateStudentKeys: "settings:studentKeys",
  exportBackup: "backup:export",
  importBackup: "backup:import",
  ocrLine: "ocr:line",
  ocrNickname: "ocr:nickname",
  openDataFolder: "app:openDataFolder",
  cloudRequest: "cloud:request",
  cloudLogin: "cloud:login",
  cloudCancelLogin: "cloud:cancelLogin",
  cloudClear: "cloud:clear",
  syncSnapshot: "sync:snapshot",
  syncApply: "sync:apply",
  vaultSnapshot: "vault:snapshot",
  vaultApply: "vault:apply",
  syncPurge: "sync:purge"
};
const TIMEOUT_MS = 3e4;
const MAX_BODY = 32 * 1024 * 1024;
const HEADERS = /* @__PURE__ */ new Set(["content-type", "x-csrf-token", "x-ba-client"]);
const METHODS = /* @__PURE__ */ new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const LOGIN_TIMEOUT_MS = 10 * 6e4;
const PAGE_TEXT = {
  ok: "로그인했어요. 이 탭을 닫고 BA Plana Report 앱으로 돌아가 주세요.",
  cancelled: "로그인을 취소했어요. 이 탭을 닫아 주세요.",
  error: "로그인을 마치지 못했어요. 이 탭을 닫고 앱에서 다시 시도해 주세요.",
  unavailable: "아직 서버 로그인이 준비되지 않았어요. 이 탭을 닫아 주세요."
};
const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};
function page(res, outcome) {
  res.writeHead(200, PAGE_HEADERS);
  res.end(
    `<!doctype html><html lang="ko"><meta charset="utf-8"><title>BA Plana Report</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#1e293b;background:#f8fafc"><p style="font-size:16px;max-width:28em;text-align:center;line-height:1.6">${PAGE_TEXT[outcome]}</p></body></html>`
  );
}
function createCloudMain(siteUrl, opts) {
  const site = new URL(siteUrl);
  let attempt = null;
  const ses = () => electron.session.fromPartition(opts.partition);
  function request(path, init) {
    if (typeof path !== "string" || !path.startsWith("/api/") || path.length > 2048) throw new Error("허용되지 않은 요청이에요.");
    const url = new URL(path, site);
    if (url.origin !== site.origin || !url.pathname.startsWith("/api/")) throw new Error("허용되지 않은 요청이에요.");
    const method = String(init?.method ?? "GET").toUpperCase();
    if (!METHODS.has(method)) throw new Error("허용되지 않은 요청이에요.");
    const body = init?.body ?? null;
    if (body !== null && (typeof body !== "string" || body.length > MAX_BODY)) throw new Error("요청이 너무 커요.");
    return new Promise((resolve, reject) => {
      const req = electron.net.request({ method, url: url.href, session: ses(), credentials: "include", origin: site.origin, redirect: "error", cache: "no-store" });
      for (const [k, v] of Object.entries(init?.headers ?? {})) {
        if (HEADERS.has(k.toLowerCase()) && typeof v === "string" && v.length <= 512) req.setHeader(k, v);
      }
      const timer = setTimeout(() => {
        req.abort();
        reject(new Error("서버 응답이 없어요."));
      }, TIMEOUT_MS);
      req.on("response", (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (c) => {
          size += c.length;
          if (size > MAX_BODY) {
            clearTimeout(timer);
            req.abort();
            reject(new Error("서버 응답이 너무 커요."));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          clearTimeout(timer);
          const ct = res.headers["content-type"];
          resolve({ status: res.statusCode, contentType: (Array.isArray(ct) ? ct[0] : ct) ?? "", body: new Uint8Array(Buffer.concat(chunks)) });
        });
        res.on("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
      });
      req.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      if (body !== null) req.write(body);
      req.end();
    });
  }
  async function exchange(code, verifier) {
    try {
      const r = await request("/api/auth/app-exchange", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, verifier }) });
      return r.status === 200 ? "ok" : "error";
    } catch {
      const me = await request("/api/me", {}).catch(() => null);
      return me?.status === 200 ? "ok" : "error";
    }
  }
  function login() {
    if (attempt && !attempt.cancel()) return attempt.run;
    const verifier = node_crypto.randomBytes(32).toString("base64url");
    const challenge = node_crypto.createHash("sha256").update(verifier).digest("base64url");
    const state = node_crypto.randomBytes(24).toString("base64url");
    let finish = () => void 0;
    let exchanging = false;
    const run = new Promise((resolve) => {
      let done = false;
      const server = node_http.createServer((req, res) => {
        let u;
        try {
          u = new URL(req.url ?? "/", "http://127.0.0.1");
        } catch {
          res.writeHead(400, PAGE_HEADERS);
          res.end();
          return;
        }
        if (done || exchanging || req.method !== "GET" || u.pathname !== "/callback" || u.searchParams.get("state") !== state) {
          res.writeHead(404, PAGE_HEADERS);
          res.end();
          return;
        }
        const code = u.searchParams.get("code");
        if (code) {
          exchanging = true;
          clearTimeout(timer);
          void exchange(code, verifier).then((o2) => {
            page(res, o2);
            finish(o2, true);
          });
          return;
        }
        const err = u.searchParams.get("error");
        const o = err === "cancelled" || err === "unavailable" ? err : "error";
        page(res, o);
        finish(o);
      });
      const timer = setTimeout(() => finish("cancelled"), LOGIN_TIMEOUT_MS);
      finish = (o, force = false) => {
        if (done || exchanging && !force) return;
        done = true;
        clearTimeout(timer);
        if (attempt?.run === run) attempt = null;
        server.close();
        setTimeout(() => server.closeAllConnections(), 1e3);
        resolve(o);
      };
      server.on("error", () => finish("error"));
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          finish("error");
          return;
        }
        const url = new URL(opts.loginPath ?? "/api/auth/app-login", site);
        url.searchParams.set("port", String(addr.port));
        url.searchParams.set("challenge", challenge);
        url.searchParams.set("state", state);
        (opts.open ?? ((u) => electron.shell.openExternal(u)))(url.href).catch(() => finish("error"));
      });
    });
    attempt = {
      run,
      cancel: () => {
        if (exchanging) return false;
        finish("cancelled");
        return true;
      }
    };
    return run;
  }
  function cancelLogin() {
    attempt?.cancel();
  }
  async function clear() {
    await ses().clearStorageData();
    await ses().clearCache();
  }
  return { request, login, cancelLogin, clear };
}
electron.protocol.registerSchemesAsPrivileged([
  { scheme: "badata", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);
const paths = resolveDataPaths();
const testRoot = testDataRoot();
if (testRoot) electron.app.setPath("userData", node_path.join(testRoot, "profile"));
const store = new DataStore(paths.primary, paths.mirror);
const testSite = !electron.app.isPackaged ? process.env.BA_TEST_SITE_URL : void 0;
const service = new AppService(store, { seasonsUrl: testSite ? new URL("/api/seasons", testSite).href : OFFICIAL_SEASONS_URL });
const testLoginPath = testSite ? process.env.BA_TEST_LOGIN_PATH : void 0;
const testLoginOpen = (u) => process.env.BA_TEST_LOGIN_HOLD === "1" ? Promise.resolve() : fetch(u).then(() => void 0);
const cloud = createCloudMain(testSite ?? SITE_URL, {
  // 개발 빌드는 배포된 앱과 같은 프로필 폴더를 쓰므로 로그인 세션 이름을 따로 둔다 (로그아웃이 실제 앱 세션을 지우지 않게)
  partition: electron.app.isPackaged ? "persist:plana-account" : "persist:plana-account-dev",
  loginPath: testLoginPath,
  open: testLoginPath ? testLoginOpen : void 0
});
const rendererUrl = !electron.app.isPackaged && process.env.ELECTRON_RENDERER_URL ? process.env.ELECTRON_RENDERER_URL : node_url.pathToFileURL(node_path.join(__dirname, "../renderer/index.html")).toString();
const ocrLangPaths = electron.app.isPackaged ? { cjkEng: node_path.join(process.resourcesPath, "ocr"), jpn: node_path.join(process.resourcesPath, "ocr") } : (() => {
  const both = node_path.join(electron.app.getPath("temp"), "ba-plana-report-ocr");
  node_fs.mkdirSync(both, { recursive: true });
  for (const lang of OCR_LANGS) {
    const src = node_path.join(electron.app.getAppPath(), `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int`);
    node_fs.copyFileSync(node_path.join(src, `${lang}.traineddata.gz`), node_path.join(both, `${lang}.traineddata.gz`));
  }
  return { cjkEng: both, jpn: both };
})();
let mainWindow = null;
function isRendererUrl(url) {
  try {
    const want = new URL(rendererUrl);
    const got = new URL(url);
    if (want.protocol !== "file:") return got.origin === want.origin;
    if (got.protocol !== "file:") return false;
    const norm = (u) => {
      const p = node_path.resolve(node_url.fileURLToPath(u));
      return process.platform === "win32" ? p.toLowerCase() : p;
    };
    return norm(got) === norm(want);
  } catch {
    return false;
  }
}
function trusted(event) {
  const frame = event.senderFrame;
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents || !frame) return false;
  const main = event.sender.mainFrame;
  if (frame.processId !== main.processId || frame.routingId !== main.routingId) return false;
  return isRendererUrl(frame.url);
}
function handle(channel, fn) {
  electron.ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) return { ok: false, error: "허용되지 않은 요청이에요." };
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
function registerIpc(win) {
  handle(CH.getInfo, async () => ({
    version: electron.app.getVersion(),
    platform: "electron",
    paths: { primary: store.primary, mirror: store.mirror, portable: paths.portable },
    mirror: { ...store.status },
    primaryWritable: store.primaryWritable,
    webStorage: null,
    dataId: await service.dataId()
  }));
  handle(CH.getSettings, () => service.getSettings());
  handle(CH.saveSettings, async (next) => {
    const saved = await service.saveSettings(next);
    electron.nativeTheme.themeSource = saved.theme.mode;
    return saved;
  });
  handle(CH.getRoster, () => service.getRoster());
  handle(
    CH.syncRoster,
    () => service.syncRoster((done, total) => {
      if (!win.isDestroyed()) win.webContents.send(CH.rosterProgress, done, total);
    })
  );
  handle(CH.updateStudent, (key, aliases) => service.updateStudent(key, { aliases }));
  handle(CH.addStudentRef, (key, png, source) => service.addStudentRef(key, png, source));
  handle(CH.removeStudentRef, (key, rel) => service.removeStudentRef(key, rel));
  handle(CH.getData, () => service.getData());
  handle(CH.createSeason, (name) => service.createSeason(name));
  handle(CH.renameSeason, (id, name) => service.renameSeason(id, name));
  handle(CH.deleteSeason, (id) => service.deleteSeason(id));
  handle(CH.getOfficialSeasons, () => service.getOfficialSeasons());
  handle(CH.refreshOfficialSeasons, (fresh) => service.refreshOfficialSeasons(fresh === true));
  handle(CH.ensureScratchSeason, () => service.ensureScratchSeason());
  handle(CH.moveSeasonBattles, (from, to) => {
    assertText(from, 64, "시즌");
    assertText(to, 64, "시즌");
    return service.moveSeasonBattles(from, to);
  });
  handle(CH.getSharedStats, (seasonId, fresh) => service.fetchSharedStats(seasonId, fresh === true));
  handle(CH.getStudentSkills, (ids) => service.getStudentSkills(ids));
  handle(CH.ensureSkillIcons, (names) => service.ensureSkillIcons(names));
  handle(CH.getStudentBond, (ids) => service.getStudentBond(ids));
  handle(CH.getStudentBirthdays, () => service.getStudentBirthdays());
  handle(CH.ensurePortraits, (ids) => service.ensurePortraits(ids));
  handle(CH.getDuty, () => service.getDuty());
  handle(CH.saveDuty, (patch) => service.saveDuty(patch));
  handle(CH.getBondLog, () => service.getBondLog());
  handle(CH.grantBond, (g) => service.grantBond(g));
  handle(CH.getSquads, () => service.getSquads());
  handle(CH.saveSquad, (input) => service.saveSquad(input));
  handle(CH.deleteSquad, (id) => service.deleteSquad(id));
  handle(CH.getOpponents, () => service.getOpponents());
  handle(CH.saveOpponent, (input) => service.saveOpponent(input));
  handle(CH.deleteOpponent, (id) => service.deleteOpponent(id));
  handle(CH.mergeOpponents, (fromId, intoId) => service.mergeOpponents(fromId, intoId));
  handle(CH.linkBattle, (battleId, target) => service.linkBattle(battleId, target));
  handle(CH.linkBattles, (battleIds, target) => service.linkBattles(battleIds, target));
  handle(CH.applyLinks, (changes) => service.applyLinks(changes));
  handle(CH.getAliasPresets, () => service.getAliasPresets());
  handle(CH.refreshAliasPresets, (fresh) => service.refreshAliasPresets(fresh === true));
  handle(CH.resetStudentAliases, (key) => service.resetStudentAliases(key));
  handle(CH.findFileDuplicate, (fileHash) => service.findFileDuplicate(fileHash));
  handle(CH.saveBattle, (input, image, force) => service.saveBattle(input, image, force === true));
  handle(CH.attachBattleImage, (battleId, match, image) => service.attachBattleImage(battleId, match, image));
  handle(CH.updateBattle, (record) => service.updateBattle(record));
  handle(CH.ownUsedStudents, () => service.ownUsedStudents());
  handle(CH.updateStudentKeys, (field, on, off) => service.updateStudentKeys(field, on, off));
  handle(CH.deleteBattle, (id) => service.deleteBattle(id));
  handle(CH.exportBackup, () => service.exportBackup(electron.app.getVersion()));
  handle(CH.importBackup, (zip) => {
    assertBytes(zip, MAX_BACKUP_BYTES, "백업 파일");
    return service.importBackup(zip);
  });
  handle(CH.ocrLine, (png) => {
    assertBytes(png, 2 * 1024 * 1024, "이름 이미지");
    return ocrLine(png, ocrLangPaths.cjkEng);
  });
  handle(CH.ocrNickname, (png) => {
    assertBytes(png, 2 * 1024 * 1024, "닉네임 이미지");
    return ocrNickname(png, ocrLangPaths);
  });
  handle(CH.cloudRequest, (path, init) => cloud.request(path, init));
  handle(CH.cloudLogin, () => cloud.login());
  handle(CH.cloudCancelLogin, () => cloud.cancelLogin());
  handle(CH.cloudClear, () => cloud.clear());
  handle(CH.syncSnapshot, () => service.syncSnapshot());
  handle(CH.syncApply, (items, opts) => service.applySyncPatch(normalizeSyncPatch(items), { reset: opts?.reset === true }));
  handle(CH.vaultSnapshot, () => service.vaultSnapshot());
  handle(CH.vaultApply, (items, opts) => service.applyVaultPatch(normalizeVaultPatch(items), { reset: opts?.reset === true }));
  handle(CH.syncPurge, () => service.purgeLocalHistory());
  handle(CH.openDataFolder, async (which) => {
    const err = await electron.shell.openPath(which === "mirror" ? store.mirror : store.primary);
    if (err) throw new Error(err);
  });
}
function createWindow() {
  const win = new electron.BrowserWindow({
    // 첫 화면이 그려지기 전 잠깐 보이는 바탕색도 테마에 맞춘다
    backgroundColor: electron.nativeTheme.shouldUseDarkColors ? "#0b1220" : "#F8FAFC",
    width: 1360,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: "BA Plana Report",
    autoHideMenuBar: true,
    // 패키징된 exe는 실행 파일 아이콘을 쓴다. 개발 중에만 직접 지정
    ...electron.app.isPackaged ? {} : { icon: node_path.join(electron.app.getAppPath(), "build/icon.png") },
    webPreferences: {
      preload: node_path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (EXTERNAL_LINKS.includes(url)) void electron.shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("app-command", (_e, cmd) => {
    const h = win.webContents.navigationHistory;
    if (cmd === "browser-backward" && h.canGoBack()) h.goBack();
    if (cmd === "browser-forward" && h.canGoForward()) h.goForward();
  });
  if (!electron.app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(node_path.join(__dirname, "../renderer/index.html"));
  }
  return win;
}
const gotLock = electron.app.requestSingleInstanceLock();
if (!gotLock) {
  electron.app.quit();
} else {
  electron.app.whenReady().then(async () => {
    if (electron.app.isPackaged) electron.Menu.setApplicationMenu(null);
    await migrateLegacyMirror(paths).catch(() => null);
    await store.init();
    electron.nativeTheme.themeSource = (await service.getSettings()).theme.mode;
    electron.protocol.handle("badata", async (req) => {
      const rel = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ""));
      if (!isImagePath(rel)) return new Response("forbidden", { status: 403 });
      const bytes = await store.readFile(rel).catch(() => null);
      if (!bytes) return new Response("not found", { status: 404 });
      return new Response(bytes, {
        headers: { "Content-Type": contentTypeOf(rel), "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }
      });
    });
    const win = createWindow();
    mainWindow = win;
    registerIpc(win);
    electron.app.on("second-instance", () => {
      if (win.isMinimized()) win.restore();
      win.focus();
    });
  });
  electron.app.on("window-all-closed", () => {
    void disposeOcr().finally(() => electron.app.quit());
  });
}
