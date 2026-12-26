import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  BUDGETS,
  analyze,
  evaluate,
  type FirstScreenMetrics,
} from "../../scripts/first-screen-budget.mjs";

// 门禁吃的是 dist 形状，这里造一份最小可算的产物：只有一条真样式表会挡首屏，
// print 那条必须被排除，否则「按 media 拆分」会变成把非阻塞资源也算进预算。

const face = (i: number) => `@font-face{font-family:f${i};src:url(f${i}.woff2)}`;
const build = ({
  faces = 1,
  logoBytes = 1024,
  faviconBytes = 1024,
  extraFontBytes = 2048,
} = {}) => {
  // 每条 @font-face 用不同族名：重复文本会被 gzip 压扁，那样条数与字节两条上限测不开。
  const css = `${Array.from({ length: faces }, (_, i) => face(i)).join("\n")}\nbody{color:red}`;
  const files = new Map<string, Buffer>([
    ["index.css", Buffer.from(css)],
    ["print.css", Buffer.from("@page{margin:0}".repeat(4))],
    ["entry.js", Buffer.from("console.log(1)".repeat(64))],
    ["pre.js", Buffer.from("console.log(2)".repeat(256))],
    ["x.woff2", Buffer.alloc(extraFontBytes, 7)],
    ["logo.webp", Buffer.alloc(logoBytes, 1)],
    ["favicon.webp", Buffer.alloc(faviconBytes, 1)],
  ]);
  const htmlText = [
    '<link rel="stylesheet" href="/assets/index.css">',
    '<link rel="stylesheet" media="print" href="/assets/print.css">',
    '<script type="module" src="/assets/entry.js"></script>',
    '<link rel="modulepreload" href="/assets/pre.js">',
  ].join("\n");
  return { htmlText, files, css };
};

