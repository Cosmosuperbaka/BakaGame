import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

/**
 * 桥接脚本的热更新编排：首页空闲时问清单，有更新就交给原生插件。
 * 通道证明部分需要真实 Keystore，不在这个纯 Node 夹具里跑；这里只钉住「什么时候问、
 * 什么时候不下载、下载参数怎么传」，因为它在真机上失败时只会表现为「一直没更新」。
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs
  .readFileSync(path.resolve(here, "../bridge/baka-bridge.js"), "utf8")
  .replaceAll("__BAKA_CLIENT_VERSION__", "0.1.2");

// page：根节点里渲染出了什么。rendered = 应用内容，error = 错误兜底页，loading = 加载占位，empty = 白屏
const harness = ({
  manifest,
  pathname = "/",
  nativeBridgeOnly = false,
  page = "rendered",
} = {}) => {
  const view = { page };
  const listeners = new Map();
  const timers = [];
  const confirms = [];
  const installs = [];
  const fetches = [];
  const fetchOptions = [];
  const registrations = [];

  const on = (type, handler) => {
    const list = listeners.get(type) ?? [];
    list.push(handler);
    listeners.set(type, list);
  };

  const pluginStub = (name) => {
    registrations.push(name);
    if (name === "BakaChannel") return { setSecureScreen: async () => {} };
    if (name !== "BakaHotUpdate") return {};
    return {
      confirm: async (args) => {
        confirms.push(args);
        return { confirmed: true };
      },
      install: async (args) => {
        installs.push(args);
        return { staged: true, build: args.build };
      },
    };
  };

  const sandbox = {
    console,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: async (url, options) => {
      fetches.push(String(url));
      fetchOptions.push(options);
      return {
        ok: true,
        json: async () => manifest,
      };
    },
    location: { pathname },
    document: {
      readyState: "complete",
      visibilityState: "visible",
      addEventListener: on,
      querySelector: (selector) => {
        if (selector.includes("bakagame-build")) return { content: "abc1234" };
        if (selector === "[data-app-error]") return view.page === "error" ? {} : null;
        return null;
      },
      getElementById: (id) =>
        id === "root"
          ? {
              firstElementChild: view.page === "empty" ? null : {},
              querySelector: (selector) =>
                selector === "[data-page-loading]" && view.page === "loading" ? {} : null,
            }
          : null,
      dispatch: (type) => (listeners.get(type) ?? []).forEach((handler) => handler()),
    },
    window: {
      addEventListener: on,
      localStorage: { getItem: () => null, setItem: () => {} },
      // 线上壳的页面不引入 @capacitor/core：原生桥只有 Plugins 代理，没有 registerPlugin。
      Capacitor: nativeBridgeOnly
        ? {
            Plugins: {
              BakaChannel: pluginStub("BakaChannel"),
              BakaHotUpdate: pluginStub("BakaHotUpdate"),
            },
          }
        : { registerPlugin: pluginStub },
    },
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.location = sandbox.location;
  sandbox.window.top = sandbox.window;
  vm.runInNewContext(source, sandbox, { filename: "baka-bridge.js" });

  return {
    view,
    confirms,
    installs,
    fetches,
    fetchOptions,
    registrations,
    timers,
    sandbox,
    fire: (type) => (listeners.get(type) ?? []).forEach((handler) => handler()),
    runTimer: (ms) => {
      const index = timers.findIndex((entry) => entry.ms === ms);
      assert.ok(index >= 0, `没有找到 ${ms}ms 的定时器`);
      const [timer] = timers.splice(index, 1);
      timer.fn();
    },
  };
};

const manifest = {
  available: true,
  build: "def5678",
  version: "1.9.6",
  url: "https://cdn.test/files/BakaGame-web-def5678.zip",
  sha256: "a".repeat(64),
  sizeBytes: 45_000_000,
  publishedAt: "2026-11-12T08:00:00.000Z",
};

const settle = async () => {
  for (let index = 0; index < 4; index += 1) await new Promise((resolve) => setImmediate(resolve));
};

test("页面不能替换更新清单的请求入口，清单也不跟随重定向", async () => {
  const h = harness({ manifest });
  h.sandbox.window.__BAKA_API_BASE__ = "https://preview.example.com";
  h.runTimer(8000);
  await settle();
  assert.equal(h.fetches.length, 1);
  assert.equal(new URL(h.fetches[0]).origin, /DEFAULT_API_ORIGIN\s*=\s*"([^"]+)"/.exec(source)[1]);
  assert.equal(h.fetchOptions[0].redirect, "error");
  assert.equal(h.fetchOptions[0].cache, "no-store");
  assert.equal(h.installs.length, 1);
});

test("页面渲染出应用内容后确认待生效包，再在首页空闲时询问热更新清单", async () => {
  const h = harness({ manifest });
  h.fire("DOMContentLoaded");
  assert.equal(h.confirms.length, 0, "DOMContentLoaded 时应用还没渲染，不能确认");
  h.runTimer(1500);
  assert.deepEqual(
    h.confirms.map((entry) => ({ ...entry })),
    [{ build: "abc1234" }]
  );

  h.runTimer(8000);
  await settle();

  assert.equal(h.fetches.length, 1);
  assert.match(
    h.fetches[0],
    /\/api\/client\/web-bundle\?clientType=mobile&shellVersion=0\.1\.2&build=abc1234$/
  );
  assert.deepEqual(
    h.installs.map((entry) => ({ ...entry })),
    [
      {
        build: "def5678",
        url: "https://cdn.test/files/BakaGame-web-def5678.zip",
        sha256: "a".repeat(64),
        sizeBytes: 45_000_000,
        // 原生侧靠它拒绝降级：清单已经下发，桥接层只负责原样转交
        publishedAt: "2026-11-12T08:00:00.000Z",
      },
    ]
  );
});

test("没有可用更新时不调用原生插件；房间页只在退到后台时才检查", async () => {
  const noUpdate = harness({ manifest: { available: false } });
  noUpdate.fire("DOMContentLoaded");
  noUpdate.runTimer(8000);
  await settle();
  assert.equal(noUpdate.fetches.length, 1);
  assert.equal(noUpdate.installs.length, 0);

  const inRoom = harness({ manifest, pathname: "/songuessr/room/1234" });
  inRoom.fire("DOMContentLoaded");
  inRoom.runTimer(8000);
  await settle();
  assert.equal(inRoom.fetches.length, 0);

  inRoom.sandbox.document.visibilityState = "hidden";
  inRoom.fire("visibilitychange");
  await settle();
  assert.equal(inRoom.fetches.length, 1);
  assert.equal(inRoom.installs.length, 1);
});

test("清单字段不可信时不下发给原生：URL 必须 https，sha256 必须是 64 位十六进制", async () => {
  for (const broken of [
    { ...manifest, url: "http://cdn.test/files/x.zip" },
    { ...manifest, sha256: "xyz" },
    { ...manifest, build: "" },
  ]) {
    const h = harness({ manifest: broken });
    h.fire("DOMContentLoaded");
    h.runTimer(8000);
    await settle();
    await settle();
    assert.equal(h.installs.length, 0, `不该安装 ${JSON.stringify(broken)}`);
  }
});

test("同一个插件在页面生命周期内只向 Capacitor 注册一次", async () => {
  // Capacitor 对重复注册会每次打印警告；桥接层每次调用都重新注册会刷屏控制台与面包屑
  const h = harness({ manifest });
  h.fire("DOMContentLoaded");
  h.runTimer(8000);
  await settle();
  h.sandbox.window.__BAKA_CHANNEL__.setSecureScreen(true);
  h.sandbox.window.__BAKA_CHANNEL__.setSecureScreen(false);
  h.fire("visibilitychange");
  await settle();

  for (const name of ["BakaChannel", "BakaHotUpdate"]) {
    const times = h.registrations.filter((entry) => entry === name).length;
    assert.ok(times <= 1, `${name} 被注册了 ${times} 次`);
  }
  assert.ok(h.registrations.includes("BakaChannel"), "setSecureScreen 应当用到 BakaChannel");
  assert.ok(h.registrations.includes("BakaHotUpdate"), "热更新应当用到 BakaHotUpdate");
});

test("只有原生桥的 Plugins 代理、没有 registerPlugin 时，热更新照样交给原生插件", async () => {
  // 线上 APK 的页面是纯网页：没有 core 包补上的 registerPlugin。
  // 只认 registerPlugin 时桥接在调原生前就放弃，热更新与换票的请求一条都发不出去。
  const h = harness({ manifest, nativeBridgeOnly: true });
  h.fire("DOMContentLoaded");
  h.runTimer(8000);
  await settle();
  assert.equal(h.installs.length, 1);
  h.sandbox.window.__BAKA_CHANNEL__.setSecureScreen(true);
});

test("错误兜底页或白屏时不确认待生效包，交给原生按启动次数回退", async () => {
  for (const page of ["error", "empty"]) {
    const h = harness({ manifest: { available: false }, page });
    for (let check = 0; check < 8; check += 1) h.runTimer(1500);
    assert.equal(h.confirms.length, 0, `${page} 不该确认`);
    assert.ok(!h.timers.some((entry) => entry.ms === 1500), `${page} 查够次数后应当停手`);
  }
});

test("还在加载占位时等一等，渲染出来后再确认", async () => {
  const h = harness({ manifest: { available: false }, page: "loading" });
  h.runTimer(1500);
  h.runTimer(1500);
  assert.equal(h.confirms.length, 0);
  h.view.page = "rendered";
  h.runTimer(1500);
  assert.deepEqual(
    h.confirms.map((entry) => ({ ...entry })),
    [{ build: "abc1234" }]
  );
});
