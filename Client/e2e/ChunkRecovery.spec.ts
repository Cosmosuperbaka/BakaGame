import { expect, test } from "./fixtures/Isolation";

test("旧大厅检测到新版后点返回主页，直接取新页面，不再请求过期分块", async ({ page }) => {
  let documents = 0;
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document") documents++;
    if (documents === 1 && /\/assets\/LandingPage-.*\.js/.test(request.url()))
      scripts.push(request.url());
  });
  await page.addInitScript(() => sessionStorage.setItem("bakagame:chunk-retry", "1"));
  await page.route("**/?version-check=*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<meta name="bakagame-build" content="other-build">',
    })
  );
  await page.goto("/cee");
  await expect(page.getByRole("status").filter({ hasText: "游戏有新版本" })).toBeVisible();
  expect(documents).toBe(1);
  await page.getByRole("link", { name: "返回主页" }).click();
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();
  expect(scripts).toEqual([]);
  expect(documents).toBe(2);
  expect(await page.evaluate(() => sessionStorage.getItem("bakagame:chunk-retry"))).toBe("1");
});

for (const asset of ["index", "vendor-react"]) {
  test(`首屏模块 ${asset} 在发布时失效，重新取页面后进入原大厅`, async ({ page, pageQuality }) => {
    pageQuality.muteResourceNoise(page);
    let documents = 0;
    let attempts = 0;
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents++;
    });
    await page.route(`**/assets/${asset}-*.js`, (route) => {
      if (documents > 1) return route.fallback();
      attempts++;
      pageQuality.expectHttpError(route.request(), 404);
      return route.fulfill({ status: 404, contentType: "text/html", body: "Not Found" });
    });
    await page.goto("/cee?source=refresh#lobby", { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: "创建房间", exact: true })).toBeVisible();
    expect(attempts).toBeGreaterThan(0);
    expect(documents).toBe(2);
    expect(page.url()).toMatch(/\/cee\?source=refresh#lobby$/);
  });
}

for (const scenario of ["只自动恢复一次", "存储禁用", "离线", "已用过分块恢复"] as const) {
  test(`首屏模块持续失效时保留手动刷新，${scenario}`, async ({ page, pageQuality }) => {
    pageQuality.muteResourceNoise(page);
    if (scenario === "存储禁用") {
      await page.addInitScript(() => {
        Object.defineProperty(window, "sessionStorage", {
          get() {
            throw new DOMException("Storage disabled", "SecurityError");
          },
        });
      });
    } else if (scenario === "已用过分块恢复") {
      await page.addInitScript(() => sessionStorage.setItem("bakagame:chunk-retry", "1"));
    } else if (scenario === "离线") {
      await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { value: false }));
    }
    const expectedDocuments = scenario === "只自动恢复一次" ? 2 : 1;
    let documents = 0;
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents++;
    });
    await page.route("**/assets/index-*.js", (route) => {
      pageQuality.expectHttpError(route.request(), 404);
      return route.fulfill({ status: 404, contentType: "text/html", body: "Not Found" });
    });
    await page.goto("/cee", { waitUntil: "commit" });
    const refresh = page.getByRole("button", { name: "刷新页面" });
    await expect(refresh).toBeVisible();
    expect(documents).toBe(expectedDocuments);
    await page.unroute("**/assets/index-*.js");
    await refresh.click();
    await expect(page.getByRole("button", { name: "创建房间", exact: true })).toBeVisible();
    expect(documents).toBe(expectedDocuments + 1);
  });
}

