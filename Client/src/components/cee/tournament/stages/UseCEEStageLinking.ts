import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { useMotionValue, type MotionValue } from "framer-motion";

/** 挪动不到这么多像素算点了一下，不算拖。 */
const DRAG_PX = 4;
/** 拖到画布左右两边这么近时，图自己往那边滚，每帧滚这么多。 */
const EDGE_PX = 64;
const SCROLL_PX = 10;

export interface StagePull {
  from: string;
  /** 此刻停在哪张卡上。 */
  over: string | null;
}
interface HandleProps {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onClick: () => void;
}
export interface StageLinking {
  /** 正在拖线；没在拖为 null。 */
  pull: StagePull | null;
  /** 线画在这个图层上，坐标也以它为准。 */
  surface: RefObject<SVGSVGElement | null>;
  path: MotionValue<string>;
  handleProps: (from: string) => HandleProps;
}

const stageAt = (x: number, y: number) =>
  document
    .elementsFromPoint(x, y)
    .map((element) => element.closest<HTMLElement>("[data-stage]")?.dataset.stage)
    .find(Boolean) ?? null;

/**
 * 卡片右缘的接线圆点：点一下是在后面加一个阶段，按住拖到另一张卡上是接过去。
 * 拖着的线跟着指针走，不经过 React；只有停到另一张卡上才重画卡片。
 */
export function useCEEStageLinking({
  accepts,
  onLink,
  onAdd,
}: {
  accepts: (from: string, to: string) => boolean;
  onLink: (from: string, to: string) => void;
  onAdd: (after: string) => void;
}): StageLinking {
  const [pull, setPull] = useState<StagePull | null>(null);
  const surface = useRef<SVGSVGElement>(null);
  const path = useMotionValue("");
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const draw = (handle: HTMLElement, x: number, y: number) => {
    const box = surface.current?.getBoundingClientRect();
    if (!box) return;
    const from = handle.getBoundingClientRect();
    const start = { x: from.x + from.width / 2 - box.x, y: from.y + from.height / 2 - box.y };
    const end = { x: x - box.x, y: y - box.y };
    const reach = Math.max(from.width, Math.abs(end.x - start.x) / 2);
    path.set(
      `M${start.x} ${start.y}C${start.x + reach} ${start.y} ${end.x - reach} ${end.y} ${end.x} ${end.y}`
    );
  };
  const follow = (handle: HTMLElement, from: string, x: number, y: number) => {
    draw(handle, x, y);
    const over = stageAt(x, y);
    setPull((current) => (current?.over === over ? current : { from, over }));
    // 停在边上不动时也要接着滚，所以自己续下一帧。
    cancelAnimationFrame(frame.current);
    const scroller = surface.current?.closest<HTMLElement>("[role=region]");
    const box = scroller?.getBoundingClientRect();
    if (!scroller || !box) return;
    const step = x > box.right - EDGE_PX ? SCROLL_PX : x < box.left + EDGE_PX ? -SCROLL_PX : 0;
    const before = scroller.scrollLeft;
    scroller.scrollLeft += step;
    if (scroller.scrollLeft !== before)
      frame.current = requestAnimationFrame(() => follow(handle, from, x, y));
  };
  const stop = () => {
    cancelAnimationFrame(frame.current);
    pressed.current = null;
    setPull(null);
  };
  return {
    pull,
    surface,
    path,
    handleProps: (from) => ({
      onPointerDown: (event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pressed.current = { x: event.clientX, y: event.clientY };
        dragged.current = false;
      },
      onPointerMove: (event) => {
        const origin = pressed.current;
        if (!origin) return;
        const { clientX: x, clientY: y } = event;
        if (!dragged.current && Math.hypot(x - origin.x, y - origin.y) < DRAG_PX) return;
        dragged.current = true;
        follow(event.currentTarget, from, x, y);
      },
      onPointerUp: () => {
        if (pull?.over && accepts(from, pull.over)) onLink(from, pull.over);
        stop();
      },
      onPointerCancel: stop,
      onKeyDown: (event) => {
        if (event.key === "Escape" && pressed.current) stop();
      },
      // 拖完松手也会冒出一次点击，那一次不算。
      onClick: () => {
        if (!dragged.current) onAdd(from);
        dragged.current = false;
      },
    }),
  };
}
