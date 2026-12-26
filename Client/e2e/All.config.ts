import { availableParallelism, totalmem } from "node:os";
import { defineConfig } from "@playwright/test";
import main from "../playwright.config";
import lyrics from "./SongLyrics.config";

// 歌词连续使用一个名额，独立 Vite 仅读取已生成资源。普通用例按独立上下文调度，
// 避免整份长文件压在同一个 worker 上，或让歌词在不同的 worker 之间反复启动。
const { projects, testIgnore, webServer, ...common } = main;
if (!projects?.length || !webServer || !testIgnore || !lyrics.testMatch || !lyrics.webServer)
  throw new Error("浏览器回归缺少项目、匹配规则或隔离服务");

// 保留失败截图、源码、DOM 快照和请求记录。关闭逐帧截屏，减少每次成功运行的编码与临时写入。
const trace = {
  mode: "retain-on-failure",
  screenshots: false,
  snapshots: true,
  sources: true,
} as const;
const cores = availableParallelism();
const memory = process.constrainedMemory() || totalmem();
// 给隔离服务、Vite 和系统留出余量，最重的房间用例本身还会打开五个独立上下文。
const workers = Math.min(
  5,
  Math.max(1, cores - 1),
  Math.max(1, Math.floor(memory / (2.5 * 1024 ** 3)))
);

export default defineConfig({
  ...common,
  testDir: ".",
  outputDir: "../test-results",
  workers,
  use: { ...common.use, trace },
  projects: [
    { name: "lyrics", testMatch: lyrics.testMatch, use: { ...lyrics.use, trace }, workers: 1 },
    ...projects.map((project) => ({ ...project, testIgnore, fullyParallel: true })),
  ],
  webServer: [webServer, lyrics.webServer].flat(),
});
