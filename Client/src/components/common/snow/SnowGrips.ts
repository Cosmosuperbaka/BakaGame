import type { SnowBalls, SnowHandle } from "./SnowBalls";

/** 从按下到松手挪动不到这么多就只是点了一下，不是要抓雪球。 */
const CLICK_SLOP = 4;

interface Hold {
  pointerId: number;
  /** 抓着的地方离球心多远：雪球不会一把跳到指针正下方。 */
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
  moved: boolean;
}

/** 雪球底下的内容。 */
const beneath = (host: HTMLElement, { clientX, clientY }: MouseEvent) =>
  document.elementsFromPoint(clientX, clientY).find((element) => !host.contains(element)) ?? null;

/** 把点击交给雪球底下的内容：雪只是装饰，不替按钮和链接挡点击。 */
function clickThrough(host: HTMLElement, event: MouseEvent): void {
  const { clientX, clientY } = event;
  beneath(host, event)?.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX, clientY })
  );
}

/** 滚轮也交给底下：把手不在页面的滚动容器里，指针停在雪球上时页面本来滚不动。 */
function scrollThrough(host: HTMLElement, event: WheelEvent): void {
  for (let element = beneath(host, event); element; element = element.parentElement) {
    const { scrollLeft, scrollTop } = element;
    element.scrollBy({ left: event.deltaX, top: event.deltaY, behavior: "instant" });
    if (element.scrollLeft !== scrollLeft || element.scrollTop !== scrollTop) return;
  }
}

/**
 * 雪球的把手：每个抓得住的雪球上盖一块同样大小的透明区域，只有它们接指针，画布与积雪照旧不接。
 * 位置每帧跟着雪球走；按下拖动就是抓起来，单纯点一下仍然落到下面的内容上。
 */
export class SnowGrips {
  private readonly grips = new Map<string, HTMLElement>();
  private readonly holds = new Map<HTMLElement, Hold>();
  private readonly host: HTMLElement;
  private readonly balls: SnowBalls;

  constructor(host: HTMLElement, balls: SnowBalls) {
    this.host = host;
    this.balls = balls;
  }

  /** 让把手跟上此刻的雪球：多退少补。 */
  sync(): void {
    const handles = this.balls.handles();
    const live = new Set(handles.map(({ key }) => key));
    for (const [key, grip] of this.grips) if (!live.has(key)) this.discard(key, grip);
    for (const handle of handles) this.place(handle);
  }

  dispose(): void {
    for (const [key, grip] of this.grips) this.discard(key, grip);
  }

  private discard(key: string, grip: HTMLElement): void {
    grip.remove();
    this.holds.delete(grip);
    this.grips.delete(key);
  }

  private place({ key, x, y, radius }: SnowHandle): void {
    let grip = this.grips.get(key);
    if (!grip) {
      grip = this.create();
      this.grips.set(key, grip);
      this.host.append(grip);
    }
    const size = `${Math.round(radius * 2)}px`;
    if (grip.style.width !== size) Object.assign(grip.style, { width: size, height: size });
    grip.style.transform = `translate(${(x - radius).toFixed(1)}px, ${(y - radius).toFixed(1)}px)`;
  }

  private create(): HTMLElement {
    const grip = document.createElement("div");
    grip.className = "snow-grip";
    grip.addEventListener("pointerdown", (event) => this.take(grip, event));
    grip.addEventListener("pointermove", (event) => this.move(grip, event));
    grip.addEventListener("pointerup", (event) => this.letGo(grip, event));
    grip.addEventListener("pointercancel", (event) => this.letGo(grip, event));
    // 不抢输入框的焦点，也不在拖动时选中文字
    grip.addEventListener("mousedown", (event) => event.preventDefault());
    grip.addEventListener("wheel", (event) => scrollThrough(this.host, event), { passive: true });
    grip.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!grip.hasAttribute("data-moved")) clickThrough(this.host, event);
    });
    return grip;
  }

  private keyOf(grip: HTMLElement): string | undefined {
    for (const [key, element] of this.grips) if (element === grip) return key;
    return undefined;
  }

  private take(grip: HTMLElement, event: PointerEvent): void {
    grip.removeAttribute("data-moved");
    const key = this.keyOf(grip);
    if (event.button !== 0 || this.holds.has(grip) || !key) return;
    const handle = this.balls.handles().find((item) => item.key === key);
    if (!handle) return;
    grip.setPointerCapture(event.pointerId);
    this.holds.set(grip, {
      pointerId: event.pointerId,
      offsetX: handle.x - event.clientX,
      offsetY: handle.y - event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    });
  }

  private move(grip: HTMLElement, event: PointerEvent): void {
    const hold = this.holds.get(grip);
    const key = this.keyOf(grip);
    if (!hold || hold.pointerId !== event.pointerId || !key) return;
    if (!hold.moved) {
      const far = Math.hypot(event.clientX - hold.startX, event.clientY - hold.startY);
      if (far < CLICK_SLOP) return;
      const held = this.balls.grab(key);
      if (!held) return;
      hold.moved = true;
      grip.setAttribute("data-moved", "");
      // 摘下来的头换了身份，把手跟过去
      this.grips.delete(key);
      this.grips.set(held, grip);
      this.balls.carry(held, event.clientX + hold.offsetX, event.clientY + hold.offsetY);
      return;
    }
    this.balls.carry(key, event.clientX + hold.offsetX, event.clientY + hold.offsetY);
  }

  private letGo(grip: HTMLElement, event: PointerEvent): void {
    const hold = this.holds.get(grip);
    if (!hold || hold.pointerId !== event.pointerId) return;
    this.holds.delete(grip);
    const key = this.keyOf(grip);
    if (hold.moved && key) this.balls.drop(key);
  }
}
