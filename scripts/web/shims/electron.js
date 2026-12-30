// 浏览器端 electron 垫片：截断后的 main 模块不会在运行时调用这些对象。
class Unavailable {
  constructor() {
    throw new Error("Electron API is not available in the web build");
  }
}

export const app = {};
export const shell = {};
export const session = {};
export const net = {};
export const protocol = {};
export const ipcMain = {};
export const BrowserWindow = Unavailable;
export default {};
