import { e2e } from "./Endpoints";
import { expect, getLoopback, test } from "./fixtures/Isolation";

test("窄屏设置实测两条线路，切换后的 CEE 在绑定标签页后访问大厅", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  // 同一台隔离后端，两种不同来源。测量、领取凭据和绑定都走真的游戏协议。
  const international = "http://localhost:" + e2e.serverPort;
  const origins = [e2e.serverUrl, international];
  const config = await getLoopback(page.request, e2e.serverUrl + "/api/site/config");
  const base = (await config.json()) as Record<string, unknown>;
  const image = await getLoopback(page.request, "/favicon-192.png");
  expect(image.ok()).toBe(true);
  await page.route(e2e.serverUrl + "/api/site/config", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": e2e.clientUrl },
      json: { ...base, routes: { default: e2e.serverUrl, international, preferred: "default" } },
    })
  );
  const imageRequests: string[] = [];
  await page.route(
    (url) =>
      origins.includes(url.origin) &&
      url.pathname === "/favicon-192.png" &&
      url.searchParams.has("route"),
    async (route) => {
      imageRequests.push(new URL(route.request().url()).origin);
      await route.fulfill({ body: await image.body(), contentType: "image/png" });
    }
  );
  const frames: { source: string; command: string; grant: boolean }[] = [];
  await page.routeWebSocket(
    (url) => origins.includes(url.origin.replace(/^ws/, "http")) && url.pathname === "/api/ws",
    (socket) => {
      const server = socket.connectToServer();
      const source = new URL(socket.url()).origin.replace(/^ws/, "http");
      socket.onMessage((message) => {
        if (typeof message === "string") {
          const packet = JSON.parse(message) as { type: string; payload?: { routeGrant?: string } };
          frames.push({ source, command: packet.type, grant: !!packet.payload?.routeGrant });
        }
        server.send(message);
      });
    }
  );
  await page.goto("/");
  await page.getByRole("button", { name: "设置", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  const group = dialog.getByRole("radiogroup", { name: "选择游戏线路" });
  await expect(group.getByRole("radio", { name: "自动选择" })).toBeChecked();
  await dialog.getByRole("button", { name: "开始测速" }).click();
  const table = dialog.getByRole("table", { name: "两条线路测速结果" });
  await expect(table.getByText("ms", { exact: true })).toHaveCount(6, { timeout: 15000 });
  expect(imageRequests.sort()).toEqual([...origins].sort());
  for (const origin of origins) {
    expect(
      frames.filter((x) => x.source === origin && x.command === "cee.lobby.subscribeRooms")
    ).toHaveLength(3);
  }
  expect(frames.some((x) => x.command === "site.session.route")).toBe(false);
  await group.getByText("国际线路", { exact: true }).click();
  await expect(dialog.getByText("下次连接使用国际线路")).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  frames.length = 0;
  await page.goto("/cee");
  await expect(page.getByRole("button", { name: "创建房间", exact: true })).toBeVisible();
  await expect
    .poll(() => frames.filter((x) => x.source === international).map((x) => x.command))
    .toContain("cee.lobby.subscribeRooms");
  expect(frames.some((x) => x.source === e2e.serverUrl && x.command === "site.session.route")).toBe(
    true
  );
  expect(frames.find((x) => x.source === international)).toMatchObject({
    command: "site.session.attach",
    grant: true,
  });
});
