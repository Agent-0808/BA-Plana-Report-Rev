# BA Plana Report Rev

> 非官方二次开发版本。本项目基于 [NXYUI/BA-Plana-Report](https://github.com/NXYUI/BA-Plana-Report) 0.8.0 的 Windows 便携发布包（`BA-Plana-Report-0.8.0-portable.exe`）的**解包版本**整理而来：先由 7z SFX 封装解出 Electron 运行时与 `resources/app.asar`，再导出其中的应用文件 `out/`。原项目以 MIT 许可发布，版权归原作者 NXYUI 所有（见 [LICENSE](LICENSE)）。
>
> 上游仓库的 `main` 只包含文档、`data` 分支只包含数据，未提供程序源码。**对发布包的解包、修改与再分发均在 MIT 协议授权下进行**（MIT 允许使用、复制、修改、合并、发布、再许可，条件是保留版权声明与许可声明）。本分支（`legacy/bundle-0.8.0`）是对解包后可读 bundle 的整理，用于修复问题与二次开发；不是原作者发布的官方源码。上游功能说明请看[上游 README](https://github.com/NXYUI/BA-Plana-Report#readme)。

## 来源与版本

- 本 fork 版本：`0.8.8`（用于区分官方 0.8.0；功能基于 0.8.0）
- 基线：`BA-Plana-Report-0.8.0-portable.exe`（7z SFX，内含 Electron 应用）
- Electron `44.7.2`，React `19.3.0`
- 运行依赖：`tesseract.js@7.0.0`、`tesseract.js-core@7.0.0`（Apache-2.0）、`@tesseract.js-data/eng@1.0.0`、`@tesseract.js-data/kor@1.0.0`、`fflate@0.8.3`
- `out/` 为 0.8.0 发布包中 `resources/app.asar` 内应用文件的原样导出；`out/main/index.js`、`out/preload/index.js`、`out/renderer/assets/index-*.js` 可读、未混淆。

## 目录结构

```
out/                        应用构建产物（0.8.0 原样导出）
  main/index.js             主进程（CJS bundle）
  preload/index.js          contextBridge 桥接（window.baDesktop）
  renderer/                 渲染层（React，index.html + assets）
LICENSE                     MIT（上游原文）
package.json                依赖 + 重建的 electron-builder 配置
```

## 本地运行（开发）

```
npm install
npm start
```

- `npm start` 等价于在本目录执行 `electron .`，会直接加载 `out/`。
- 可用 `BA_TEST_DATA_ROOT=<目录>` 指定隔离数据根，避免写入真实数据目录。

## 重新打包 Windows 便携版

```
npm run dist
```

- 输出到 `dist/BA-Plana-Report-0.8.8-portable.exe`。
- 打包配置（`package.json` 的 `build` 字段）是根据 0.8.0 产物重建的：`win.target=portable`、`asarUnpack` 含 `tesseract.js` / `tesseract.js-core`、`extraResources` 将 `@tesseract.js-data` 的 `4.0.0_best_int` 训练数据放到 `resources/ocr/`。
- 重建的元信息（`appId`、图标等）不保证与原版一致；功能代码未变。

## 许可与声明

- 原项目及本仓库均为 MIT 许可，完整许可见 [LICENSE](LICENSE)，请保留版权声明。
- 本仓库内容基于官方 0.8.0 发布包的解包版本；对发布包的解包、修改与再分发依据原项目的 MIT 许可授权进行。
- 本项目与原作者 NXYUI 无关，不代表官方；如遇问题请勿向上游提交与本分支持有内容相关的 issue/PR。
