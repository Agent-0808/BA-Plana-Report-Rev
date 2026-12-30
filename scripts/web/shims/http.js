// 浏览器端 node:http 垫片：只被云端登录回调服务器（已禁用）引用。
export function createServer() {
  throw new Error("node:http is not available in the web build");
}

export default { createServer };
