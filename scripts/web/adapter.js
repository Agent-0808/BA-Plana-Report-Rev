// 纯前端适配层：复用桌面版主进程的核心业务逻辑（DataStore / AppService），
// 把磁盘 IO 换成 IndexedDB 虚拟文件系统，把云端同步替换为恒定的“服务不可用”桩。
import main from "virtual:app-main";
import * as vfs from "./vfs.js";

const { DataStore, AppService, ocrLine, ocrNickname, assertBytes, assertText, MAX_BACKUP_BYTES } = main;

const VERSION = __APP_VERSION__;
const VFS_ROOT = "/ba-data";
const CLOUD_OFF = "서버 동기화를 사용할 수 없어요.";
const rootBase = window.__BA_ROOT_BASE__ ?? new URL("./", document.baseURI).href;
const OCR_DIR = new URL("ocr", rootBase).href.replace(/\/$/, "");

const listeners = new Map();
function emit(name, ...args) {
  for (const cb of listeners.get(name) ?? []) cb(...args);
}

async function webStorageInfo() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    const persisted = await navigator.storage?.persisted?.();
    return { usageBytes: estimate?.usage ?? 0, quotaBytes: estimate?.quota ?? 0, persisted: !!persisted };
  } catch {
    return { usageBytes: 0, quotaBytes: 0, persisted: false };
  }
}

async function loadManifest() {
  try {
    const res = await fetch(new URL("vfs-manifest.json", rootBase));
    if (!res.ok) return new Set();
    const list = await res.json();
    return new Set(Array.isArray(list) ? list : []);
  } catch {
    return new Set();
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const changed = new Promise((resolve) => {
      navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
    });
    await navigator.serviceWorker.register(new URL("sw.js", rootBase).href, { scope: rootBase });
    await navigator.serviceWorker.ready;
    // 首次加载时等 SW 接管页面，保证后续 ./vfs/* 图片请求能被拦截
    if (!navigator.serviceWorker.controller) {
      await Promise.race([changed, new Promise((resolve) => setTimeout(resolve, 3000))]);
    }
  } catch (e) {
    console.warn("service worker registration failed:", e);
  }
}

let store = null;
let service = null;
let manifest = new Set();

async function init() {
  await Promise.all([vfs.init(), registerServiceWorker(), loadManifest().then((m) => { manifest = m; })]);
  store = new DataStore(VFS_ROOT, VFS_ROOT);
  // 浏览器端只有单一虚拟存储，不做主目录/镜像双写
  store.mirrorSafely = async () => {};
  await store.init();
  const vfsFileExists = store.fileExists.bind(store);
  // 构建期打包在 ./data 下的只读资源（如 portraits）视作已存在，避免重复复制进 IndexedDB
  store.fileExists = async (rel) => (await vfsFileExists(rel)) || manifest.has(rel);
  service = new AppService(store, { seasonsUrl: "" });
}

const readyPromise = init();
readyPromise.catch(() => {});

function call(fn) {
  return (...args) => readyPromise.then(() => fn(...args));
}

