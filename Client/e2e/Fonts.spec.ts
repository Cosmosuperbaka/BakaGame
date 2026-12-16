import { expect, test } from "./fixtures/Isolation";

test("连续缩放后，宋体和黑体都使用对齐到物理像素的字号", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();
  await page.evaluate(async () => {
    document.documentElement.dataset.theme = "v1";
    const sample = document.createElement("div");
    sample.id = "font-sizes";
    sample.style.cssText = "position: fixed; white-space: nowrap";
    const sizes = { "": 1, "text-xs": 0.75, "text-sm": 0.875, "text-lg": 1.125 };
    for (const family of ["font-serif", "font-sans"]) {
      for (const [size, rem] of Object.entries(sizes)) {
        const row = document.createElement("span");
        row.className = `${family} ${size}`;
        row.dataset.rem = String(rem);
        row.textContent = "房间玩家开始游戏";
        sample.append(row);
      }
    }
    document.body.append(sample);
    await Promise.all(
      [...sample.children].map((row) => {
        const style = getComputedStyle(row);
        return document.fonts.load(`${style.fontSize} ${style.fontFamily}`, row.textContent!);
      })
    );
  });
  const samples = page.locator("#font-sizes span");
  await expect(samples).toHaveCount(8);
  const session = await page.context().newCDPSession(page);
  try {
    // 像浏览器缩放一样保持物理窗口大小。仅改 CDP 的倍率不改变视口，Chromium 不派发媒体查询变化。
    for (const deviceScaleFactor of [1, 1.25, 1.5, 1.75, 2, 1]) {
      await session.send("Emulation.setDeviceMetricsOverride", {
        width: Math.round(1600 / deviceScaleFactor),
        height: Math.round(1000 / deviceScaleFactor),
        deviceScaleFactor,
        mobile: false,
      });
      // 字号是 em 方框的大小。字形步进由平台排版引擎决定，不能在所有系统都把字宽当成字号。
      // 同时核对每档应取的实际字号，避免字号继承失效或一直停在上一档倍率也能过。
      await expect
        .poll(
          () =>
            samples.evaluateAll((rows) => {
              const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
              return {
                ratio: devicePixelRatio,
                mismatches: rows
                  .map((row) => {
                    const size = parseFloat(getComputedStyle(row).fontSize) * devicePixelRatio;
                    const target = Math.round(
                      rem * Number(row.getAttribute("data-rem")) * devicePixelRatio
                    );
                    return { name: row.className, size, target };
                  })
                  .filter(({ size, target }) => !size || Math.abs(size - target) >= 0.01),
              };
            }),
          { message: `设备像素比 ${deviceScaleFactor}` }
        )
        .toEqual({ ratio: deviceScaleFactor, mismatches: [] });
      // Windows 浏览器实测全角汉字的排版宽度，保留最初报告发虚环境的像素回归。
      if (process.platform === "win32") {
        const advances = await samples.evaluateAll((rows) =>
          rows.map((row) => ({
            size: parseFloat(getComputedStyle(row).fontSize) * devicePixelRatio,
            width: (row.getBoundingClientRect().width * devicePixelRatio) / row.textContent!.length,
          }))
        );
        for (const { width, size } of advances) expect(Math.abs(width - size)).toBeLessThan(0.02);
      }
    }
  } finally {
    await session.send("Emulation.clearDeviceMetricsOverride");
    await session.detach();
  }
});

// computedStyle 只有候选字体栈。以 Chromium 实际绘制的字形核对同一行中英文和标点的归属。
test("各主题的英文、数字与中文各用对应的自托管字体", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();
  const serif = ["Libre Baskerville", "LXGW Neo ZhiSong Plus"];
  const sans = ["Geist", "LXGW Neo XiHei Plus"];
  const kai = ["Libre Baskerville", "LXGW WenKai"];
  const roles = {
    v0: { body: sans, title: sans, ui: sans, sans },
    v1: { body: kai, title: serif, ui: serif, sans },
    v2: { body: serif, title: serif, ui: sans, sans },
  };
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument");
    for (const [theme, expected] of Object.entries(roles)) {
      await page.evaluate(async (themeId) => {
        document.documentElement.dataset.theme = themeId;
        const sample = document.createElement("div");
        sample.id = "font-sample";
        sample.style.position = "fixed";
        for (const role of ["body", "title", "ui", "sans"]) {
          const row = document.createElement(role === "title" ? "h2" : "p");
          if (role === "ui" || role === "sans") row.style.fontFamily = `var(--font-${role})`;
          for (const [script, text] of [
            ["latin", "BakaGame42"],
            ["chinese", "“猜歌”……"],
          ]) {
            const span = document.createElement("span");
            span.id = `${role}-${script}`;
            span.textContent = text;
            row.append(span);
          }
          sample.append(row);
        }
        document.body.append(sample);
        await document.fonts.ready;
      }, theme);
      for (const [role, [latin, chinese]] of Object.entries(expected)) {
        for (const [script, family] of Object.entries({ latin, chinese })) {
          const selector = `#${role}-${script}`;
          const { nodeId } = await session.send("DOM.querySelector", {
            nodeId: root.nodeId,
            selector,
          });
          const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId });
          expect(
            [...new Set(fonts.map((font) => font.familyName))],
            `${theme} ${selector}`
          ).toEqual([family]);
          expect(fonts.every((font) => font.isCustomFont && font.glyphCount > 0)).toBe(true);
        }
      }
      await page.locator("#font-sample").evaluate((sample) => sample.remove());
    }
  } finally {
    await session.detach();
  }
});
