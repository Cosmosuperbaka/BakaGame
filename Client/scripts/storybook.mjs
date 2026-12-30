import { resolve } from "node:path";

// Windows 上从跨盘目录联接进入时，Storybook 会把依赖的绝对盘符拼进相对静态目录。
// 让 CLI 从当前包的真实路径启动，开发预览与静态构建共用同一工作目录。
if (import.meta.main) {
  process.chdir(resolve(import.meta.dirname, ".."));
  await import("storybook/internal/bin/dispatcher");
}
