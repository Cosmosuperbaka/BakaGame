import { defineConfig } from "@playwright/test";
import main from "../playwright.config";
import lyrics from "./SongLyrics.config";

// 共用两个并发名额和一份失败报告。歌词先占一个名额，独立 Vite 仅读取已生成资源；
// 歌词结束后，空出的名额可以继续跑普通浏览器文件。同一文件内的用例仍顺序执行。
const { projects, testIgnore, webServer, ...common } = main;
if (!projects?.length || !webServer || !testIgnore || !lyrics.testMatch || !lyrics.webServer)
  throw new Error("浏览器回归缺少项目、匹配规则或隔离服务");

export default defineConfig({
  ...common,
  testDir: ".",
  outputDir: "../test-results",
  workers: 2,
  projects: [
    { name: "lyrics", testMatch: lyrics.testMatch, use: lyrics.use, workers: 1 },
    ...projects.map((project) => ({ ...project, testIgnore })),
  ],
  webServer: [webServer, lyrics.webServer].flat(),
});
