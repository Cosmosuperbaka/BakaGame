import { createPromiseCache } from "@/lib/PromiseCache";
import { reserveSessionRecovery } from "@/lib/SessionRecovery";

/** 分块加载失败自愈的恢复点位：同一会话只自动重载一次。 */
const CHUNK_RECOVERY_KEY = "bakagame:chunk-retry";

/** 自愈重载已经发起：页面马上会重新加载，此后的分块失败与它们的连带错误都不再当真。 */
let reloading = false;

/** 正等着用的分块加载数，与只是提前取一取的加载数。 */
let wanted = 0;
let prefetching = 0;

interface ChunkFailure {
  kind: "chunk_js" | "chunk_css";
  status?: number;
  dependencyStatus?: number;
  refresh?: () => Promise<boolean>;
}

// 只认 Vite 本次派发的下载异常，不把模块执行错误或普通 API 请求失败当成分块故障。
const failedDownloads = new WeakMap<Error, ChunkFailure>();
const DOWNLOAD_FAILURE =
  /^(?:Unable to preload CSS for |Failed to fetch dynamically imported module:|error loading dynamically imported module:|Importing a module script failed\.?$)/i;

const lastResource = (href: string) =>
  performance.getEntriesByName(href, "resource").at(-1) as PerformanceResourceTiming | undefined;

/** 只更新本站构建输出的无参数脚本和样式，异常文案不能决定任意请求地址。 */
const isChunkUrl = (url: URL): boolean =>
  url.origin === window.location.origin &&
  /^\/assets\/[\w.-]+\.(?:js|css)$/.test(url.pathname) &&
  url.href === url.origin + url.pathname;

/**
 * import() 报错只会点名入口，入口和同批预载的依赖都可能被拒绝。
 * 报错时固定预载地址，避免等待重试时把后来打开的页面也算进来。
 */
const preloadedScripts = (entryHref: string): string[] => {
  const scripts = new Set<string>();
  for (const { href } of document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]')) {
    if (href === entryHref || !href.endsWith(".js")) continue;
    if (URL.canParse(href) && isChunkUrl(new URL(href))) scripts.add(href);
  }
  return [...scripts];
};

