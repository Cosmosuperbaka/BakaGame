/** 两次绘制至少隔这么久：高刷新率屏幕上雪不必跟到 144 帧。 */
const MIN_FRAME_MS = 12;
/** 单帧推进的上限：切回标签页、断点调试之后不让雪瞬移。 */
const MAX_STEP_MS = 64;
/** 每攒够这么多帧评一次快慢；平均间隔超过阈值（约 42 帧每秒）算慢，连着慢两次才减量。 */
const SAMPLE_FRAMES = 45;
const SLOW_FRAME_MS = 24;
const SLOW_WINDOWS = 2;

/**
 * 逐帧驱动落雪：标签页藏起来就停、回来接着下，连续掉帧时通知减量。返回停止函数。
 * 只管调度，不认识画布。
 */
export function runSnowLoop({
  onFrame,
  onSlow,
}: {
  onFrame: (seconds: number) => void;
  onSlow: () => void;
}): () => void {
  let handle: number | null = null;
  let drawnAt: number | null = null;
  let tickedAt: number | null = null;
  let frames = 0;
  let elapsed = 0;
  let slowWindows = 0;

  const govern = (interval: number) => {
    // 切换标签页、系统休眠造成的长间隔不是掉帧
    if (interval > 500) return;
    frames += 1;
    elapsed += interval;
    if (frames < SAMPLE_FRAMES) return;
    slowWindows = elapsed / frames > SLOW_FRAME_MS ? slowWindows + 1 : 0;
    frames = 0;
    elapsed = 0;
    if (slowWindows < SLOW_WINDOWS) return;
    slowWindows = 0;
    onSlow();
  };

  const tick = (now: number) => {
    handle = requestAnimationFrame(tick);
    if (tickedAt !== null) govern(now - tickedAt);
    tickedAt = now;
    if (drawnAt !== null && now - drawnAt < MIN_FRAME_MS) return;
    const seconds = drawnAt === null ? 0 : Math.min(MAX_STEP_MS, now - drawnAt) / 1000;
    drawnAt = now;
    onFrame(seconds);
  };

  const stop = () => {
    if (handle !== null) cancelAnimationFrame(handle);
    handle = null;
    drawnAt = null;
    tickedAt = null;
  };
  const sync = () => {
    if (document.visibilityState === "hidden") stop();
    else if (handle === null) handle = requestAnimationFrame(tick);
  };
  sync();
  document.addEventListener("visibilitychange", sync);
  return () => {
    document.removeEventListener("visibilitychange", sync);
    stop();
  };
}
