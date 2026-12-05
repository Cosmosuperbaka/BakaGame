import { clientDir, e2eDist } from "./e2e-paths.mjs";
import { preview } from "vite";

// 只服务本轮隔离构建，避免并行的常规构建替换正在验收的页面。
const server = await preview({
  root: clientDir,
  build: { outDir: e2eDist },
  configFile: false,
  envDir: false,
  mode: "production",
  preview: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: {} },
});
server.printUrls();
