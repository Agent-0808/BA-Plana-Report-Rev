// 浏览器版启动脚本：在模块加载前确定站点根路径与构建期数据路径（支持 GitHub Pages 子路径部署）。
(function () {
  var base = document.baseURI;
  var root = new URL("./", base).href;
  window.__BA_ROOT_BASE__ = root;
  window.__BA_DATA_BASE__ = new URL("data", root).href.replace(/\/$/, "");
})();
