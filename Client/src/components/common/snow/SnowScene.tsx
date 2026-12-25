import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { ledgeGrowth, snowRoll, snowSweep } from "@/lib/motion/Snowfall";
import type { SnowDensity, SnowLedgeKind } from "@/lib/Snowfall";
import { SnowEngine } from "./SnowEngine";
import { SnowGrips } from "./SnowGrips";
import { SnowGround, type SnowTrack } from "./SnowGround";
import { runSnowLoop } from "./SnowLoop";
import {
  bodyPath,
  coveredProfile,
  crestPath,
  pileCover,
  refillCover,
  snowProfile,
  sweepCover,
  type SnowCover,
} from "./SnowProfile";
import type { SnowPalette } from "./SnowSprites";
import { onSameLayer, strokeWithin, trackSnowStrokes, type SnowStroke } from "./SnowSweep";
import "./Snow.css";

/** 画布的像素密度封顶：雪本来就虚，再高只是白白多填像素。 */
const MAX_PIXEL_RATIO = 1.5;

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const subscribeReducedMotion = (notify: () => void) => {
  const query = matchMedia(REDUCED_MOTION);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReducedMotion, () => matchMedia(REDUCED_MOTION).matches);

/** 正在播放的落雪：积雪上的碎雪与雪球都交给它画。没有落雪（减弱动效）时为空，积雪也就碰不动。 */
let activeEngine: SnowEngine | null = null;
/** 页面上现有的积雪边线：掉下来的雪球与碎雪靠它知道哪里能落。 */
const tracks = new Set<SnowTrack>();
/** 本次打开页面从什么时候开始下的雪：换页后新挂载的积雪接着原来的厚度，不从零重积。 */
let snowingSince: number | null = null;
const snowingFor = () => {
  snowingSince ??= performance.now();
  return (performance.now() - snowingSince) / 1000;
};

/** 颜色写在 Snow.css 里、跟着明暗变，画布经计算样式取回当前的一套。 */
const readPalette = (canvas: HTMLCanvasElement): SnowPalette => {
  const style = getComputedStyle(canvas);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    flakeCore: read("--flake-core"),
    flakeRim: read("--flake-rim"),
    core: read("--snow-core"),
    foot: read("--snow-foot"),
    edge: read("--snow-edge"),
    shadow: read("--snow-shadow"),
    carrot: read("--snow-carrot"),
    carrotShade: read("--snow-carrot-shade"),
    twig: read("--snow-twig"),
    coal: read("--snow-coal"),
  };
};

function FallingSnow({ density }: { density: SnowDensity }) {
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);
  const gripsRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<SnowEngine | null>(null);

  useEffect(() => {
    const back = backRef.current?.getContext("2d");
    const front = frontRef.current?.getContext("2d");
    const host = gripsRef.current;
    if (!back || !front || !host) return;
    const next = new SnowEngine(back, front, new SnowGround(tracks));
    const grips = new SnowGrips(host, next.balls);
    const fit = () =>
      next.resize(
        window.innerWidth,
        window.innerHeight,
        Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1)
      );
    const tint = () => next.setPalette(readPalette(back.canvas));
    fit();
    tint();
    const appearance = new MutationObserver(tint);
    appearance.observe(document.documentElement, { attributeFilter: ["class", "data-theme"] });
    window.addEventListener("resize", fit);
    const stop = runSnowLoop({
      onFrame: (seconds) => {
        next.step(seconds);
        next.draw();
        grips.sync();
      },
      onSlow: () => next.reduce(),
    });
    const ignoreStrokes = trackSnowStrokes((stroke) => {
      next.stir(stroke);
      next.balls.watch(stroke.x);
      if (stroke.gesture === "sweep" && !next.balls.holding) next.balls.strike(stroke, stroke.pace);
    });
    activeEngine = next;
    // 画布挂上之后才造得出引擎：放进状态，下面的 Effect 才接得上当前密度
    setEngine(next);
    return () => {
      stop();
      ignoreStrokes();
      grips.dispose();
      appearance.disconnect();
      window.removeEventListener("resize", fit);
      if (activeEngine === next) activeEngine = null;
    };
  }, []);

  useEffect(() => engine?.setDensity(density), [engine, density]);

  return (
    <>
      <canvas ref={backRef} aria-hidden="true" className="snow-field snow-field-back" />
      <canvas ref={frontRef} aria-hidden="true" className="snow-field snow-field-front" />
      <div ref={gripsRef} aria-hidden="true" className="snow-grips" />
    </>
  );
}

/** 整页落雪。系统要求减少动态效果时一片也不放，只留静止的积雪。 */
export function SnowField({ density }: { density: SnowDensity }) {
  return useReducedMotion() ? null : <FallingSnow density={density} />;
}

/** 重新积雪时多久更新一次轮廓：这个间隔里涨的高度只有十分之一像素上下，看不出跳动。 */
const REFILL_STEP_MS = 80;
/** 整层雪薄到几成以下时，堆上去的雪不再按比例折算：否则等它积厚，小雪堆会长成一座山。 */
const MIN_SETTLED = 0.4;
/** 受光面到背光面的落差（像素）：横线上的雪薄，按卡片的落差取色会整条发蓝。 */
const LIGHT_SPAN = {
  card: { top: -7, foot: 5 },
  row: { top: -7, foot: 5 },
  line: { top: -2, foot: 7 },
  ground: { top: -5, foot: 7 },
} as const;

/**
 * 父元素一条边上的积雪：轮廓按实际宽度生成，随时间积厚。
 * 指针扫过就掉一段，横着慢慢推滚起一个雪球；空出来的地方过一会儿再积回来，落在上面的雪会堆起来。
 */
