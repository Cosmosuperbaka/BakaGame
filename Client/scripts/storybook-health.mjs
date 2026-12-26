// 逐个执行 Storybook 静态构建里的故事，只判健康、不出图：没有未捕获页面异常、没有 console.error、
// Storybook 没有显示出错界面、故事根节点不是空的。任一故事不健康就列出编号与原因并以非零退出。
//
// 用法：npm run storybook:health -- [--dir 静态目录] [--workers 并发数] [--timeout 毫秒] [--filter 正则] [--shard 序号/总数]
// --shard 按故事在索引里的顺序轮流分片（序号从 1 起），供 CI 多个作业并行各跑一份。
// --source 可重复传入故事源码的包内路径；每个路径都必须命中至少一个故事。
// 前置：先 build-storybook。这里只服务已经构建好的产物，不起开发服务器。
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { EXEMPTIONS } from "./storybook-health-exemptions.mjs";
import { restrictStoryNetwork } from "./storybook-network.mjs";

const { values: options } = parseArgs({
  options: {
    dir: { type: "string", default: "storybook-static" },
    workers: { type: "string", default: "4" },
    timeout: { type: "string", default: "45000" },
    filter: { type: "string" },
    source: { type: "string", multiple: true },
    shard: { type: "string" },
  },
});

const clientDir = process.cwd();
const staticDir = path.resolve(clientDir, options.dir);
const workers = Math.max(1, Number(options.workers) || 1);
const storyTimeout = Math.max(1_000, Number(options.timeout) || 45_000);
const filter = options.filter ? new RegExp(options.filter, "i") : null;
const shard = parseShard(options.shard);

