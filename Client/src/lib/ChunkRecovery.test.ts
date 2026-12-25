import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as recovery from "./ChunkRecovery";

const reload = vi.fn();
let uninstall: () => void;

/** 构建产物里预加载助手派发的事件：可取消，载荷是原始错误。 */
const dispatchPreloadError = () => {
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  return event;
};

/**
 * 模拟预加载助手对一次失败导入的处理：派发事件，被取消就吞掉错误、让导入解析成 undefined，
 * 没被取消就把错误抛出去。
 */
const failingImport = <T>(): Promise<T> => {
  const event = dispatchPreloadError();
  if (event.defaultPrevented) return Promise.resolve(undefined as T);
  return Promise.reject(new Error("Failed to fetch dynamically imported module: /a.js"));
};

/** 等几轮事件循环：挂起的 Promise 到这时仍未落定，就当它不会再落定。 */
const settledWithin = async (promise: Promise<unknown>): Promise<boolean> => {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true)
  );
  for (let round = 0; round < 5; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  return settled;
};

describe("分块加载失败自愈", () => {
  beforeEach(() => {
    reload.mockClear();
    window.sessionStorage.clear();
    // 「重载进行中」是模块级状态：每条用例从未重载的状态开始。
    recovery.resetChunkRecoveryForTest();
    vi.stubGlobal("location", { ...window.location, reload });
    uninstall = recovery.installChunkLoadRecovery();
  });

  afterEach(() => {
    uninstall();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("第一次失败：取消事件（错误不再抛出）并重载页面", () => {
    const event = dispatchPreloadError();
    expect(event.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(recovery.isChunkRecoveryReloading()).toBe(true);
  });

  it("重载进行中同时失败的其它分块一并取消，不再二次重载", () => {
    dispatchPreloadError();
    const second = dispatchPreloadError();
    expect(second.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("同一会话重载之后仍失败：不取消事件、不再重载，错误照常抛出交给上报", () => {
    // 门闩已在上一次页面生命周期里用掉；这一次页面从未发起过重载。
    window.sessionStorage.setItem("bakagame:chunk-retry", "1");
    const event = dispatchPreloadError();
    expect(event.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(recovery.isChunkRecoveryReloading()).toBe(false);
  });

  it("浏览器禁用存储时拿不到门闩：不取消事件、不重载，避免无限重载", () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const event = dispatchPreloadError();
    vi.restoreAllMocks();
    expect(event.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("loadChunk：动态导入的统一入口", () => {
  const fetcher = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetcher.mockReset();
    reload.mockClear();
    window.sessionStorage.clear();
    recovery.resetChunkRecoveryForTest();
    vi.stubGlobal("location", { ...window.location, reload });
    uninstall = recovery.installChunkLoadRecovery(fetcher);
  });

  afterEach(() => {
    uninstall();
    vi.unstubAllGlobals();
  });

  const viteFailure = (error: Error): Promise<never> => {
    window.dispatchEvent(
      Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: error })
    );
    return Promise.reject(error);
  };

  describe("同源分块的 403 恢复", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("performance", { getEntriesByName: () => [{ responseStatus: 403 }] });
    });

    afterEach(() => vi.useRealTimers());

    it.each([
      ["Failed to fetch dynamically imported module:", "/assets/page-x.js"],
      ["Unable to preload CSS for", "/assets/page-x.css"],
    ])("首次失败时更新 %s 对应的缓存，再交回原加载器", async (message, path) => {
      const error = new TypeError(`${message} ${path}`);
      const load = vi
        .fn()
        .mockImplementationOnce(() => viteFailure(error))
        .mockResolvedValue("ok");
      fetcher.mockResolvedValue(new Response("content"));
      const result = recovery.loadChunk(load);
      await vi.runAllTimersAsync();
      expect(reload).not.toHaveBeenCalled();
      expect(window.sessionStorage.getItem("bakagame:chunk-retry")).toBeNull();
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(
        new URL(path, window.location.href).href,
        expect.objectContaining({ cache: "reload", mode: "same-origin", redirect: "error" })
      );
      await expect(result).resolves.toBe("ok");
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("刷新缓存仍被拒绝时保留原始分块异常，不再反复请求或重载", async () => {
      window.sessionStorage.setItem("bakagame:chunk-retry", "1");
      const error = new TypeError("Failed to fetch dynamically imported module: /assets/page.js");
      const load = vi.fn(() => viteFailure(error));
      fetcher.mockResolvedValue(new Response(null, { status: 403 }));
      const rejected = expect(recovery.loadChunk(load)).rejects.toBe(error);
      await vi.runAllTimersAsync();
      await rejected;
      expect(load).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect((error.cause as Error).stack).toContain("ChunkRecovery.test.ts");
      expect(reload).not.toHaveBeenCalled();
    });

    it("并发导入只更新一次缓存，读完响应两边才继续，下一次故障仍可恢复", async () => {
      const body = new TransformStream<Uint8Array>();
      fetcher
        .mockResolvedValueOnce(new Response(body.readable))
        .mockResolvedValueOnce(new Response("ok"));
      const attempt = () => {
        const error = new TypeError("Failed to fetch dynamically imported module: /assets/page.js");
        const load = vi
          .fn()
          .mockImplementationOnce(() => viteFailure(error))
          .mockResolvedValue("ok");
        return { load, result: recovery.loadChunk(load) };
      };
      const first = attempt();
      const second = attempt();
      await vi.runAllTimersAsync();
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(first.load).toHaveBeenCalledTimes(1);
      expect(second.load).toHaveBeenCalledTimes(1);
      await body.writable.close();
      await expect(Promise.all([first.result, second.result])).resolves.toEqual(["ok", "ok"]);
      const next = attempt();
      await vi.runAllTimersAsync();
      await expect(next.result).resolves.toBe("ok");
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it("补载中断仍抛出原始错误，保留原响应状态", async () => {
      const error = new TypeError("Failed to fetch dynamically imported module: /assets/page.js");
      fetcher.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
      const rejected = expect(recovery.loadChunk(() => viteFailure(error))).rejects.toBe(error);
      await vi.runAllTimersAsync();
      await rejected;
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(recovery.getChunkFailure(error)).toMatchObject({ kind: "chunk_js", status: 403 });
    });

    it.each([200, 403])("入口返回 %i 时仅补载本轮仍被拒绝的入口及依赖", async (status) => {
      const entries = new Map<
        string,
        { responseStatus: number; startTime: number; initiatorType: string }[]
      >();
      const links: HTMLLinkElement[] = [];
      const preload = (
        path: string,
        startTime: number,
        statuses: number[],
        initiatorType = "script"
      ) => {
        const link = document.createElement("link");
        link.rel = "modulepreload";
        link.href = path;
        document.head.append(link);
        links.push(link);
        entries.set(
          link.href,
          statuses.map((responseStatus) => ({ startTime, initiatorType, responseStatus }))
        );
        return link.href;
      };
      vi.stubGlobal("performance", { getEntriesByName: (href: string) => entries.get(href) ?? [] });
      try {
        preload("/assets/previous.js", 1, [403]);
        const page = preload("/assets/page.js", 2, [status], "link");
        const dependency = preload("/assets/shared.js", 3, [403, 403]);
        const another = preload("/assets/another.js", 4, [], "link");
        const recovered = preload("/assets/recovered-during-wait.js", 3, [403]);
        preload("/assets/recovered.js", 3, [403, 200]);
        preload("/assets/check.js", 3, [403], "fetch");
        preload("https://example.org/assets/foreign.js", 3, [403]);
        const error = new TypeError(`Failed to fetch dynamically imported module: ${page}`);
        const load = vi
          .fn()
          .mockImplementationOnce(() => viteFailure(error))
          .mockResolvedValue("ok");
        fetcher.mockImplementation(async () => new Response("content"));
        const result = recovery.loadChunk(load);
        // 同批请求可能在入口报错后才结束，等待重试时另一个模块已自行恢复。
        entries.set(another, [{ responseStatus: 403, startTime: 4, initiatorType: "link" }]);
        entries.set(recovered, [{ responseStatus: 200, startTime: 5, initiatorType: "script" }]);
        preload("/assets/unrelated.js", 6, [403]);
        await vi.runAllTimersAsync();
        expect(reload).not.toHaveBeenCalled();
        const expected = status === 403 ? [page, dependency, another] : [dependency, another];
        expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(expected.sort());
        expect(recovery.getChunkFailure(error)).toMatchObject({
          status,
          dependencyStatus: 403,
        });
        await expect(result).resolves.toBe("ok");
      } finally {
        for (const link of links) link.remove();
      }
    });

    it.each(["https://example.org/assets/page.js", "/api/test.js", "/assets/page.js?x=1"])(
      "不按异常文案额外请求 %s",
      async (address) => {
        window.sessionStorage.setItem("bakagame:chunk-retry", "1");
        const error = new TypeError(`Failed to fetch dynamically imported module: ${address}`);
        const load = vi
          .fn()
          .mockImplementationOnce(() => viteFailure(error))
          .mockResolvedValue("ok");
        const result = recovery.loadChunk(load);
        await vi.runAllTimersAsync();
        await expect(result).resolves.toBe("ok");
        expect(fetcher).not.toHaveBeenCalled();
      }
    );
  });

  it("重载过后 CSS 可原位恢复，并且不再刷新页面", async () => {
    window.sessionStorage.setItem("bakagame:chunk-retry", "1");
    const module = { default: "page" };
    const load = vi
      .fn()
      .mockImplementationOnce(() =>
        viteFailure(new Error("Unable to preload CSS for /assets/page.css"))
      )
      .mockResolvedValue(module);
    await expect(recovery.loadChunk(load)).resolves.toBe(module);
    expect(load).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it("断网不消耗重载机会，网络恢复再补载一次", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const load = vi
        .fn()
        .mockImplementationOnce(() =>
          viteFailure(new TypeError("Failed to fetch dynamically imported module: /assets/page.js"))
        )
        .mockResolvedValue("ok");
      const result = recovery.loadChunk(load);
      await Promise.resolve();
      expect(window.sessionStorage.getItem("bakagame:chunk-retry")).toBeNull();
      expect(load).toHaveBeenCalledTimes(1);
      online.mockReturnValue(true);
      window.dispatchEvent(new Event("online"));
      await expect(result).resolves.toBe("ok");
      expect(load).toHaveBeenCalledTimes(2);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it("禁用会话存储时可补载样式，且不自动重载", async () => {
    const storage = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    try {
      const load = vi
        .fn()
        .mockImplementationOnce(() =>
          viteFailure(new Error("Unable to preload CSS for /assets/page.css"))
        )
        .mockResolvedValue("ok");
      await expect(recovery.loadChunk(load)).resolves.toBe("ok");
      expect(reload).not.toHaveBeenCalled();
    } finally {
      storage.mockRestore();
    }
  });

  it("首次模块执行报错也不能当成下载失败去刷新", async () => {
    const error = new Error("加载模块时执行失败");
    await expect(recovery.loadChunk(() => viteFailure(error))).rejects.toBe(error);
    expect(reload).not.toHaveBeenCalled();
  });

  it("持续下载失败时保留最终原始错误和下载前的业务调用栈", async () => {
    window.sessionStorage.setItem("bakagame:chunk-retry", "1");
    const error = new TypeError("Failed to fetch dynamically imported module: /assets/page.js");
    const load = vi.fn(() => viteFailure(error));
    await expect(recovery.loadChunk(load)).rejects.toBe(error);
    expect(load).toHaveBeenCalledTimes(2);
    expect((error.cause as Error).stack).toContain("ChunkRecovery.test.ts");
    expect(reload).not.toHaveBeenCalled();
  });

  it("不重试业务异常、普通网络请求或仅有相似文案的错误", async () => {
    window.sessionStorage.setItem("bakagame:chunk-retry", "1");
    const failure = new TypeError("Failed to fetch");
    const load = vi.fn(() => viteFailure(failure));
    await expect(recovery.loadChunk(load)).rejects.toBe(failure);
    expect(load).toHaveBeenCalledTimes(1);
    const ordinary = vi
      .fn()
      .mockRejectedValue(new Error("Unable to preload CSS for /assets/a.css"));
    await expect(recovery.loadChunk(ordinary)).rejects.toThrow("Unable to preload");
    expect(ordinary).toHaveBeenCalledTimes(1);
  });

  it("平时原样返回模块", async () => {
    const module = { default: "page" };
    await expect(recovery.loadChunk(() => Promise.resolve(module))).resolves.toBe(module);
  });

  it("自愈重载触发后，被取消的导入不解析成 undefined 往下传，而是挂起等重载", async () => {
    const pending = recovery.loadChunk(() => failingImport<{ default: string }>());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await settledWithin(pending)).toBe(false);
  });

  it("取成员的写法在重载进行中也不会抛「Cannot read properties of undefined」", async () => {
    const member = (async () => (await recovery.loadChunk(() => failingImport<{ x: 1 }>())).x)();
    expect(await settledWithin(member)).toBe(false);
  });

  it("重载进行中的导入失败同样挂起", async () => {
    dispatchPreloadError();
    const pending = recovery.loadChunk(() => Promise.reject(new Error("late failure")));
    expect(await settledWithin(pending)).toBe(false);
  });

  it("没有在重载（自愈已用过）时失败照常抛出，交给错误出口与上报", async () => {
    window.sessionStorage.setItem("bakagame:chunk-retry", "1");
    await expect(recovery.loadChunk(() => failingImport())).rejects.toThrow(
      "Failed to fetch dynamically imported module"
    );
    expect(reload).not.toHaveBeenCalled();
  });

  describe("提前下载分块", () => {
    it("失败不重载、不抛出，也不用掉那次重载机会", async () => {
      await expect(recovery.prefetchChunk(() => failingImport())).resolves.toBeUndefined();
      expect(reload).not.toHaveBeenCalled();

      // 真点下去仍失败：照常自愈。
      const opening = recovery.loadChunk(() => failingImport<object>());
      expect(await settledWithin(opening)).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("预取途中已经点了进去：失败按正式打开处理", async () => {
      let fail!: () => void;
      const gate = new Promise<void>((resolve) => (fail = resolve));
      const load = () => gate.then(() => failingImport<object>());
      const prefetch = recovery.prefetchChunk(load);
      const opening = recovery.loadChunk(load);
      fail();
      await prefetch;
      expect(await settledWithin(opening)).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});