export function SnowLedge({ kind }: { kind: SnowLedgeKind }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const driftRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const [seed] = useState(() => Math.random() * 1000);
  const [settledFor] = useState(snowingFor);
  const [cover, setCover] = useState<SnowCover | null>(null);
  // 一帧里可能连着扫几笔、滚几步，下一步要接着上一步的结果算，等不到重新渲染
  const latestCover = useRef<SnowCover | null>(null);
  const still = useReducedMotion();
  const lightId = useId();
  const light = LIGHT_SPAN[kind];

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => setWidth(host.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const samples = useMemo(() => snowProfile(width, seed, kind), [width, seed, kind]);

  const publish = (next: SnowCover | null) => {
    latestCover.current = next;
    setCover(next);
  };
  /** 画布高 1 像素，量出来的高度就是此刻积到了几成。 */
  const settled = () => driftRef.current?.getBoundingClientRect().height ?? 0;
  /** 从离左端 `from` 到 `to` 的一段取走雪，返回取走的面积。 */
  const take = (from: number, to: number, brush: { core: number; edge: number }) => {
    const swept = sweepCover(samples, latestCover.current, from, to, brush);
    if (swept.removed === 0) return 0;
    publish(swept.cover);
    // 刚开始下的薄雪没有多少可取
    return swept.removed * settled();
  };
  const onPile = useEffectEvent((at: number, area: number, spread: number) => {
    if (area <= 0 || samples.at(-1)?.x === 0) return;
    // 整层雪还在随时间变高，堆上去的跟着一起放大：按此刻的比例折算，刚开始那几秒封个顶
    const heap = { at, area: area / Math.max(MIN_SETTLED, settled()), spread };
    publish(pileCover(samples, latestCover.current, heap, kind));
  });
  const onScoop = useEffectEvent((from: number, to: number, core: number) =>
    take(from, to, { core, edge: snowRoll.edge })
  );
  const onStroke = useEffectEvent((stroke: SnowStroke, track: SnowTrack) => {
    const host = hostRef.current;
    if (!host || !activeEngine) return;
    const { balls, bits } = activeEngine;
    const rect = host.getBoundingClientRect();
    const { above, below, core } = snowSweep;
    const near = [stroke.fromX, stroke.x] as const;
    const reach = Math.max(above, balls.heightNear(track, Math.min(...near), Math.max(...near)));
    const hit = strokeWithin(stroke, rect.top - reach, rect.top + below);
    if (
      balls.holding ||
      !hit ||
      hit.to < rect.left - core ||
      hit.from > rect.right + core ||
      !onSameLayer(host, stroke.target)
    ) {
      balls.release(track);
      return;
    }
    if (stroke.gesture === "roll") {
      const rightward = stroke.x >= stroke.fromX;
      const onSnow = strokeWithin(stroke, rect.top - above, rect.top + below) !== null;
      balls.push(track, rightward ? hit.from : hit.to, rightward ? hit.to : hit.from, onSnow);
    } else if (stroke.gesture === "sweep") {
      balls.release(track);
      const from = hit.from - rect.left;
      const to = hit.to - rect.left;
      const start = Math.max(0, from - core);
      bits.shed({
        x: rect.left + start,
        y: rect.top,
        width: Math.min(rect.width, to + core) - start,
        area: take(from, to, snowSweep),
        speed: stroke.speed,
        past: track,
      });
    }
  });
  useEffect(() => {
    const track: SnowTrack = {
      edge: () => {
        const rect = hostRef.current?.getBoundingClientRect();
        return rect ? { left: rect.left, right: rect.right, y: rect.top } : null;
      },
      scoop: (from, to, core) => onScoop(from, to, core),
      pile: (at, area, spread) => onPile(at, area, spread),
      maxRadius: snowRoll.radius[kind],
    };
    tracks.add(track);
    const ignoreStrokes = trackSnowStrokes((stroke) => onStroke(stroke, track));
    return () => {
      ignoreStrokes();
      tracks.delete(track);
    };
  }, [kind]);

  const refilling = cover !== null;
  const onRefill = useEffectEvent((seconds: number) => {
    if (latestCover.current) publish(refillCover(latestCover.current, seconds));
  });
  useEffect(() => {
    if (!refilling) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      onRefill((now - last) / 1000);
      last = now;
    }, REFILL_STEP_MS);
    return () => clearInterval(timer);
  }, [refilling]);

  const visible = useMemo(() => coveredProfile(samples, cover), [samples, cover]);
  const body = useMemo(() => bodyPath(visible, seed), [visible, seed]);
  const style = {
    "--snow-settle": `${ledgeGrowth.settle}s`,
    "--snow-settled": `${-settledFor}s`,
  } as CSSProperties;

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="snow-ledge"
      data-kind={kind}
      data-still={still || undefined}
      style={style}
    >
      {width > 0 ? (
        <svg ref={driftRef} className="snow-drift" width={width} height={1}>
          <defs>
            {/* 上亮下冷：同一团雪的受光面与背光面，按像素定位，各处厚薄不同也是同一束光 */}
            <linearGradient
              id={lightId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={light.top}
              x2="0"
              y2={light.foot}
            >
              <stop className="snow-lit" offset="0.3" />
              <stop className="snow-foot" offset="1" />
            </linearGradient>
          </defs>
          <path className="snow-shade snow-shade-far" d={body} />
          <path className="snow-shade" d={body} />
          <path fill={`url(#${lightId})`} d={body} />
          <path className="snow-crest" d={crestPath(visible)} />
        </svg>
      ) : null}
    </div>
  );
}