/** 解析 `序号/总数`；格式不对直接报错，避免分片写错时静默只跑一部分故事。 */
function parseShard(text) {
  if (!text) return { index: 1, total: 1 };
  const match = /^(\d+)\/(\d+)$/.exec(text);
  const index = match ? Number(match[1]) : 0;
  const total = match ? Number(match[2]) : 0;
  if (!match || total < 1 || index < 1 || index > total)
    throw new Error(`--shard 要写成「序号/总数」且 1 ≤ 序号 ≤ 总数，收到：${text}`);
  return { index, total };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

/** 只服务静态目录内的文件：请求路径里的 `..` 不能把工作区其它文件读出去。 */
async function resolveRequest(pathname) {
  const target = path.resolve(staticDir, `.${pathname}`);
  if (target !== staticDir && !target.startsWith(staticDir + path.sep)) return null;
  const info = await stat(target).catch(() => null);
  if (info?.isDirectory()) return resolveRequest(path.posix.join(pathname, "index.html"));
  return info?.isFile() ? target : null;
}

function serveStatic(request, response) {
  const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
  resolveRequest(pathname)
    .then((file) => {
      if (!file) {
        response.writeHead(404).end("Not Found");
        return;
      }
      response.writeHead(200, {
        "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      createReadStream(file).pipe(response);
    })
    .catch(() => response.writeHead(500).end("Internal Error"));
}

/** 只绑回环地址，端口交给系统分配，避免与用户已在跑的服务抢端口。 */
async function startStaticServer() {
  const server = createServer(serveStatic);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

async function stopStaticServer(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

/** 单故事硬上限：Playwright 各步自己的超时之外再兜一层，卡住的页面不能拖住整批。 */
async function withinDeadline(work, message) {
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), storyTimeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** 等故事渲染收尾：有 play 函数的故事要等它跑完，终态之后才判健康。 */
async function waitForSettled(page) {
  await page.waitForFunction(
    () =>
      (globalThis.__STORYBOOK_PREVIEW__?.storyRenders ?? []).some((render) =>
        ["finished", "errored", "aborted"].includes(render.phase)
      ),
    undefined,
    { timeout: storyTimeout }
  );
}

async function collectIssues(page) {
  const issues = [];
  if (await page.locator("body.sb-show-errordisplay").count()) {
    const message = await page
      .locator("#error-message")
      .innerText()
      .catch(() => "");
    issues.push(`出错界面：${message.trim() || "Storybook 未给出消息"}`);
  }
  // 弹窗、抽屉、浮层由 Portal 挂在 body 上而不是故事根节点里，只查根节点会把它们全判成空。
  // Storybook 自己的骨架块（sb- 前缀类名、storybook- 前缀 id）与脚本样式不算故事的产出。
  const empty = await page.locator("body").evaluate((body) => {
    const fromStory = (node) =>
      node.id === "storybook-root" ||
      (!["SCRIPT", "STYLE", "TEMPLATE"].includes(node.tagName) &&
        !node.id.startsWith("storybook-") &&
        !(node.getAttribute("class") ?? "").startsWith("sb-"));
    const hasContent = (node) => node.childElementCount > 0 || Boolean(node.textContent?.trim());
    return ![...body.children].some((node) => fromStory(node) && hasContent(node));
  });
  if (empty) issues.push("故事没有渲染出内容");
  return issues;
}

async function inspectStory(browser, baseUrl, story) {
  // 只在手机宽度成立的故事（移动端覆盖面板）在桌面宽度下根本没有那些控件，play 会无从点起。
  const viewport = (story.tags ?? []).includes("mobile")
    ? { width: 390, height: 844 }
    : { width: 1440, height: 900 };
  const context = await browser.newContext({ reducedMotion: "reduce", viewport });
  context.setDefaultTimeout(storyTimeout);
  const issues = [];
  try {
    const page = await context.newPage();
    await restrictStoryNetwork(page);
    page.on("pageerror", (error) => issues.push(`页面异常：${error.message}`));
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = `控制台报错：${message.text()}`;
      issues.push(
        message.text().startsWith("Failed to load resource:")
          ? { text, resourceUrl: message.location().url }
          : text
      );
    });
    const globals = encodeURIComponent("scheme:light;motion:off");
    const url = `${baseUrl}/iframe.html?viewMode=story&id=${encodeURIComponent(story.id)}&globals=${globals}`;
    await withinDeadline(
      (async () => {
        await page.goto(url, { waitUntil: "domcontentloaded" });
        await waitForSettled(page);
        issues.push(...(await collectIssues(page)));
      })(),
      `超时：${storyTimeout} 毫秒内没有渲染收尾`
    );
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  } finally {
    await context.close();
  }
  return { story, issues };
}

/** 豁免还要命中浏览器报告的准确资源 URL，避免笼统的 404 吞掉同一故事的其他报错。 */
function partition(issues, storyId, baseUrl) {
  const exempted = [];
  const blocking = [];
  for (const issue of issues) {
    const text = typeof issue === "string" ? issue : issue.text;
    const hit = EXEMPTIONS.find(
      (entry) =>
        entry.id === storyId &&
        typeof issue !== "string" &&
        issue.resourceUrl === new URL(entry.resource, baseUrl).href &&
        text.includes(entry.fragment)
    );
    if (hit) exempted.push({ issue: text, reason: hit.reason });
    else
      blocking.push(
        typeof issue === "string" || !issue.resourceUrl ? text : `${text}（${issue.resourceUrl}）`
      );
  }
  return { exempted, blocking };
}

function assertExemptionsUsable() {
  for (const entry of EXEMPTIONS) {
    if (!entry.id || !entry.resource || !entry.fragment || !entry.reason)
      throw new Error("豁免清单每条都要有故事编号、资源地址、报错文本片段与理由");
  }
}

async function readStories() {
  const indexPath = path.join(staticDir, "index.json");
  const raw = await readFile(indexPath, "utf8").catch(() => null);
  if (raw === null) throw new Error(`读不到 ${indexPath}，先运行 build-storybook`);
  const index = JSON.parse(raw);
  let stories = Object.values(index.entries).filter((entry) => entry.type === "story");
  if (options.source) {
    const sources = new Set(options.source.map((file) => path.resolve(clientDir, file)));
    const missing = new Set(sources);
    stories = stories.filter((entry) => {
      const source = path.resolve(clientDir, entry.importPath);
      missing.delete(source);
      return sources.has(source);
    });
    if (missing.size) throw new Error("故事索引未收录：" + [...missing].join("、"));
  }
  return stories
    .filter((entry) => !filter || filter.test(entry.id) || filter.test(entry.title))
    .filter((_, position) => position % shard.total === shard.index - 1);
}

async function main() {
  assertExemptionsUsable();
  const stories = await readStories();
  if (!stories.length) throw new Error("没有匹配的故事");
  const startedAt = Date.now();
  const { server, baseUrl } = await startStaticServer();
  let browser = null;
  const failures = [];
  let exemptedCount = 0;
  try {
    browser = await chromium.launch({
      channel: process.platform === "win32" ? "msedge" : undefined,
    });
    const queue = [...stories];
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (let story = queue.shift(); story; story = queue.shift()) {
          const { issues } = await inspectStory(browser, baseUrl, story);
          const { exempted, blocking } = partition(issues, story.id, baseUrl);
          exemptedCount += exempted.length;
          if (blocking.length) {
            failures.push({ story, blocking });
            console.log(`✗ ${story.id}`);
            for (const issue of blocking) console.log(`    ${issue}`);
          }
        }
      })
    );
  } finally {
    await browser?.close();
    await stopStaticServer(server);
  }
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `\n故事 ${stories.length} 个，健康 ${stories.length - failures.length} 个，不健康 ${failures.length} 个，` +
      `豁免报错 ${exemptedCount} 条，用时 ${seconds} 秒（并发 ${workers}，分片 ${shard.index}/${shard.total}）。`
  );
  if (failures.length) {
    console.log("不健康的故事：");
    for (const { story } of failures)
      console.log(`  ${story.id}（${story.title} / ${story.name}）`);
    process.exitCode = 1;
  }
}

await main();
