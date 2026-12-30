import { afterEach, describe, expect, it, vi } from "vitest";
import { recordDeployment } from "../../scripts/RecordDeployment";
import { SITE_ORIGIN } from "../data/pages/Shared";
import { GAME_VERSION_MANIFEST_PATH } from "../../../Server/src/shared/ClientUserAgent";

const manifest = { version: "2.1.0", commit: "abcdef0" };
const main = {
  GITHUB_SHA: manifest.commit.padEnd(40, "1"),
  GITHUB_REF: "refs/heads/main",
  SENTRY_AUTH_TOKEN: "test-token",
  SENTRY_ORG: "example-org",
  CLIENT_BUILD_MANIFEST: JSON.stringify(manifest),
};
const production = { environment: "production" };
const response = (value: unknown, ok = true) => ({ ok, json: async () => value });
const requests = (...results: unknown[]) =>
  vi.fn(async (_url: URL, _init: RequestInit) => {
    const value = results.shift();
    if (value instanceof Error) throw value;
    return response(value);
  });

describe("只登记已确认的客户端部署", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("缺凭据、非主线、修订号或组织无效都不外发", async () => {
    const request = requests();
    for (const override of [
      { GITHUB_REF: "refs/pull/23/merge" },
      { SENTRY_AUTH_TOKEN: "" },
      { SENTRY_ORG: "" },
    ])
      expect(await recordDeployment({ ...main, ...override }, request)).toBe("skipped");
    for (const bad of [{ GITHUB_SHA: "abcdef0" }, { SENTRY_ORG: "a/../b" }])
      await expect(recordDeployment({ ...main, ...bad }, request)).rejects.toThrow("无效");
    expect(request).not.toHaveBeenCalled();
  });

  it("独立站点已切换可确认上线，凭据只交给固定的监控端点", async () => {
    const request = requests(manifest, [{ environment: "test" }], production);
    expect(await recordDeployment(main, request)).toBe("recorded");
    const [[site, siteInit], [lookup, get], [destination, post]] = request.mock.calls;
    expect(site.origin).toBe(SITE_ORIGIN);
    expect(site.pathname).toBe(GAME_VERSION_MANIFEST_PATH);
    expect(siteInit).toMatchObject({ cache: "no-store", redirect: "error" });
    expect(siteInit.headers).toBeUndefined();
    expect(lookup.origin).toBe("https://sentry.io");
    expect(decodeURIComponent(lookup.pathname)).toBe(
      "/api/0/organizations/example-org/releases/V2.1.0（abcdef0）/deploys/"
    );
    expect(destination.href).toBe(lookup.href);
    expect(get.method).toBe("GET");
    expect(post.method).toBe("POST");
    expect(post.body).toBe(JSON.stringify(production));
    for (const init of [get, post]) {
      expect(init.redirect).toBe("error");
      expect(init.headers).toMatchObject({ Authorization: "Bearer test-token" });
      expect(init.signal).toBeDefined();
    }
  });

  it.each(["published", "complete"])("已核验热更新回执 %s，重跑不重复登记", async (result) => {
    const request = requests([production]);
    expect(await recordDeployment({ ...main, WEB_PUBLISH_RESULT: result }, request)).toBe(
      "existing"
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].method).toBe("GET");
  });

  it("热更新清单损坏时仍可由绑定同一修订的站点清单确认", async () => {
    const request = requests(manifest, [production]);
    const env = { ...main, WEB_PUBLISH_RESULT: "complete", CLIENT_BUILD_MANIFEST: "{" };
    expect(await recordDeployment(env, request)).toBe("existing");
    expect(request.mock.calls[0][0].origin).toBe(SITE_ORIGIN);
    expect(request.mock.calls[0][1].headers).toBeUndefined();
    expect(request.mock.calls[1][1].method).toBe("GET");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("独立站点延后切换时只重查公开清单，确认后查重并仅写一次", async () => {
    vi.useFakeTimers();
    const old = { ...manifest, commit: "0000000" };
    const request = requests(old, new Error("timeout"), old, old, manifest, [], production);
    const pending = recordDeployment(main, request);
    await vi.advanceTimersByTimeAsync(94_000);
    expect(request.mock.calls.length).toBeGreaterThan(1);
    expect(
      request.mock.calls.every(([url, init]) => url.origin === SITE_ORIGIN && !init.headers)
    ).toBe(true);
    await vi.runAllTimersAsync();
    expect(await pending).toBe("recorded");
    expect(request.mock.calls.slice(-2).map(([, init]) => init.method)).toEqual(["GET", "POST"]);
    expect(request.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
  });

  it("站点在两分钟后切换时仍能确认，每次回读使用独立的缓存键", async () => {
    vi.useFakeTimers();
    const started = Date.now();
    const request = vi.fn(async (url: URL, init: RequestInit) => {
      if (url.origin !== SITE_ORIGIN) return response(init.method === "GET" ? [] : production);
      return response(
        Date.now() - started < 125_000 ? { ...manifest, commit: "0000000" } : manifest
      );
    });
    const pending = recordDeployment(main, request);
    await vi.runAllTimersAsync();
    expect(await pending).toBe("recorded");
    const reads = request.mock.calls.filter(([url]) => url.origin === SITE_ORIGIN);
    expect(new Set(reads.map(([url]) => url.href)).size).toBe(reads.length);
    for (const [url, init] of reads) {
      expect(url.searchParams.get("build")).toBe(manifest.commit);
      expect(init.headers).toBeUndefined();
    }
    expect(request.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
  });

  it("慢请求不累加到等待窗口之外，站点持续不可用时仍留出登记预算", async () => {
    vi.useFakeTimers();
    const started = Date.now();
    const request = vi.fn(async (_url: URL, _init: RequestInit) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5900));
      return response(manifest, false);
    });
    const pending = recordDeployment(main, request);
    await vi.runAllTimersAsync();
    expect(await pending).toBe("unconfirmed");
    expect(request.mock.calls.length).toBeGreaterThan(1);
    expect(Date.now() - started + 2 * 8000).toBeLessThan(160_000);
    for (const [url, init] of request.mock.calls) {
      expect(url.origin).toBe(SITE_ORIGIN);
      expect(init.headers).toBeUndefined();
    }
  });

  it("旧批次、回执与提交不符、清单版本非法，都不能把构建当成上线", async () => {
    vi.useFakeTimers();
    for (const change of [
      { WEB_PUBLISH_RESULT: "stale" },
      {
        WEB_PUBLISH_RESULT: "published",
        CLIENT_BUILD_MANIFEST: '{"commit":"beefabc","version":"1.0.0"}',
      },
      { WEB_PUBLISH_RESULT: "complete", CLIENT_BUILD_MANIFEST: "" },
    ]) {
      for (const site of [
        { ...manifest, commit: "0000000" },
        { ...manifest, version: "1/2" },
      ]) {
        const request = vi.fn(async (_url: URL, _init: RequestInit) => response(site));
        const pending = recordDeployment({ ...main, ...change }, request);
        await vi.runAllTimersAsync();
        expect(await pending).toBe("unconfirmed");
        expect(request.mock.calls.length).toBeGreaterThan(1);
        expect(
          request.mock.calls.every(([url, init]) => url.origin === SITE_ORIGIN && !init.headers)
        ).toBe(true);
      }
    }
  });

  it("查重响应不可信时不写入，写入响应丢失也不盲目重试", async () => {
    const env = { ...main, WEB_PUBLISH_RESULT: "published" };
    for (const value of [null, {}, [null], [{ wrong: "test" }]]) {
      const request = requests(value);
      await expect(recordDeployment(env, request)).rejects.toThrow("响应无效");
      expect(request).toHaveBeenCalledTimes(1);
    }
    const unauthorized = vi.fn(async () => response([], false));
    await expect(recordDeployment(env, unauthorized)).rejects.toThrow("请求失败");
    expect(unauthorized).toHaveBeenCalledTimes(1);
    for (const value of [new Error("timeout"), { environment: "test" }]) {
      const request = requests([], value);
      await expect(recordDeployment(env, request)).rejects.toThrow();
      expect(request).toHaveBeenCalledTimes(2);
    }
  });
});
