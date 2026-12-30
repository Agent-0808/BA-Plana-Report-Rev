// 构建纯前端 Web 版本（输出到 dist-web/）：
// - 复用 out/renderer 的界面资源，并打上 web 平台补丁
// - 用 esbuild 把 out/main 的核心业务逻辑（截断掉 Electron 启动部分）打包成浏览器适配层
// - 复制本地 OCR 资源，生成 Service Worker 与内置数据清单
// 需要先运行 `npm run fetch-data` 准备好 dist-web/data（学生数据、图标、立绘）。
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "out");
const distDir = path.join(root, "dist-web");
const dataDir = path.join(distDir, "data");
const webDir = path.join(root, "scripts", "web");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function fail(message) {
  console.error(`[build-web] ${message}`);
  process.exit(1);
}

function mustExist(file, hint) {
  if (!fs.existsSync(file)) fail(`缺少 ${path.relative(root, file)}${hint ? `，请先运行 ${hint}` : ""}`);
}

function write(rel, content) {
  const file = path.join(distDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function copy(from, rel) {
  const file = path.join(distDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(from, file);
}

/** 清空 dist-web 中除 data/ 以外的构建产物 */
function cleanOutput() {
  if (!fs.existsSync(distDir)) return;
  for (const entry of fs.readdirSync(distDir)) {
    if (entry === "data") continue;
    fs.rmSync(path.join(distDir, entry), { recursive: true, force: true });
  }
}

/** 准备 main 源码：截断 Electron 启动部分，改写数据源为构建期本地数据，导出需要复用的符号 */
function transformMainSource() {
  const raw = fs.readFileSync(path.join(outDir, "main", "index.js"), "utf8");
  const marker = "electron.protocol.registerSchemesAsPrivileged(";
  const markerIndex = raw.indexOf(marker);
  if (markerIndex < 0) fail("在 out/main/index.js 中找不到 Electron 启动标记");
  let src = raw.slice(0, raw.lastIndexOf("\n", markerIndex) + 1);

  const dataExpr = (rel) => `globalThis.__BA_DATA_BASE__ + "/${rel}"`;
  const replacements = [
    // 数据镜像地址改为构建期打包在同一站点的 ./data
    [
      /const MIRROR_BASES = \[[^\]]*\];/,
      "const MIRROR_BASES = [globalThis.__BA_DATA_BASE__];",
    ],
    [
      '"https://raw.githubusercontent.com/NXYUI/BA-Plana-Report/data/students.json"',
      dataExpr("students.json"),
    ],
    [
      '"https://cdn.jsdelivr.net/gh/NXYUI/BA-Plana-Report@data/students.json"',
      dataExpr("students.json"),
    ],
    [
      '"https://raw.githubusercontent.com/NXYUI/BA-Plana-Report/data/skills.json"',
      dataExpr("skills.json"),
    ],
    [
      '"https://cdn.jsdelivr.net/gh/NXYUI/BA-Plana-Report@data/skills.json"',
      dataExpr("skills.json"),
    ],
    // 浏览器里没有 Buffer，tesseract.js 的 loadImage 直接接受 Uint8Array
    ["Buffer.from(png)", "png"],
  ];
  for (const [from, to] of replacements) {
    const present = typeof from === "string" ? src.includes(from) : from.test(src);
    if (!present) fail(`main 源码中找不到待替换内容：${String(from)}`);
    src = src.replace(from, to);
  }
  src += "\nmodule.exports = { DataStore, AppService, ocrLine, ocrNickname, disposeOcr, assertBytes, assertText, MAX_BACKUP_BYTES };\n";
  return src;
}

const SHIM_FILES = {
  "node:fs": "shims/fs.js",
  "node:path": "shims/path.js",
  "node:os": "shims/os.js",
  "node:url": "shims/url.js",
  "node:crypto": "shims/crypto.js",
  "node:http": "shims/http.js",
  electron: "shims/electron.js",
  "tesseract.js": "shims/tesseract.js",
};

function webPlugin(mainSource) {
  return {
    name: "ba-web",
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^virtual:app-main$/ }, () => ({ path: "virtual:app-main", namespace: "ba-web" }));
      pluginBuild.onLoad({ filter: /.*/, namespace: "ba-web" }, () => ({
        contents: mainSource,
        loader: "js",
        resolveDir: path.join(outDir, "main"),
      }));
      pluginBuild.onResolve({ filter: /.*/ }, (args) => {
        const shim = SHIM_FILES[args.path];
        if (!shim) return undefined;
        return { path: path.join(webDir, shim) };
      });
    },
  };
}

