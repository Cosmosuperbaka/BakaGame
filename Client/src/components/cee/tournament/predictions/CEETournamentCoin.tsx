import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentCoin as Coin } from "@bakagame/shared";
import { coinFlip } from "@/lib/motion/NamedMoves";
import { mintPoints as points, mintPolar, type MintPoint } from "@/lib/tournament/Mint";
import { COIN_TEXT } from "@/lib/tournament/Pickem";
import { cn } from "@/lib/Utils";
import {
  CEETournamentMintFace,
  CEETournamentMintLaurel as Laurel,
  CEETournamentMintStar as Star,
} from "../CEETournamentMint";
import "./CEETournamentCoin.css";

/** 明亮式切工的正面：台面在上，亭部收到一点。 */
const FACETS: ReadonlyArray<readonly [face: string, ...corners: MintPoint[]]> = [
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

const Beads = () =>
  Array.from({ length: 24 }, (_, index) => {
    const [x, y] = mintPolar(29, index * 15);
    return <circle key={index} data-face="light" cx={x.toFixed(2)} cy={y.toFixed(2)} r="1.5" />;
  });

const LAUREL: Record<Coin, number> = { bronze: 0, silver: 5, gold: 9, diamond: 9 };

/** 大图：滚边、斜面、花纹都画上。 */
const Struck = ({ coin }: { coin: Coin }) => (
  <CEETournamentMintFace>
    {LAUREL[coin] ? <Laurel pairs={LAUREL[coin]} /> : <Beads />}
    {coin === "diamond" ? <Gem scale={0.86} /> : <Star radius={18} />}
  </CEETournamentMintFace>
);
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
      data-metal={coin}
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
