import { availableParallelism, totalmem } from "node:os";
import { defineConfig } from "@playwright/test";
import main from "../playwright.config";
import lyrics from "./SongLyrics.config";

// 共用并发上限和一份失败报告。歌词先占一个名额，独立 Vite 仅读取已生成资源；
// 歌词结束后，空出的名额可以继续跑普通浏览器文件。同一文件内的用例仍顺序执行。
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

export default defineConfig({
  ...common,
  testDir: ".",
  outputDir: "../test-results",
  workers: cores >= 4 && memory >= 8 * 1024 ** 3 ? 3 : Math.min(cores, 2),
  use: { ...common.use, trace },
  projects: [
    { name: "lyrics", testMatch: lyrics.testMatch, use: { ...lyrics.use, trace }, workers: 1 },
    ...projects.map((project) => ({ ...project, testIgnore })),
  ],
  webServer: [webServer, lyrics.webServer].flat(),
});