describe("first-screen-budget", () => {
  it("measures only render-blocking sheets and the entry JS graph", () => {
    const { metrics } = analyze({ ...build(), budgets: BUDGETS });
    // 等于「只有 index.css 的 gz」就说明 print 那条被排除了。
    expect(metrics.entryCssGzBytes).toBe(gzipSync(Buffer.from(build().css)).length);
    expect(metrics.entryJsGraphGzBytes).toBe(
      gzipSync(Buffer.from("console.log(1)".repeat(64))).length +
        gzipSync(Buffer.from("console.log(2)".repeat(256))).length
    );
    expect(metrics.largestChunkName).toBe("pre.js");
    expect(metrics.entryFontFaceRules).toBe(1);
    expect(metrics.emittedFontFiles).toBe(1);
    // 出档资源与字体字节按原始字节计（浏览器下载的是已压缩体，这里量的是落盘大小）：
    // 钉住具体数字，口径被改成「个数」或「gzip 后」都会红。
    expect(metrics.emittedFontBytes).toBe(2048);
    expect(metrics.logoBytes).toBe(1024);
    expect(metrics.faviconBytes).toBe(1024);
  });

  it("passes a synthetic dist kept inside every budget", () => {
    const { violations, metrics } = analyze(build());
    expect(violations).toEqual([]);
    for (const key of Object.keys(BUDGETS) as (keyof typeof BUDGETS)[]) {
      expect(metrics[key]).toBeLessThanOrEqual(BUDGETS[key]);
    }
  });

  it("仍度量较大的入口 JS 图，但总量不阻断通过其他门禁的构建", () => {
    const { htmlText, files } = build();
    const preloads = Array.from({ length: 7 }, (_, i) => {
      const name = `fixture-${i}.js`;
      const content = createHash("shake256", { outputLength: 50_000 })
        .update(String(i))
        .digest("hex");
      files.set(name, Buffer.from(content));
      return `<link rel="modulepreload" href="/assets/${name}">`;
    });
    const { metrics, violations } = analyze({
      htmlText: [htmlText, ...preloads].join("\n"),
      files,
    });
    expect(metrics.entryJsGraphGzBytes).toBeGreaterThan(221_500);
    expect(metrics.entryJsGraphRawBytes).toBeGreaterThan(667_000);
    expect(metrics.largestChunkGzBytes).toBeLessThan(BUDGETS.largestChunkGzBytes);
    expect(violations).toEqual([]);
  });

  it("reports every single budget that is exceeded", () => {
    // 逐条钉住：任何一条预算被写错、被静默撤掉或度量口径漂移，这一例都会红。
    const base = analyze(build()).metrics;
    for (const key of Object.keys(BUDGETS) as (keyof typeof BUDGETS)[]) {
      const over: FirstScreenMetrics = { ...base, [key]: BUDGETS[key] + 1 };
      expect(evaluate(over, BUDGETS)).toEqual([
        { key, value: BUDGETS[key] + 1, limit: BUDGETS[key] },
      ]);
    }
  });

  it("refuses to silently drop a budget when the metrics shape drifts", () => {
    const base = analyze(build()).metrics;
    const drifted = { ...base } as Partial<FirstScreenMetrics>;
    delete drifted.emittedFontBytes;
    expect(() => evaluate(drifted as FirstScreenMetrics, BUDGETS)).toThrow(/emittedFontBytes/);
  });

  it("点名每一项越界的预算，不误报未越界的", () => {
    const { metrics, violations } = analyze(build({ faces: 400, logoBytes: 900_000 }));
    // 入口样式表里的 400 条声明同时也计入「全部样式表」口径，所以两条条数预算一起越界。
    expect(violations.map((v) => v.key).sort()).toEqual([
      "emittedFontFaceRules",
      "entryFontFaceRules",
      "logoBytes",
    ]);
    // 400 条结构重复的 @font-face 只让「条数」越界，字节仍在上限内：
    // 条数与字节是两条独立口径，这条就是它们没被写混的证据。
    expect(metrics.entryCssGzBytes).toBeLessThan(BUDGETS.entryCssGzBytes);
    expect(metrics.faviconBytes).toBeLessThanOrEqual(BUDGETS.faviconBytes);
  });

  it("扩展口径：原始体积、单个字体文件、图片、重复文件与整体体积各按自己的口径量", () => {
    const { htmlText, files } = build();
    files.set("big.woff2", Buffer.alloc(5000, 3));
    files.set("a.webp", Buffer.alloc(300, 9));
    files.set("b.webp", Buffer.alloc(300, 9)); // 与 a.webp 逐字节相同：算一份重复
    const { metrics } = analyze({ htmlText, files });
    expect(metrics.maxFontFileBytes).toBe(5000);
    expect(metrics.emittedFontFaceRules).toBe(1);
    expect(metrics.entryCssRawBytes).toBe(Buffer.byteLength(build().css));
    expect(metrics.entryJsGraphRawBytes).toBe(
      Buffer.byteLength("console.log(1)".repeat(64)) +
        Buffer.byteLength("console.log(2)".repeat(256))
    );
    // 夹具里 logo 与 favicon 恰好同为 1024 个 1，也算一份重复。
    expect(metrics.duplicateAssetBytes).toBe(300 + 1024);
    expect(metrics.emittedImageBytes).toBe(1024 + 1024 + 300 + 300);
    const total = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    expect(metrics.distTotalBytes).toBe(total);
  });

  it("整个 dist 的口径来自递归遍历：assets 之外的图片与重复拷贝也算", async () => {
    const dir = await mkdtemp(join(tmpdir(), "first-screen-budget-"));
    try {
      const { htmlText, files } = build();
      await mkdir(join(dir, "assets"), { recursive: true });
      await mkdir(join(dir, "stickers"), { recursive: true });
      await mkdir(join(dir, "emojis"), { recursive: true });
      await writeFile(join(dir, "index.html"), htmlText);
      for (const [name, bytes] of files) await writeFile(join(dir, "assets", name), bytes);
      const picture = Buffer.alloc(2048, 5);
      await writeFile(join(dir, "stickers", "x.webp"), picture);
      await writeFile(join(dir, "emojis", "x.webp"), picture);
      const { readDist } = await import("../../scripts/first-screen-budget.mjs");
      const { dist } = await readDist(dir);
      // 另有夹具里 logo 与 favicon 同为 1024 个 1 的一份重复。
      expect(dist.duplicateBytes).toBe(2048 + 1024);
      expect(dist.imageBytes).toBeGreaterThanOrEqual(2048 * 2);
      const written = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
      expect(dist.totalBytes).toBe(Buffer.byteLength(htmlText) + written + 2048 * 2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("命令行只在越界时退出码 1，并把那一项点名到 stderr", async () => {
    // 门禁的牙齿在退出码上：不跑到 CLI 这一层，`verify` 里那条命令随时可能退化成只打印。
    const runOn = async (logoBytes: number, linked = false) => {
      const dir = await mkdtemp(join(tmpdir(), "first-screen-budget-"));
      try {
        const dist = join(dir, "dist");
        const assetDir = join(dist, "assets");
        await mkdir(assetDir, { recursive: true });
        const { htmlText, files } = build({ logoBytes });
        await writeFile(join(dist, "index.html"), htmlText);
        for (const [name, bytes] of files) await writeFile(join(assetDir, name), bytes);
        // 从目录联接进入工作区时 argv 保留入口路径，模块 URL 已解析到真实路径。
        const scripts = join(process.cwd(), "scripts");
        const entry = linked ? join(dir, "linked") : scripts;
        if (linked) await symlink(scripts, entry, "junction");
        return spawnSync(
          process.execPath,
          [join(entry, "first-screen-budget.mjs"), "--dist", dist],
          {
            encoding: "utf8",
          }
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };
    const passed = await runOn(1024);
    expect(passed.status).toBe(0);
    expect(passed.stdout).toContain("包体门禁通过");
    expect(passed.stdout).toMatch(/入口 JS 图.*仅报告/u);
    const failed = await runOn(900_000, true);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("logoBytes");
    expect(failed.stderr).not.toContain("entryCssGzBytes:");
  }, 30_000); // 两次冷启动 node 子进程：机器满载时默认 5s 会把这条判红，与门禁逻辑无关。
});
