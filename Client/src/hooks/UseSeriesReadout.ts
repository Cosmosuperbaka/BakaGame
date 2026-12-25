import {
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useSpring } from "framer-motion";
import { uptimeGlide } from "@/lib/motion/NamedMoves";

type Source = "pointer" | "touch" | "keyboard";

/** 方向键与 Home / End 对应的目标格；不是这几个键返回 null。 */
const keyTarget = (key: string, current: number, total: number): number | null => {
  if (key === "ArrowLeft") return current - 1;
  if (key === "ArrowRight") return current + 1;
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  return null;
};

const remInPixels = () =>
  Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/**
 * 左旧右新的一排格子（在线率条带、走势柱图）逐格看数：悬停、触屏点按与方向键共用一份说明。
 *
 * 说明与选中框各只有一份 DOM，顺着指针在格子之间滑动，格子再多也不产生一堆浮层。
 * 触屏点按一格后说明固定显示、点到外面才收起：手指抬起时浏览器会补发 pointerleave，必须忽略它，
 * 否则说明只在按下期间可见。
 *
 * `rootRef` 挂在「点到外面」所指的外框上，`trackRef` 挂在格子的容器上；格子按顺序带 `data-cell`。
 * 说明的宽度按 rem 给，靠边时按它往里收，不越过两端。
 */
export function useSeriesReadout({ count, tooltipRem }: { count: number; tooltipRem: number }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const hoveringRef = useRef(false);
  const [active, setActive] = useState<{ index: number; width: number; source: Source } | null>(
    null
  );
  const tipX = useSpring(0, uptimeGlide);
  const markX = useSpring(0, uptimeGlide);

  const show = (index: number, cell: HTMLElement, source: Source) => {
    const track = trackRef.current;
    if (!track) return;
    const half = (tooltipRem * remInPixels()) / 2;
    const center = cell.offsetLeft + cell.offsetWidth / 2;
    const clamped = Math.min(Math.max(center, half), Math.max(half, track.offsetWidth - half));
    // 刚移入时直接落位，之后在格子之间才滑动：从上一次离开的地方飘过来没有成因。
    if (hoveringRef.current) {
      tipX.set(clamped);
      markX.set(cell.offsetLeft);
    } else {
      tipX.jump(clamped);
      markX.jump(cell.offsetLeft);
    }
    hoveringRef.current = true;
    setActive({ index, width: cell.offsetWidth, source });
  };

  const dismiss = () => {
    hoveringRef.current = false;
    setActive(null);
  };

  /** 键盘定位到第 `index` 格（夹在有效范围内）。 */
  const focusCell = (index: number) => {
    const target = Math.min(Math.max(index, 0), count - 1);
    const element = trackRef.current?.querySelectorAll<HTMLElement>("[data-cell]")[target];
    if (element) show(target, element, "keyboard");
  };

  const onFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
    // 鼠标点击聚焦不弹说明（悬停已经在管）；只有键盘聚焦才从最新一格开始。
    let keyboard = true;
    try {
      keyboard = event.currentTarget.matches(":focus-visible");
    } catch {
      // 不认识 :focus-visible 的环境一律按键盘处理。
    }
    if (keyboard && !hoveringRef.current && count > 0) focusCell(count - 1);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (count === 0) return;
    if (event.key === "Escape") {
      dismiss();
      return;
    }
    const target = keyTarget(event.key, active?.index ?? count - 1, count);
    if (target === null) return;
    event.preventDefault();
    focusCell(target);
  };

  // 触屏固定显示的说明没有「移开」这回事：点到外面才收起。
  const touchPinned = active?.source === "touch";
  useEffect(() => {
    if (!touchPinned) return;
    const onDocumentPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        hoveringRef.current = false;
        setActive(null);
      }
    };
    document.addEventListener("pointerdown", onDocumentPointerDown);
    return () => document.removeEventListener("pointerdown", onDocumentPointerDown);
  }, [touchPinned]);

  return {
    /** 正在看的那一格；数据换了一批、下标越界时由调用处按空处理。 */
    active,
    tipX,
    markX,
    rootRef,
    trackRef,
    onRootPointerLeave: (event: ReactPointerEvent) => {
      if (event.pointerType !== "touch") dismiss();
    },
    onCellPointerEnter: (index: number) => (event: ReactPointerEvent<HTMLElement>) =>
      show(index, event.currentTarget, event.pointerType === "touch" ? "touch" : "pointer"),
    onFocus,
    onBlur: dismiss,
    onKeyDown,
  };
}