/** 在补载之前记录原响应，避免后来的请求覆盖异常对应的状态。 */
const describeFailure = (
  error: Error,
  refresh: (url: string) => Promise<boolean>
): ChunkFailure => {
  const failure: ChunkFailure = {
    kind: error.message.startsWith("Unable to preload CSS") ? "chunk_css" : "chunk_js",
  };
  try {
    const url = new URL(error.message.split(" ").at(-1) ?? "", window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/assets/"))
      return failure;
    const entry = lastResource(url.href);
    const status = entry?.responseStatus;
    if (status !== undefined && status >= 100 && status <= 599) failure.status = status;
    if (!isChunkUrl(url)) return failure;
    if (!entry || (status !== 200 && status !== 403)) return failure;
    const scripts = failure.kind === "chunk_js" ? preloadedScripts(url.href) : [];
    const blockedDependencies = () => {
      const blocked = scripts.filter((href) => {
        const timing = lastResource(href);
        return (
          timing?.responseStatus === 403 &&
          timing.startTime >= entry.startTime &&
          (timing.initiatorType === "script" || timing.initiatorType === "link")
        );
      });
      if (blocked.length) failure.dependencyStatus = 403;
      return blocked;
    };
    if (blockedDependencies().length || status === 403) {
      failure.refresh = async () => {
        // 同批预载可能稍后才完成。补载前再核对每个地址最近一次请求的结果。
        try {
          const blocked = blockedDependencies();
          if (status === 403 && lastResource(url.href)?.responseStatus !== 200)
            blocked.push(url.href);
          return (await Promise.all(blocked.map(refresh))).every(Boolean);
        } catch {
          return false;
        }
      };
    }
  } catch {
    // 部分浏览器不提供资源计时，沿用普通下载恢复。
  }
  return failure;
};

export const getChunkFailure = (error: unknown): ChunkFailure | undefined =>
  error instanceof Error ? failedDownloads.get(error) : undefined;

/** 自愈重载是否已经发起。上报与错误界面据此识别「重载前的连带错误」。 */
export const isChunkRecoveryReloading = (): boolean => reloading;

/** 单测重置辅助函数：「重载进行中」是模块级状态，真实页面只会随重载清空。 */
export const resetChunkRecoveryForTest = (): void => {
  reloading = false;
  wanted = 0;
  prefetching = 0;
};

/**
 * 页面分块下载失败（发布后旧页面请求已被清掉的哈希文件、边缘节点抖动）重载即可恢复。
 * 构建产物的预加载助手在动态导入或依赖预加载失败时先派发可取消的 `vite:preloadError`，
 * 没人取消才会把错误抛出去。这里在会话级一次性门闩放行时取消它并重载；重载发起后，
 * 同时失败的其它分块也一并取消，等同一次重载。门闩已用过（重载后仍失败）或存储被禁用时
 * 不取消事件。离线或同源分块返回 403 时保留当前页面和重载机会，交给下载入口原位恢复。
 *
 * 取消的代价是那次动态导入解析成 `undefined`（助手吞掉错误、不返回模块），所以应用里的
 * 动态导入一律经 {@link loadChunk}：重载进行中它把这类导入挂起，不让「取不到成员」的
 * 连带错误冒出来。开发服务器没有预加载助手，因此开发态不自愈。
 *
 * 返回卸载函数（测试用）。
 */
export const installChunkLoadRecovery = (fetcher: typeof fetch = fetch): (() => void) => {
  // 多个导入可能同时依赖同一分块。只共享在途请求，之后的故障要能重新恢复。
  const refreshes = createPromiseCache<string, boolean>((url) =>
    refreshChunk(url, fetcher).finally(() => refreshes.invalidate(url))
  );
  const onPreloadError = (event: Event) => {
    if (reloading) {
      event.preventDefault();
      return;
    }
    // 只是提前取一取的失败不值得整页重载：人还没点，刷新反而打断他。真点下去时照常恢复。
    if (prefetching && !wanted) return;
    const error: unknown = (event as Event & { payload?: unknown }).payload;
    if (error !== undefined) {
      if (!(error instanceof Error && DOWNLOAD_FAILURE.test(error.message))) return;
      const failure = describeFailure(error, refreshes.get);
      failedDownloads.set(error, failure);
      if (failure.refresh) return;
    }
    if (!navigator.onLine || !reserveSessionRecovery(CHUNK_RECOVERY_KEY)) return;
    event.preventDefault();
    reloading = true;
    window.location.reload();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
};

/** 离线时等网络恢复。等待有上限，超时仍由原来的错误出口提供手动刷新。 */
const waitForDownload = (): Promise<void> =>
  new Promise((resolve) => {
    if (navigator.onLine) {
      setTimeout(resolve, 250);
      return;
    }
    const finish = () => {
      window.removeEventListener("online", finish);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 5_000);
    window.addEventListener("online", finish, { once: true });
  });

/** 重复 import 可能一直读到同一份 403。完整读完新响应以更新 HTTP 缓存，内容仍只由原加载器执行。 */
const refreshChunk = async (url: string, fetcher: typeof fetch): Promise<boolean> => {
  try {
    const response = await fetcher(url, {
      cache: "reload",
      mode: "same-origin",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    await response.blob();
    return true;
  } catch {
    // 补载的超时或中断不能替换原分块异常。
    return false;
  }
};

async function downloadChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const failure = getChunkFailure(error);
    if (reloading || !failure) throw error;
    await waitForDownload();
    if (reloading || !navigator.onLine) throw error;
    if (failure.refresh && (!(await failure.refresh()) || reloading)) throw error;
    // 由构建助手替换失败的样式表并复用并发请求，不拼接 URL 或绕开模块加载器。
    return load();
  }
}

/**
 * 应用里动态导入的唯一入口：`loadChunk(() => import("..."))`。
 *
 * 平时原样返回模块。自愈重载发起之后，被取消的导入解析成 `undefined`，
 * 直接取成员会抛「Cannot read properties of undefined」，被路由错误出口上报并闪出错误界面；
 * 这里改为永远挂起：路由导航停在原页或加载占位上，懒加载组件停在 Suspense 占位上，
 * 直到页面重新加载。重载期间的失败同样挂起，理由相同。
 */
export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  // 浏览器的动态导入可能没有帧，CSS 错误也可能只指向打包助手。跨异步边界前留下业务调用点。
  const origin = new Error("页面分块加载入口");
  const pending = new Promise<T>(() => {});
  wanted += 1;
  try {
    const module = await downloadChunk(load);
    return module === undefined && reloading ? pending : module;
  } catch (error) {
    if (reloading) return pending;
    if (
      error instanceof Error &&
      failedDownloads.has(error) &&
      !("cause" in error) &&
      Object.isExtensible(error)
    ) {
      Object.defineProperty(error, "cause", { value: origin, configurable: true, writable: true });
    }
    throw error;
  } finally {
    wanted -= 1;
  }
}

/**
 * 多半马上要用时提前下载分块（悬停、聚焦入口），浏览器随后的正式导入直接命中。
 * 失败不声张：不重试、不触发自愈重载、不留下未处理的拒绝，正式打开时再走 {@link loadChunk} 的恢复。
 */
export async function prefetchChunk(load: () => Promise<unknown>): Promise<void> {
  prefetching += 1;
  try {
    await load();
  } catch {
    // 见上。
  } finally {
    prefetching -= 1;
  }
}
