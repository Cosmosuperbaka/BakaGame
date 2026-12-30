import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import sharp from "sharp";
import { publicWebpPlugin } from "../../scripts/vite-plugins/PublicWebp";
import { preparePublicWebp, stickerAssetUrl } from "../../scripts/prepare-public-webp.mjs";

describe("publicWebpPlugin", () => {
  const dummyAssetMap: Record<string, string> = {
    "/assets/Faker.png": "/assets/Faker.webp",
    "/assets/CEE.jpg": "/assets/CEE.webp",
    "/assets/SongGuessr.gif": "/assets/SongGuessr.webp",
    "/assets/favicon.png": "/assets/favicon.webp",
  };

  // 映射行为用固定清单驱动：真实转码由下方 preparePublicWebp 用例覆盖。
  const plugin = publicWebpPlugin(async () => ({
    publicDir: path.resolve("."),
    assetMap: dummyAssetMap,
    dispose: async () => {},
  }));

  beforeAll(async () => {
    await plugin.config();
  });

  it("has correct plugin name", () => {
    expect(plugin.name).toBe("public-webp");
  });

  it("预览只消费已构建产物，不创建需要释放的转码目录", async () => {
    const prepare = vi.fn(async () => ({
      publicDir: "unused",
      assetMap: {},
      dispose: async () => {},
    }));
    const instance = publicWebpPlugin(prepare);
    await instance.config({}, { isPreview: true });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("publishes the generated directory as publicDir", async () => {
    await expect(plugin.config()).resolves.toEqual({ publicDir: path.resolve(".") });
  });

  it("同一个插件实例只准备一次，关闭后释放自己持有的目录", async () => {
    const dispose = vi.fn(async () => {});
    const prepare = vi.fn(async () => ({ publicDir: "fixture", assetMap: {}, dispose }));
    const instance = publicWebpPlugin(prepare);
    await Promise.all([instance.config(), instance.config()]);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    await instance.closeBundle();
    await instance.closeBundle();
    expect(dispose).toHaveBeenCalledTimes(1);
    await instance.config();
    expect(prepare).toHaveBeenCalledTimes(2);
    await instance.closeBundle();
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it("准备失败不复用被拒绝的任务，下次启动可以重新生成", async () => {
    const dispose = vi.fn(async () => {});
    const prepare = vi
      .fn(async () => ({ publicDir: "retry", assetMap: {}, dispose }))
      .mockRejectedValueOnce(new Error("转换失败"));
    const instance = publicWebpPlugin(prepare);
    await expect(instance.config()).rejects.toThrow("转换失败");
    await expect(instance.config()).resolves.toEqual({ publicDir: "retry" });
    await instance.closeBundle();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  describe("configureServer middleware", () => {
    it("rewrites matching asset path to webp target", () => {
      let middlewareHandler:
        ((req: { url?: string }, res: unknown, next: () => void) => void) | undefined;
      const mockServer = {
        middlewares: {
          use: (fn: (req: { url?: string }, res: unknown, next: () => void) => void) => {
            middlewareHandler = fn;
          },
        },
      };

      plugin.configureServer(mockServer);
      expect(middlewareHandler).toBeDefined();

      const req = { url: "/assets/Faker.png" };
      let nextCalled = false;
      middlewareHandler!(req, {}, () => {
        nextCalled = true;
      });

      expect(req.url).toBe("/assets/Faker.webp");
      expect(nextCalled).toBe(true);
    });

    it("preserves query strings when rewriting matching asset path", () => {
      let middlewareHandler:
        ((req: { url?: string }, res: unknown, next: () => void) => void) | undefined;
      const mockServer = {
        middlewares: {
          use: (fn: (req: { url?: string }, res: unknown, next: () => void) => void) => {
            middlewareHandler = fn;
          },
        },
      };

      plugin.configureServer(mockServer);
      const req = { url: "/assets/CEE.jpg?v=1.0&t=12345" };
      middlewareHandler!(req, {}, () => {});

      expect(req.url).toBe("/assets/CEE.webp?v=1.0&t=12345");
    });

    it("does not modify unmapped URLs", () => {
      let middlewareHandler:
        ((req: { url?: string }, res: unknown, next: () => void) => void) | undefined;
      const mockServer = {
        middlewares: {
          use: (fn: (req: { url?: string }, res: unknown, next: () => void) => void) => {
            middlewareHandler = fn;
          },
        },
      };

      plugin.configureServer(mockServer);
      const req = { url: "/api/game/status" };
      middlewareHandler!(req, {}, () => {});

      expect(req.url).toBe("/api/game/status");
    });
  });

  describe("transformIndexHtml", () => {
    it("rewrites icon link href and changes mime type to image/webp", () => {
      const html = '<link rel="icon" type="image/png" href="/assets/favicon.png" />';
      const result = plugin.transformIndexHtml(html);
      expect(result).toBe('<link rel="icon" type="image/webp" href="/assets/favicon.webp" />');
    });

    it("rewrites standard asset references in html", () => {
      const html = '<img src="/assets/Faker.png" alt="logo" />';
      const result = plugin.transformIndexHtml(html);
      expect(result).toBe('<img src="/assets/Faker.webp" alt="logo" />');
    });
  });

  describe("transform", () => {
    it("ignores node_modules and virtual modules", () => {
      expect(
        plugin.transform('const icon = "/assets/Faker.png"', "C:/project/node_modules/pkg/index.js")
      ).toBeNull();
      expect(plugin.transform('const icon = "/assets/Faker.png"', "\0virtual:test")).toBeNull();
    });

    it("returns null when no matching asset paths are found in code", () => {
      const code = 'const hello = "world";';
      expect(plugin.transform(code, "C:/project/src/pages/Home.tsx")).toBeNull();
    });

    it("replaces matching asset paths in source code", () => {
      const code = `
        export const game = {
          icon: "/assets/Faker.png",
          bg: "/assets/CEE.jpg",
          logo: "/assets/SongGuessr.gif",
        };
      `;
      const result = plugin.transform(code, "C:/project/src/pages/LandingPage.tsx");
      expect(result).not.toBeNull();
      expect(result?.code).toContain('icon: "/assets/Faker.webp"');
      expect(result?.code).toContain('bg: "/assets/CEE.webp"');
      expect(result?.code).toContain('logo: "/assets/SongGuessr.webp"');
    });
  });
});

// 该用例驱动的是真实转码流水线：整目录重编码叠加 4 个表情包共 80 张贴图，
// 单机实测已接近 vitest 默认的 5s 上限，必须显式放宽以吸收机器抖动与 CI 冷启动开销。
const TRANSCODE_TIMEOUT_MS = 60_000;

describe("preparePublicWebp", () => {
  it("两个并发构建独立持有普通资源和哈希贴纸，关闭其一不影响另一份", async () => {
    const source = await mkdtemp(path.join(tmpdir(), "public-input-"));
    onTestFinished(() => rm(source, { recursive: true, force: true }));
    await mkdir(path.join(source, "emojis"));
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#50a080" },
    })
      .png()
      .toBuffer();
    await writeFile(path.join(source, "emojis", "demo.png"), png);
    const prepare = async () => {
      const prepared = await preparePublicWebp(source);
      onTestFinished(prepared.dispose);
      return prepared;
    };
    const [one, two] = await Promise.all([prepare(), prepare()]);
    expect(one.publicDir).not.toBe(two.publicDir);
    const sticker = stickerAssetUrl("demo.png", png).slice(1);
    const bytes = await readFile(path.join(one.publicDir, sticker));
    await one.dispose();
    await expect(access(one.publicDir)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(two.publicDir, sticker))).toEqual(bytes);
    expect(await readFile(path.join(two.publicDir, "emojis/demo.webp"))).toEqual(bytes);
  });

  it(
    "generates valid publicDir and accurate assetMap from public assets and emojis",
    async () => {
      const { publicDir, assetMap, dispose } = await preparePublicWebp();
      onTestFinished(dispose);
      expect(publicDir).toContain(".generated-public");
      expect(assetMap["/assets/Faker.png"]).toBe("/assets/Faker.webp");
      expect(assetMap["/assets/CEE.png"]).toBe("/assets/CEE.webp");
      expect(assetMap["/assets/SongGuessr.gif"]).toBe("/assets/SongGuessr.webp");
      expect(assetMap["/assets/favicon.png"]).toBe("/assets/favicon.webp");
      expect(assetMap["/assets/logo.gif"]).toBe("/assets/logo.webp");

      // 验证表情包旧格式向新 .webp 格式的兼容映射已被收录进 assetMap
      const stickerMappings = Object.entries(assetMap).filter(([k]) => k.startsWith("/stickers/"));
      expect(stickerMappings.length).toBeGreaterThan(0);
      for (const [legacyUrl, webpUrl] of stickerMappings) {
        expect(legacyUrl).toMatch(/^\/stickers\/[0-9a-f]{24}\.(?:apng|gif|jpe?g|png)$/);
        expect(webpUrl).toMatch(/^\/stickers\/[0-9a-f]{24}\.webp$/);
      }

      // 验证动图 PNG（如 QQ 音乐 10 级徽章 APNG）转码后完整保留多帧动画，未被降级为单帧静态图
      const vip10Path = path.join(publicDir, "assets/qqmusic-vip/VIP-10.webp");
      // 以字节读取，避免图像库的文件缓存阻止 Windows 在测试结束时释放临时目录。
      const vip10Meta = await sharp(await readFile(vip10Path), { animated: true }).metadata();
      expect(vip10Meta.pages).toBeGreaterThan(1);

      // 按显示尺寸出档：源图是设计原始尺寸，产物却要当 48px 高的动画标与 32px 的标签图标用。
      const logo = await sharp(await readFile(path.join(publicDir, "assets/logo.webp")), {
        animated: true,
      }).metadata();
      // 动图按帧竖向堆叠报告总高，帧高取 pageHeight，帧宽就是 width。
      // 144 = 最高档 md:h-16（64px）×DSF 2，同时覆盖移动端 h-12（48px）×DSF 3。
      expect(logo.pageHeight).toBe(144);
      expect(logo.width).toBe(256);
      // 出档只许改尺寸：帧数与循环保持原样，否则动画标被压成静图也一片绿。
      expect(logo.pages).toBeGreaterThan(1);
      expect(logo.loop).toBe(0);
      const favicon = await sharp(
        await readFile(path.join(publicDir, "assets/favicon.webp"))
      ).metadata();
      expect(favicon.height).toBe(64);
      // 宽高同比缩放，不被裁切也不被拉伸（原始 1114×1080）。
      expect(favicon.width).toBe(66);
    },
    TRANSCODE_TIMEOUT_MS
  );
});