for (const { name, path, assets, button } of [
  { name: "CEE 大厅脚本", path: "/cee", assets: ["CEEPage"], button: "创建房间" },
  {
    name: "CEE 大厅入口和多项依赖",
    path: "/cee",
    assets: ["CEEPage", "RoomProtocolCodes", "GameLobbyScreen", "BackToHomeButton", "Random"],
    button: "创建房间",
  },
  { name: "卧底大厅依赖", path: "/whoisfaker", assets: ["RoomProtocolCodes"], button: "创建房间" },
  {
    name: "卧底房间依赖",
    path: "/whoisfaker/room/1234",
    assets: ["RoomProtocolCodes"],
    button: "进入房间",
  },
]) {
  test(`${name}读到旧的 403 时更新缓存并恢复页面，无需整页刷新`, async ({ page, pageQuality }) => {
    pageQuality.muteResourceNoise(page);
    const downloads = new Map<string, string[]>();
    let documents = 0;
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents++;
    });
    // 浏览器路由拦截会关闭 HTTP 缓存，夹具模拟同一地址在重新获取前一直命中失败响应。
    for (const asset of assets) {
      const attempts: string[] = [];
      downloads.set(asset, attempts);
      await page.route(`**/assets/${asset}-*.js`, async (route) => {
        const request = route.request();
        attempts.push(request.resourceType());
        if (attempts.includes("fetch")) return route.fallback();
        pageQuality.expectHttpError(request, 403);
        return route.fulfill({ status: 403, contentType: "text/html", body: "Forbidden" });
      });
    }

    await page.goto(path);
    await expect(page.getByRole("button", { name: button, exact: true })).toBeVisible();
    // 依赖可能由预载和真正的 import 各请求一次，但更新缓存只需一次。
    for (const [asset, attempts] of downloads) {
      expect(attempts[0], asset).toBe("script");
      expect(
        attempts.filter((type) => type === "fetch"),
        asset
      ).toHaveLength(1);
      expect(attempts.slice(-2), asset).toEqual(["fetch", "script"]);
    }
    expect(documents).toBe(1);
  });
}

test("服务器仍拒绝脚本时停止恢复并保留手动刷新入口", async ({ page, pageQuality }) => {
  pageQuality.muteResourceNoise(page);
  const attempts: string[] = [];
  await page.route("**/assets/CEEPage-*.js", async (route) => {
    const request = route.request();
    attempts.push(request.resourceType());
    pageQuality.expectHttpError(request, 403);
    return route.fulfill({ status: 403, contentType: "text/html", body: "Forbidden" });
  });
  await page.goto("/cee");
  await expect(page.getByRole("button", { name: "刷新页面" })).toBeVisible();
  expect(attempts).toEqual(["script", "fetch"]);
});

test("重载后首页模块下载中断一次，可以原位恢复", async ({ page, pageQuality }) => {
  pageQuality.muteResourceNoise(page);
  await page.addInitScript(() => sessionStorage.setItem("bakagame:chunk-retry", "1"));
  let downloads = 0;
  let documents = 0;
  page.on("request", (request) => {
    if (request.resourceType() === "document") documents++;
  });
  await page.route("**/assets/LandingPage-*.js*", async (route) => {
    if (++downloads === 1) return route.abort("failed");
    return route.fallback();
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();
  expect(downloads).toBe(2);
  expect(documents).toBe(1);
});

test("重载后样式表瞬时失败，由 Vite 原位补载且页面不再刷新", async ({ page, pageQuality }) => {
  // 首次 CSS 由本用例主动断开，只豁免浏览器对应的资源错误回显。
  pageQuality.muteResourceNoise(page);
  await page.addInitScript(() => sessionStorage.setItem("bakagame:chunk-retry", "1"));
  const downloads: string[] = [];
  let documents = 0;
  page.on("request", (request) => {
    if (request.resourceType() === "document") documents++;
  });
  await page.route("**/assets/SonGuessrRoomPage-*.css", async (route) => {
    downloads.push(route.request().url());
    if (downloads.length === 1) return route.abort("failed");
    return route.fallback();
  });
  await page.goto("/songuessr/solo");
  await expect(page.getByRole("heading", { name: "单人模式" })).toBeVisible();
  const style = page.locator('link[rel="stylesheet"][href*="SonGuessrRoomPage-"]');
  await expect
    .poll(() =>
      style.evaluateAll(
        (links) =>
          links.filter((link) => ((link as HTMLLinkElement).sheet?.cssRules.length ?? 0) > 0).length
      )
    )
    .toBe(1);
  expect(downloads).toHaveLength(2);
  expect(downloads[1]).toBe(downloads[0]);
  expect(documents).toBe(1);
  await expect(page.getByRole("button", { name: "刷新页面" })).toHaveCount(0);
});