const api = {
  getInfo: call(async () => ({
    version: VERSION,
    platform: "web",
    paths: null,
    mirror: { ...store.status },
    primaryWritable: true,
    webStorage: await webStorageInfo(),
    dataId: await service.dataId(),
  })),
  getSettings: call(() => service.getSettings()),
  saveSettings: call((next) => service.saveSettings(next)),
  getRoster: call(() => service.getRoster()),
  syncRoster: call(() => service.syncRoster((done, total) => emit("rosterProgress", done, total))),
  onRosterProgress(cb) {
    const set = listeners.get("rosterProgress") ?? new Set();
    set.add(cb);
    listeners.set("rosterProgress", set);
    return () => set.delete(cb);
  },
  updateStudent: call((key, aliases) => service.updateStudent(key, { aliases })),
  addStudentRef: call((key, png, source) => service.addStudentRef(key, png, source)),
  removeStudentRef: call((key, rel) => service.removeStudentRef(key, rel)),
  getData: call(() => service.getData()),
  createSeason: call((name) => service.createSeason(name)),
  renameSeason: call((id, name) => service.renameSeason(id, name)),
  deleteSeason: call((id) => service.deleteSeason(id)),
  getOfficialSeasons: call(() => service.getOfficialSeasons()),
  refreshOfficialSeasons: call((fresh) => service.refreshOfficialSeasons(fresh === true)),
  ensureScratchSeason: call(() => service.ensureScratchSeason()),
  moveSeasonBattles: call((from, to) => {
    assertText(from, 64, "시즌");
    assertText(to, 64, "시즌");
    return service.moveSeasonBattles(from, to);
  }),
  getSharedStats: call((seasonId, fresh) => service.fetchSharedStats(seasonId, fresh === true)),
  getStudentSkills: call((ids) => service.getStudentSkills(ids)),
  ensureSkillIcons: call((names) => service.ensureSkillIcons(names)),
  getStudentBond: call((ids) => service.getStudentBond(ids)),
  getStudentBirthdays: call(() => service.getStudentBirthdays()),
  ensurePortraits: call((ids) => service.ensurePortraits(ids)),
  getDuty: call(() => service.getDuty()),
  saveDuty: call((patch) => service.saveDuty(patch)),
  getBondLog: call(() => service.getBondLog()),
  grantBond: call((g) => service.grantBond(g)),
  getSquads: call(() => service.getSquads()),
  saveSquad: call((input) => service.saveSquad(input)),
  deleteSquad: call((id) => service.deleteSquad(id)),
  getOpponents: call(() => service.getOpponents()),
  saveOpponent: call((input) => service.saveOpponent(input)),
  deleteOpponent: call((id) => service.deleteOpponent(id)),
  mergeOpponents: call((fromId, intoId) => service.mergeOpponents(fromId, intoId)),
  linkBattle: call((battleId, target) => service.linkBattle(battleId, target)),
  linkBattles: call((battleIds, target) => service.linkBattles(battleIds, target)),
  applyLinks: call((changes) => service.applyLinks(changes)),
  getAliasPresets: call(() => service.getAliasPresets()),
  refreshAliasPresets: call((fresh) => service.refreshAliasPresets(fresh === true)),
  resetStudentAliases: call((key) => service.resetStudentAliases(key)),
  findFileDuplicate: call((fileHash) => service.findFileDuplicate(fileHash)),
  saveBattle: call((input, image, force) => service.saveBattle(input, image, force === true)),
  attachBattleImage: call((battleId, match, image) => service.attachBattleImage(battleId, match, image)),
  updateBattle: call((record) => service.updateBattle(record)),
  ownUsedStudents: call(() => service.ownUsedStudents()),
  updateStudentKeys: call((field, on, off) => service.updateStudentKeys(field, on, off)),
  deleteBattle: call((id) => service.deleteBattle(id)),
  exportBackup: call(() => service.exportBackup(VERSION)),
  importBackup: call(async (zip) => {
    assertBytes(zip, MAX_BACKUP_BYTES, "백업 파일");
    const result = await service.importBackup(zip);
    // 浏览器端没有可访问的本地目录：清理导入前的虚拟备份副本以释放空间，并隐藏路径提示
    await service.purgeLocalHistory().catch(() => {});
    return { battles: result.battles, previousSavedTo: null };
  }),
  ocrLine: call((png) => {
    assertBytes(png, 2 * 1024 * 1024, "이름 이미지");
    return ocrLine(png, OCR_DIR);
  }),
  ocrNickname: call((png) => {
    assertBytes(png, 2 * 1024 * 1024, "닉네임 이미지");
    return ocrNickname(png, { kor: OCR_DIR, korEng: OCR_DIR });
  }),
  openDataFolder: call(async () => {
    throw new Error("웹 버전에서는 데이터 폴더를 열 수 없어요.");
  }),
};

const cloud = {
  // 恒定的 404 让渲染进程的 createCloud 判定服务器不存在（status: "off"），隐藏登录/同步入口
  request: async () => ({ status: 404, contentType: null, body: null }),
  login: async () => "unavailable",
  cancelLogin: async () => void 0,
  clear: async () => void 0,
  syncSnapshot: async () => {
    throw new Error(CLOUD_OFF);
  },
  applySyncPatch: async () => {
    throw new Error(CLOUD_OFF);
  },
  getOpponents: call(() => service.getOpponents()),
  vaultSnapshot: async () => {
    throw new Error(CLOUD_OFF);
  },
  applyVaultPatch: async () => {
    throw new Error(CLOUD_OFF);
  },
  purgeLocalHistory: call(() => service.purgeLocalHistory()),
};

window.baDesktop = { api, cloud };
