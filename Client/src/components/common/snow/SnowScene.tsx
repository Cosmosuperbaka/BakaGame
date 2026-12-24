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
import { ledgeGrowth, snowSweep } from "@/lib/motion/Snowfall";
import type { SnowDensity, SnowLedgeKind } from "@/lib/Snowfall";
import { SnowEngine, type SnowPalette } from "./SnowEngine";
import { runSnowLoop } from "./SnowLoop";
import {
  bodyPath,
  coveredProfile,
  crestPath,
  refillCover,
  snowProfile,
  sweepCover,
  type SnowCover,
} from "./SnowProfile";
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

/** 正在播放的落雪：积雪被扫落时把碎雪交给它画。没有落雪（减弱动效）时为空，积雪也就扫不动。 */
let activeEngine: SnowEngine | null = null;
/** 本次打开页面从什么时候开始下的雪：换页后新挂载的积雪接着原来的厚度，不从零重积。 */
let snowingSince: number | null = null;
const snowingFor = () => {
  snowingSince ??= performance.now();
  return (performance.now() - snowingSince) / 1000;
};

/** 颜色写在 Snow.css 里、跟着明暗变；画布读不到变量，经计算样式取回解析好的颜色。 */
const readPalette = (canvas: HTMLCanvasElement): SnowPalette => {
  const style = getComputedStyle(canvas);
  return { core: style.color, rim: style.fill };
};

function FallingSnow({ density }: { density: SnowDensity }) {
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<SnowEngine | null>(null);

  useEffect(() => {
    const back = backRef.current?.getContext("2d");
    const front = frontRef.current?.getContext("2d");
    if (!back || !front) return;
    const next = new SnowEngine(back, front);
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
      },
      onSlow: () => next.reduce(),
    });
    activeEngine = next;
    // 画布挂上之后才造得出引擎：放进状态，下面的 Effect 才接得上当前密度
    setEngine(next);
    return () => {
      stop();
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
    </>
  );
}

/** 整页落雪。系统要求减少动态效果时一片也不放，只留静止的积雪。 */
export function SnowField({ density }: { density: SnowDensity }) {
  return useReducedMotion() ? null : <FallingSnow density={density} />;
}

/** 重新积雪时多久更新一次轮廓：积得很慢，这个间隔里涨的高度不到十分之一像素，看不出跳动。 */
const REFILL_STEP_MS = 200;
/** 受光面到背光面的落差（像素）：横线上的雪薄，按卡片的落差取色会整条发蓝。 */
const LIGHT_SPAN = {
  card: { top: -7, foot: 5 },
  line: { top: -2, foot: 7 },
  ground: { top: -5, foot: 7 },
} as const;

/** 父元素一条边上的积雪：轮廓按实际宽度生成，随时间积厚；指针划过就扫掉那一段，空一会儿再慢慢积回来。 */
export function SnowLedge({ kind }: { kind: SnowLedgeKind }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const driftRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const [seed] = useState(() => Math.random() * 1000);
  const [settledFor] = useState(snowingFor);
  const [cover, setCover] = useState<SnowCover | null>(null);
  // 一帧里可能连着扫几笔，下一笔要接着上一笔的结果算，等不到重新渲染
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
  const onStroke = useEffectEvent((stroke: SnowStroke) => {
    const host = hostRef.current;
    const drift = driftRef.current;
    if (!host || !drift || !activeEngine) return;
    const rect = host.getBoundingClientRect();
    const hit = strokeWithin(stroke, rect.top - snowSweep.above, rect.top + snowSweep.below);
    if (!hit || hit.to < rect.left - snowSweep.core || hit.from > rect.right + snowSweep.core)
      return;
    if (!onSameLayer(host, stroke.target)) return;
    const from = hit.from - rect.left;
    const to = hit.to - rect.left;
    const swept = sweepCover(samples, latestCover.current, from, to);
    publish(swept.cover);
    const start = Math.max(0, from - snowSweep.core);
    activeEngine.shed({
      x: rect.left + start,
      y: rect.top,
      width: Math.min(rect.width, to + snowSweep.core) - start,
      // 画布高 1 像素，量出来的高度就是此刻积到了几成：刚开始下的薄雪扬不起多少
      area: swept.removed * drift.getBoundingClientRect().height,
      speed: stroke.speed,
    });
  });
  useEffect(() => trackSnowStrokes((stroke) => onStroke(stroke)), []);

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

  const visible = useMemo(
    () => (cover ? coveredProfile(samples, cover) : samples),
    [samples, cover]
  );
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
