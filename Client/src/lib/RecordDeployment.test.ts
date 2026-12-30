import { describe, expect, it, vi } from "vitest";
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

  it("旧批次、回执与提交不符、清单版本非法，都不能把构建当成上线", async () => {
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
        const request = requests(site);
        expect(await recordDeployment({ ...main, ...change }, request)).toBe("unconfirmed");
        expect(request).toHaveBeenCalledTimes(1);
        expect(request.mock.calls[0][1].headers).toBeUndefined();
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
