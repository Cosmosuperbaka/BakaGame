import { clientDir, e2e, e2eDist } from "./e2e-paths.mjs";
import { preview } from "vite";

// 只服务本轮隔离构建，避免并行的常规构建替换正在验收的页面。
const server = await preview({
  root: clientDir,
  build: { outDir: e2eDist },
  configFile: false,
  envDir: false,
  mode: "production",
  preview: { host: e2e.host, port: e2e.clientPort, strictPort: true, proxy: {} },
});
// 长对局刷新页面时，测试请求池可能正好复用被预览服务器回收的空闲连接。
// 让连接存活到跨过这一段交互，不改变页面就绪、请求或断言的时限。
server.httpServer.keepAliveTimeout = 60_000;
server.printUrls();
