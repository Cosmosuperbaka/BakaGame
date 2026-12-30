import path from "node:path";
import { e2e } from "../e2e/Endpoints.ts";

export { e2e };
export const clientDir = path.resolve(import.meta.dirname, "..");
// 页面内嵌后端地址。切换端口后不能拿到另一轮构建的页面。
export const e2eDist = path.join(
  clientDir,
  "node_modules",
  ".cache",
  "bakagame-e2e",
  `${e2e.clientPort}-${e2e.serverPort}`,
  "dist"
);
