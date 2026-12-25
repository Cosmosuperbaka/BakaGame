/** 指针走过的一小段路，视口坐标。 */
export interface SnowPath {
  fromX: number;
  fromY: number;
  x: number;
  y: number;
}

export interface SnowStroke extends SnowPath {
  /** 横向速度（像素每秒），向右为正。 */
  speed: number;
  /** 不分方向有多快（像素每秒），取最近一小会儿的平均。 */
  pace: number;
  /** 横着慢慢挪是滚雪球；竖着划、或者横着一把扫过去都是扫雪；刚开始动、还看不出来时为 null。 */
  gesture: "roll" | "sweep" | null;
  target: EventTarget | null;
}

/** 两次移动隔得比这久就不连成一笔：指针离开窗口再从别处进来，中间那段没有真的划过。 */
const STROKE_GAP_MS = 120;
/** 判断横竖时往回看多长一段路（像素）：手抖出来的一两像素不会把滚雪球打断。 */
const HEADING_SPAN = 24;
/** 走过这么长才看得出方向。 */
const HEADING_MIN = 5;
/** 横向要比竖向多出这么多倍才算开始滚；已经在滚的，竖向超过横向才算停。 */
const ROLL_BIAS = 1.5;
/** 横着挪得比这慢（像素每秒）才是在推雪球；已经在推的放宽一些，手上快慢不匀不会断。 */
const ROLL_PACE = { start: 560, keep: 860 };
/** 要这样慢慢挪出这么长一段才开始推：一把扫过去的起手与收尾也慢，那不是在推。 */
const ROLL_LEAD = 14;
/** 判断快慢时往回看多久。 */
const PACE_SPAN_MS = 45;
/** 算速度时的最短间隔：同一帧里连着两次移动不会算出天文数字。 */
const MIN_INTERVAL_MS = 8;

const listeners = new Set<(stroke: SnowStroke) => void>();
let last: { x: number; y: number; at: number } | null = null;
/** 最近一段路里横向与竖向各走了多少，越早的越不算数。 */
let travel = { x: 0, y: 0 };
/** 最近一小会儿走了多长、用了多久。 */
let recent = { length: 0, ms: 0 };
/** 已经连着慢慢挪了多长。 */
let eased = 0;
let gesture: SnowStroke["gesture"] = null;

/** 从这里开始新的一笔：只记下位置，还没有划过什么。 */
function begin(x: number, y: number, at: number): void {
  last = { x, y, at };
  travel = { x: 0, y: 0 };
  recent = { length: 0, ms: 0 };
  eased = 0;
  gesture = null;
}

function readPace(length: number, ms: number): number {
  const kept = Math.exp(-ms / PACE_SPAN_MS);
  recent = { length: recent.length * kept + length, ms: recent.ms * kept + ms };
  return (recent.length / Math.max(MIN_INTERVAL_MS, recent.ms)) * 1000;
}

/** 把这一小段算进方向与快慢里。方向按走过的路程淡忘，不按时间：慢慢推和快快甩用的是同一个标准。 */
function readGesture(dx: number, dy: number, pace: number): SnowStroke["gesture"] {
  const length = Math.hypot(dx, dy);
  const kept = Math.exp(-length / HEADING_SPAN);
  travel = { x: travel.x * kept + Math.abs(dx), y: travel.y * kept + Math.abs(dy) };
  const rolling = gesture === "roll";
  eased = pace <= (rolling ? ROLL_PACE.keep : ROLL_PACE.start) ? eased + length : 0;
  if (travel.x + travel.y < HEADING_MIN) return gesture;
  if (eased === 0 || travel.x <= travel.y * (rolling ? 1 : ROLL_BIAS)) return "sweep";
  return eased >= ROLL_LEAD ? "roll" : gesture;
}

function follow(x: number, y: number, { timeStamp: at, target }: Event): void {
  if (!last || at - last.at > STROKE_GAP_MS) {
    begin(x, y, at);
    return;
  }
  const from = last;
  last = { x, y, at };
  const pace = readPace(Math.hypot(x - from.x, y - from.y), at - from.at);
  gesture = readGesture(x - from.x, y - from.y, pace);
  const speed = ((x - from.x) / Math.max(MIN_INTERVAL_MS, at - from.at)) * 1000;
  const stroke: SnowStroke = { fromX: from.x, fromY: from.y, x, y, speed, pace, gesture, target };
  for (const listener of listeners) listener(stroke);
}

const onPointerMove = (event: PointerEvent) => {
  // 手指的移动走 touchmove：横着抹一下会被当成滚动手势，指针事件随即取消
  if (event.pointerType !== "touch") follow(event.clientX, event.clientY, event);
};
const onTouchStart = ({ touches, timeStamp }: TouchEvent) => {
  const touch = touches[0];
  if (touch) begin(touch.clientX, touch.clientY, timeStamp);
};
const onTouchMove = (event: TouchEvent) => {
  const touch = event.touches[0];
  if (touch) follow(touch.clientX, touch.clientY, event);
};

/** 跟随指针与手指的移动，返回停止函数。全页共用一组被动监听，只旁听、不拦截，点击与滚动照常。 */
export function trackSnowStrokes(listener: (stroke: SnowStroke) => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    last = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchmove", onTouchMove);
  };
}

/**
 * 一笔落在 `top` 与 `bottom` 之间的那一段横向范围，没碰到时返回 null。
 * 按整段线算，不只看端点：甩得快时相邻两次移动会一上一下，中间正好越过雪。
 */
export function strokeWithin(
  { fromX, fromY, x, y }: SnowPath,
  top: number,
  bottom: number
): { from: number; to: number } | null {
  if (Math.max(fromY, y) < top || Math.min(fromY, y) > bottom) return null;
  const at = (edge: number) => Math.min(1, Math.max(0, (edge - fromY) / (y - fromY)));
  const [start, end] = y === fromY ? [0, 1] : [at(top), at(bottom)];
  const xs = [fromX + (x - fromX) * start, fromX + (x - fromX) * end];
  return { from: Math.min(...xs), to: Math.max(...xs) };
}

/** 从一笔上离某点最近的位置指向这个点的向量，以及它的长度。 */
export function awayFromStroke(
  { fromX, fromY, x, y }: SnowPath,
  pointX: number,
  pointY: number
): { x: number; y: number; distance: number } {
  const dx = x - fromX;
  const dy = y - fromY;
  const square = dx * dx + dy * dy;
  const raw = square ? ((pointX - fromX) * dx + (pointY - fromY) * dy) / square : 0;
  const along = Math.min(1, Math.max(0, raw));
  const away = { x: pointX - fromX - dx * along, y: pointY - fromY - dy * along };
  return { ...away, distance: Math.hypot(away.x, away.y) };
}

/** 弹窗、抽屉与提示都挂在 body 的另一个子节点下：指针在它们上面时，底下的雪不动。 */
export function onSameLayer(host: Element, target: EventTarget | null): boolean {
  const layer = target instanceof Element ? target.closest("body > *") : null;
  return !layer || layer.contains(host);
}
