import { useId } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentCoin as Coin } from "@bakagame/shared";
import { coinFlip, coinShine } from "@/lib/motion/NamedMoves";
import { COIN_TEXT } from "@/lib/tournament/Pickem";
import { cn } from "@/lib/Utils";
import "./CEETournamentCoin.css";

type Point = readonly [x: number, y: number];
const CENTER = 48;
const polar = (radius: number, degrees: number): Point => {
  const angle = (degrees * Math.PI) / 180;
  return [CENTER + radius * Math.cos(angle), CENTER + radius * Math.sin(angle)];
};
const points = (...list: Point[]) =>
  list.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");

/** 五角星，每个角一明一暗两面。 */
function Star({ radius }: { radius: number }) {
  const corner = (index: number) => polar(index % 2 ? radius * 0.42 : radius, index * 36 - 90);
  return Array.from({ length: 10 }, (_, index) => (
    <polygon
      key={index}
      data-face={index % 2 ? "bright" : "deep"}
      points={points([CENTER, CENTER], corner(index), corner(index + 1))}
    />
  ));
}

/** 明亮式切工的正面：台面在上，亭部收到一点。 */
const FACETS: ReadonlyArray<readonly [face: string, ...corners: Point[]]> = [
  ["bright", [36, 32], [25, 43], [39, 43]],
  ["light", [36, 32], [39, 43], [48, 32]],
  ["bright", [48, 32], [39, 43], [57, 43]],
  ["light", [48, 32], [57, 43], [60, 32]],
  ["deep", [60, 32], [57, 43], [71, 43]],
  ["light", [25, 43], [39, 43], [48, 69]],
  ["bright", [39, 43], [57, 43], [48, 69]],
  ["deep", [57, 43], [71, 43], [48, 69]],
];
const Gem = ({ scale }: { scale: number }) => (
  <g transform={`translate(48 48) scale(${scale}) translate(-48 -49)`}>
    {FACETS.map(([face, ...corners]) => (
      <polygon key={points(...corners)} data-face={face} points={points(...corners)} />
    ))}
  </g>
);

/** 桂枝从正下方往两边长，叶子的对数越多越接近合拢。 */
function Laurel({ pairs }: { pairs: number }) {
  const branch = Array.from({ length: pairs }, (_, index) => {
    const degrees = 104 + index * 17;
    const [x, y] = polar(28.5, degrees);
    return (
      <g key={index} transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${degrees})`}>
        <ellipse data-face="bright" rx="2" ry="4.6" transform="translate(2 1) rotate(-32)" />
        <ellipse data-face="deep" rx="1.7" ry="4" transform="translate(-2.4 1) rotate(30)" />
      </g>
    );
  });
  return (
    <>
      <g>{branch}</g>
      <g transform="translate(96 0) scale(-1 1)">{branch}</g>
    </>
  );
}
const Beads = () =>
  Array.from({ length: 24 }, (_, index) => {
    const [x, y] = polar(29, index * 15);
    return <circle key={index} data-face="light" cx={x.toFixed(2)} cy={y.toFixed(2)} r="1.5" />;
  });

const LAUREL: Record<Coin, number> = { bronze: 0, silver: 5, gold: 9, diamond: 9 };

/** 大图：滚边、斜面、花纹都画上。 */
function Struck({ coin }: { coin: Coin }) {
  const id = useId();
  return (
    <>
      <defs>
        <linearGradient id={`${id}rim`} x1="0.15" y1="0.08" x2="0.85" y2="0.92">
          <stop offset="0" className="cee-mint-bright" />
          <stop offset="0.45" className="cee-mint-base" />
          <stop offset="1" className="cee-mint-deep" />
        </linearGradient>
        <linearGradient id={`${id}bevel`} x1="0.85" y1="0.92" x2="0.15" y2="0.08">
          <stop offset="0" className="cee-mint-bright" />
          <stop offset="0.55" className="cee-mint-base" />
          <stop offset="1" className="cee-mint-deep" />
        </linearGradient>
        <radialGradient id={`${id}field`} cx="0.36" cy="0.28" r="0.85">
          <stop offset="0" className="cee-mint-light" />
          <stop offset="0.6" className="cee-mint-base" />
          <stop offset="1" className="cee-mint-deep" />
        </radialGradient>
        <clipPath id={`${id}face`}>
          <circle cx="48" cy="48" r="46" />
        </clipPath>
      </defs>
      <circle cx="48" cy="48" r="46" fill={`url(#${id}rim)`} />
      <circle cx="48" cy="48" r="43.6" className="cee-mint-reeds" />
      <circle cx="48" cy="48" r="39.6" fill={`url(#${id}bevel)`} />
      <circle cx="48" cy="48" r="36.6" fill={`url(#${id}field)`} />
      <g className="cee-mint-relief">
        {LAUREL[coin] ? <Laurel pairs={LAUREL[coin]} /> : <Beads />}
        {coin === "diamond" ? <Gem scale={0.86} /> : <Star radius={18} />}
      </g>
      <g clipPath={`url(#${id}face)`}>
        <motion.rect
          {...coinShine}
          className="cee-mint-shine"
          x="36"
          y="-10"
          width="16"
          height="116"
        />
      </g>
    </>
  );
}
/** 小图：只留轮廓与中间的图案，缩到一行字高也认得出。 */
const Plain = ({ coin }: { coin: Coin }) => (
  <>
    <circle cx="48" cy="48" r="46" data-face="deep" />
    <circle cx="48" cy="48" r="38" data-face="base" />
    <path d="M18.5 40A31 31 0 0 1 40 18.5" className="cee-mint-glint" />
    {coin === "diamond" ? <Gem scale={1.12} /> : <Star radius={27} />}
  </>
);

/** 赛事通行证的一枚硬币。`large` 用在单独看的地方；`locked` 是还没拿到的。 */
export function CEETournamentCoin({
  coin,
  large = false,
  locked = false,
  decorative = false,
  className,
}: {
  coin: Coin;
  large?: boolean;
  locked?: boolean;
  /** 旁边已经写着是什么硬币。 */
  decorative?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 96 96"
      data-coin={coin}
      data-locked={locked || undefined}
      className={cn("cee-mint shrink-0", className)}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": COIN_TEXT[coin] })}
    >
      {large ? <Struck coin={coin} /> : <Plain coin={coin} />}
    </svg>
  );
}

/** 手里的那一枚：升级时翻个面，换成新的。 */
export function CEETournamentCoinFace({ coin }: { coin: Coin | null }) {
  return (
    <span className="cee-mint-stage">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={coin ?? "none"} {...coinFlip} className="block">
          <CEETournamentCoin
            coin={coin ?? "bronze"}
            large
            locked={!coin}
            decorative
            className="size-full"
          />
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
