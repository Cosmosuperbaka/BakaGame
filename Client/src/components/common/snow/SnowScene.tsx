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
import { ledgeGrowth } from "@/lib/motion/Snowfall";
import type { SnowDensity, SnowLedgeKind } from "@/lib/Snowfall";
import { SnowEngine, type SnowBurst, type SnowPalette } from "./SnowEngine";
import { runSnowLoop } from "./SnowLoop";
import {
  bodyPath,
  crestPath,
  dentProfile,
  patchProfile,
  snowProfile,
  type SnowDent,
} from "./SnowProfile";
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

/** 正在播放的落雪：积雪被抖落时把碎雪交给它画。没有落雪（减弱动效）时为空，积雪也就不抖。 */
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

/** 同一处积雪上最多同时有几个缺口：连点时不把整条雪点没。 */
const MAX_DENTS = 3;
/** 一次抖落的缺口半宽。 */
const DENT_SPREAD = 24;
/** 受光面到背光面的落差（像素）：横线上的雪薄，按卡片的落差取色会整条发蓝。 */
const LIGHT_SPAN = {
  card: { top: -7, foot: 5 },
  line: { top: -2, foot: 7 },
  ground: { top: -5, foot: 7 },
} as const;
/** 雪还没积起来时没有东西可抖。 */
const SHED_AFTER_SECONDS = 8;

/** 父元素一条边上的积雪：轮廓按实际宽度生成，随时间积厚；点到父元素时，指针附近抖落一小块，再慢慢填平。 */
export function SnowLedge({ kind }: { kind: SnowLedgeKind }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [seed] = useState(() => Math.random() * 1000);
  const [settledFor] = useState(snowingFor);
  const [dents, setDents] = useState<SnowDent[]>([]);
  const nextDent = useRef(0);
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

  const onHostClick = useEffectEvent((event: MouseEvent) => {
    const host = hostRef.current;
    if (!host || !activeEngine || snowingFor() < SHED_AFTER_SECONDS) return;
    if (dents.length >= MAX_DENTS) return;
    const rect = host.getBoundingClientRect();
    // 键盘触发的 click 没有坐标，从中间抖落
    const offset = event.detail === 0 ? rect.width / 2 : event.clientX - rect.left;
    const x = Math.min(width - DENT_SPREAD, Math.max(DENT_SPREAD, offset));
    const burst: SnowBurst = { x: rect.left + x, y: rect.top, width: DENT_SPREAD * 1.7 };
    activeEngine.shed(burst);
    nextDent.current += 1;
    setDents([...dents, { id: nextDent.current, x, spread: DENT_SPREAD }]);
  });
  useEffect(() => {
    const parent = hostRef.current?.parentElement;
    if (!parent) return;
    const listen = (event: MouseEvent) => onHostClick(event);
    parent.addEventListener("click", listen);
    return () => parent.removeEventListener("click", listen);
  }, []);

  const samples = useMemo(() => snowProfile(width, seed, kind), [width, seed, kind]);
  const visible = useMemo(() => dentProfile(samples, dents), [samples, dents]);
  const body = useMemo(() => bodyPath(visible, seed), [visible, seed]);
  const style = {
    "--snow-settle": `${ledgeGrowth.settle}s`,
    "--snow-refill": `${ledgeGrowth.refill}s`,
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
        <svg className="snow-drift" width={width} height={1}>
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
          {dents.map((dent) => (
            <path
              key={dent.id}
              className="snow-patch"
              fill={`url(#${lightId})`}
              d={bodyPath(patchProfile(samples, dent), seed)}
              onAnimationEnd={() =>
                setDents((current) => current.filter(({ id }) => id !== dent.id))
              }
            />
          ))}
          <path className="snow-crest" d={crestPath(visible)} />
        </svg>
      ) : null}
    </div>
  );
}
