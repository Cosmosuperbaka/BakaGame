import { Elysia } from "elysia";
import { expect, test } from "bun:test";
import { siteConfigRoutes } from "../src/transport/routes/SiteConfig";
import { OPEN_SITE_FEATURES } from "../src/shared/SiteFeatures";
import { readNetworkOrigins } from "../src/config/env/Bootstrap";
import { parseNetworkRoutes } from "../src/shared/NetworkRoutes";

const CONFIG_URL = "https://game.example.com/api/site/config";

test("只下发已配置的两个来源，线路提示不接收地址，也不影响入口开关", async () => {
  const networkOrigins = readNetworkOrigins("https://a.example.com/, https://b.example.com");
  const app = new Elysia().use(siteConfigRoutes({ networkOrigins }));
  for (const hint of ["international", "https://fake.example.com", "default"]) {
    const response = await app.handle(
      new Request(CONFIG_URL, { headers: { "x-bakagame-route": hint } })
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      ...OPEN_SITE_FEATURES,
      routes: {
        default: "https://a.example.com",
        international: "https://b.example.com",
        preferred: hint === "international" ? "international" : "default",
      },
    });
  }
});

test("拒绝含私密信息、协议降级、非来源形式和重复目标，回环只可显式用于本地联调", () => {
  expect(readNetworkOrigins("  ")).toBeUndefined();
  const primary = "https://a.example.com";
  for (const bad of [
    primary,
    "",
    "https://b.example.com/a",
    "https://b.example.com?x",
    "https://b.example.com#x",
    "http://b.example.com",
    "https://user@b.example.com",
    "data:text/html,a",
    "https://b.example.com,https://c.example.com",
  ]) {
    expect(() => readNetworkOrigins(primary + "," + bad)).toThrow("两个不同的 HTTPS 来源");
  }
  const routes = {
    default: primary,
    international: "http://127.0.0.1:4001",
    preferred: "international" as const,
  };
  expect(parseNetworkRoutes(routes)).toBeUndefined();
  expect(parseNetworkRoutes(routes, true)).toEqual(routes);
  expect(
    parseNetworkRoutes({ ...routes, international: "http://localhost.example.com" }, true)
  ).toBeUndefined();
  expect(parseNetworkRoutes({ ...routes, preferred: "evil" }, true)).toBeUndefined();
});

test("未装配可见性依赖时全部开放，且响应不缓存", async () => {
  const app = new Elysia().use(siteConfigRoutes());
  const response = await app.handle(new Request(CONFIG_URL));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(OPEN_SITE_FEATURES);
  // 开关是运维止血手段：被中间层缓存住就等于要等缓存过期才能生效。
  expect(response.headers.get("cache-control")).toBe("no-store");
});

test("功能开关关掉后回报入口关闭，且每次都现读而不是装配时定死", async () => {
  let fakerOpen = true;
  const app = new Elysia().use(
    siteConfigRoutes({
      features: () => ({ ...OPEN_SITE_FEATURES, fakerEntry: fakerOpen, ceeRankedEntry: false }),
    })
  );

  const open = await app.handle(new Request(CONFIG_URL));
  expect(await open.json()).toEqual({ ...OPEN_SITE_FEATURES, ceeRankedEntry: false });

  fakerOpen = false;
  // 后台改完不必等重启或重新装配：下一次读就是新值。
  const closed = await app.handle(new Request(CONFIG_URL));
  expect(await closed.json()).toEqual({
    ...OPEN_SITE_FEATURES,
    fakerEntry: false,
    ceeRankedEntry: false,
  });
});
