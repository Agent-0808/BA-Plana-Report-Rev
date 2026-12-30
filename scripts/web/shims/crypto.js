// 浏览器端 node:crypto 垫片：只被云端登录流程（已禁用）引用。
function unavailable() {
  throw new Error("node:crypto is not available in the web build");
}

export const randomBytes = unavailable;
export const createHash = unavailable;
export default { randomBytes, createHash };
