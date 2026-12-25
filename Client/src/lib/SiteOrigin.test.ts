import { afterEach, expect, it } from "vitest";
import { SITE_ORIGIN } from "@/data/PageMeta";
import { siteOrigin } from "./SiteOrigin";

afterEach(() => {
  delete window.__BAKA_CHANNEL__;
});

it("网页里用当前地址，测试站与镜像站分享出去的仍是自己", () => {
  expect(siteOrigin()).toBe(window.location.origin);
});

it("客户端里的页面是本地地址，发给别人要写公开站点", () => {
  window.__BAKA_CHANNEL__ = {
    clientType: "desktop",
    platform: "windows",
    clientVersion: "1.0.0",
    channelTicket: "",
  };
  expect(siteOrigin()).toBe(SITE_ORIGIN);
});
