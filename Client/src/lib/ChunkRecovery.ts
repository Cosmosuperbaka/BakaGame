import { reserveSessionRecovery } from "@/lib/SessionRecovery";

/** 分块加载失败自愈的恢复点位：同一会话只自动重载一次。 */
const CHUNK_RECOVERY_KEY = "bakagame:chunk-retry";

/** 自愈重载已经发起：页面马上会重新加载，此后的分块失败与它们的连带错误都不再当真。 */
let reloading = false;

// 只认 Vite 本次派发的下载异常，不把模块执行错误或普通 API 请求失败当成分块故障。
const failedDownloads = new WeakSet<Error>();
const DOWNLOAD_FAILURE =
  /^(?:Unable to preload CSS for |Failed to fetch dynamically imported module:|error loading dynamically imported module:|Importing a module script failed\.?$)/i;

/** 自愈重载是否已经发起。上报与错误界面据此识别「重载前的连带错误」。 */
export const isChunkRecoveryReloading = (): boolean => reloading;

/** 单测重置辅助函数：「重载进行中」是模块级状态，真实页面只会随重载清空。 */
export const resetChunkRecoveryForTest = (): void => {
  reloading = false;
};

/**
 * 页面分块下载失败（发布后旧页面请求已被清掉的哈希文件、边缘节点抖动）重载即可恢复。
 * 构建产物的预加载助手在动态导入或依赖预加载失败时先派发可取消的 `vite:preloadError`，
 * 没人取消才会把错误抛出去。这里在会话级一次性门闩放行时取消它并重载；重载发起后，
 * 同时失败的其它分块也一并取消，等同一次重载。门闩已用过（重载后仍失败）或存储被禁用时
 * 不取消事件。离线时保留当前页面和重载机会。无法重载时仅对下载失败原位再试一次。
 *
 * 取消的代价是那次动态导入解析成 `undefined`（助手吞掉错误、不返回模块），所以应用里的
 * 动态导入一律经 {@link loadChunk}：重载进行中它把这类导入挂起，不让「取不到成员」的
 * 连带错误冒出来。开发服务器没有预加载助手，因此开发态不自愈。
 *
 * 返回卸载函数（测试用）。
 */
export const installChunkLoadRecovery = (): (() => void) => {
  const onPreloadError = (event: Event) => {
    if (reloading) {
      event.preventDefault();
      return;
    }
    const error: unknown = (event as Event & { payload?: unknown }).payload;
    if (error !== undefined && !(error instanceof Error && DOWNLOAD_FAILURE.test(error.message)))
      return;
    if (!navigator.onLine || !reserveSessionRecovery(CHUNK_RECOVERY_KEY)) {
      if (error instanceof Error) failedDownloads.add(error);
      return;
    }
    event.preventDefault();
    reloading = true;
    window.location.reload();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
};

export const isChunkDownloadFailure = (error: unknown): error is Error =>
  error instanceof Error && failedDownloads.has(error);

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

async function downloadChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (reloading || !isChunkDownloadFailure(error)) throw error;
    // 由构建助手替换失败的样式表并复用并发请求，不拼接 URL 或绕开模块加载器。
    await waitForDownload();
    if (reloading || !navigator.onLine) throw error;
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
  try {
    const module = await downloadChunk(load);
    return module === undefined && reloading ? pending : module;
  } catch (error) {
    if (reloading) return pending;
    if (isChunkDownloadFailure(error) && !("cause" in error) && Object.isExtensible(error)) {
      Object.defineProperty(error, "cause", { value: origin, configurable: true, writable: true });
    }
    throw error;
  }
}
