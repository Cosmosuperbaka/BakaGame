import { expect, test } from "./fixtures/Isolation";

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
