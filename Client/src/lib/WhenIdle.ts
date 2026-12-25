/** 再忙也最多等这么久（毫秒）：机器一直没有空闲时，晚一点做也比不做强。 */
const IDLE_TIMEOUT_MS = 3_000;

/** 页面载入完成后、浏览器空闲时再做，不与首屏资源抢带宽与主线程。 */
export const whenIdle = (task: () => void): void => {
  const run = (): void => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS });
    } else {
      window.setTimeout(task, 1);
    }
  };
  if (document.readyState === "complete") run();
  else window.addEventListener("load", run, { once: true });
};