/** 复制渲染进程资源并打补丁（platform: web、图片走 ./vfs/） */
function patchRenderer() {
  const rendererSrc = path.join(outDir, "renderer");
  fs.cpSync(rendererSrc, distDir, { recursive: true });

  const assetsDir = path.join(distDir, "assets");
  const bundleFile = fs.readdirSync(assetsDir).find((name) => /^index-.*\.js$/.test(name));
  if (!bundleFile) fail("找不到渲染进程主脚本 assets/index-*.js");
  const bundlePath = path.join(assetsDir, bundleFile);
  let bundle = fs.readFileSync(bundlePath, "utf8");
  const patches = [
    // 让界面走 web 分支（手机布局、浏览器存储说明等）
    ['platform: "electron",', 'platform: "web",'],
    // 图片地址改为同源 ./vfs/*，由 Service Worker 从 IndexedDB 或 ./data 提供
    ['let dataUrlBase = "badata://local/";', 'let dataUrlBase = new URL("./vfs/", document.baseURI).href;'],
  ];
  for (const [from, to] of patches) {
    if (!bundle.includes(from)) fail(`渲染进程脚本中找不到待替换内容：${from}`);
    bundle = bundle.split(from).join(to);
  }
  fs.writeFileSync(bundlePath, bundle);

  const htmlPath = path.join(distDir, "index.html");
  let html = fs.readFileSync(htmlPath, "utf8");
  const cspFrom = "script-src 'self';";
  const cspTo = "script-src 'self' 'wasm-unsafe-eval';";
  if (!html.includes(cspFrom)) fail("index.html 中找不到 CSP 的 script-src 配置");
  html = html.replace(cspFrom, cspTo);
  const mainScript = /<script type="module" crossorigin src="\.\/assets\//;
  if (!mainScript.test(html)) fail("index.html 中找不到主脚本标签");
  const inject = [
    '<script src="./tesseract/tesseract.min.js"></script>',
    '<script src="./web-boot.js"></script>',
    '<script type="module" src="./web-adapter.js"></script>',
    "",
  ].join("\n    ");
  html = html.replace(mainScript, `${inject}<script type="module" crossorigin src="./assets/`);
  fs.writeFileSync(htmlPath, html);
}

/** 复制 OCR 资源（tesseract 运行时、worker、wasm 内核、语言包） */
function copyOcrAssets() {
  const tessDist = path.join(root, "node_modules", "tesseract.js", "dist");
  const coreDir = path.join(root, "node_modules", "tesseract.js-core");
  copy(path.join(tessDist, "tesseract.min.js"), "tesseract/tesseract.min.js");
  copy(path.join(tessDist, "worker.min.js"), "tesseract/worker.min.js");
  // worker 在浏览器里按特性检测选择内核，这里只保留 LSTM 版本所需文件
  for (const name of [
    "tesseract-core-relaxedsimd-lstm.wasm.js",
    "tesseract-core-simd-lstm.wasm.js",
    "tesseract-core-lstm.wasm.js",
  ]) {
    copy(path.join(coreDir, name), `tesseract/${name}`);
  }
  for (const lang of ["eng", "jpn", "chi_sim", "chi_tra"]) {
    const from = path.join(root, "node_modules", "@tesseract.js-data", lang, "4.0.0_best_int", `${lang}.traineddata.gz`);
    mustExist(from);
    copy(from, `ocr/${lang}.traineddata.gz`);
  }
}

/** 生成内置数据清单：虚拟文件系统用它判断 ./data 下已有哪些只读文件 */
function writeDataManifest() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(path.relative(dataDir, full).split(path.sep).join("/"));
    }
  };
  walk(dataDir);
  files.sort();
  write("vfs-manifest.json", JSON.stringify(files));
}

async function buildAdapter(mainSource) {
  await build({
    entryPoints: [path.join(webDir, "adapter.js")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    outfile: path.join(distDir, "web-adapter.js"),
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    banner: { js: 'globalThis.process ??= { env: {}, pid: 1, platform: "web" };' },
    plugins: [webPlugin(mainSource)],
    legalComments: "none",
    logLevel: "info",
  });
}

async function main() {
  mustExist(path.join(dataDir, "students.json"), "npm run fetch-data");
  mustExist(path.join(dataDir, "skills.json"), "npm run fetch-data");
  mustExist(path.join(dataDir, "bond.json"), "npm run fetch-data");

  const mainSource = transformMainSource();
  cleanOutput();
  patchRenderer();
  copy(path.join(webDir, "boot.js"), "web-boot.js");
  copy(path.join(webDir, "sw.js"), "sw.js");
  copyOcrAssets();
  writeDataManifest();
  await buildAdapter(mainSource);

  const totalBytes = (() => {
    let total = 0;
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else total += fs.statSync(full).size;
      }
    };
    walk(distDir);
    return total;
  })();
  console.log(`[build-web] 输出目录：${path.relative(root, distDir)} (${(totalBytes / 1024 / 1024).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
