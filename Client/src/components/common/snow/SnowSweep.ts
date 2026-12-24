/** 指针的一小段移动，视口坐标。 */
export interface SnowStroke {
  fromX: number;
  fromY: number;
  x: number;
  y: number;
  /** 横向速度（像素每秒），向右为正。 */
  speed: number;
  target: EventTarget | null;
}

/** 两次移动隔得比这久就不连成一笔：指针离开窗口再从别处进来，中间那段没有真的划过。 */
const STROKE_GAP_MS = 120;
/** 算速度时的最短间隔：同一帧里连着两次移动不会算出天文数字。 */
const MIN_INTERVAL_MS = 8;

const listeners = new Set<(stroke: SnowStroke) => void>();
let last: { x: number; y: number; at: number } | null = null;

function follow(x: number, y: number, { timeStamp: at, target }: Event): void {
  const from = last && at - last.at <= STROKE_GAP_MS ? last : { x, y, at };
  last = { x, y, at };
  const speed = ((x - from.x) / Math.max(MIN_INTERVAL_MS, at - from.at)) * 1000;
  const stroke: SnowStroke = { fromX: from.x, fromY: from.y, x, y, speed, target };
  for (const listener of listeners) listener(stroke);
}

const onPointerMove = (event: PointerEvent) => {
  // 手指的移动走 touchmove：横着抹一下会被当成滚动手势，指针事件随即取消
  if (event.pointerType !== "touch") follow(event.clientX, event.clientY, event);
};
const onTouch = (event: TouchEvent) => {
  const touch = event.touches[0];
  if (touch) follow(touch.clientX, touch.clientY, event);
};

/** 跟随指针与手指的移动，返回停止函数。全页共用一组被动监听，只旁听、不拦截，点击与滚动照常。 */
export function trackSnowStrokes(listener: (stroke: SnowStroke) => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    last = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("touchstart", onTouch);
    window.removeEventListener("touchmove", onTouch);
  };
}

/**
 * 一笔落在 `top` 与 `bottom` 之间的那一段横向范围，没碰到时返回 null。
 * 按整段线算，不只看端点：甩得快时相邻两次移动会一上一下，中间正好越过雪。
 */
export function strokeWithin(
  { fromX, fromY, x, y }: SnowStroke,
  top: number,
  bottom: number
): { from: number; to: number } | null {
  if (Math.max(fromY, y) < top || Math.min(fromY, y) > bottom) return null;
  const at = (edge: number) => Math.min(1, Math.max(0, (edge - fromY) / (y - fromY)));
  const [start, end] = y === fromY ? [0, 1] : [at(top), at(bottom)];
  const xs = [fromX + (x - fromX) * start, fromX + (x - fromX) * end];
  return { from: Math.min(...xs), to: Math.max(...xs) };
}

/** 弹窗、抽屉与提示都挂在 body 的另一个子节点下：指针在它们上面时，底下的雪不动。 */
export function onSameLayer(host: Element, target: EventTarget | null): boolean {
  const layer = target instanceof Element ? target.closest("body > *") : null;
  return !layer || layer.contains(host);
}
