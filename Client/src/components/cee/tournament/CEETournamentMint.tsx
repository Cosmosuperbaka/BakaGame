import { useId, type ReactNode } from "react";
import { motion } from "framer-motion";
import { coinShine } from "@/lib/motion/NamedMoves";
import { MINT_CENTER as CENTER, mintPoints, mintPolar } from "@/lib/tournament/Mint";
import "./CEETournamentMint.css";

/** 五角星，每个角一明一暗两面。 */
export function CEETournamentMintStar({ radius, y = CENTER }: { radius: number; y?: number }) {
  const corner = (index: number) => mintPolar(index % 2 ? radius * 0.42 : radius, index * 36 - 90);
  return (
    <g transform={y === CENTER ? undefined : `translate(0 ${y - CENTER})`}>
      {Array.from({ length: 10 }, (_, index) => (
        <polygon
          key={index}
          data-face={index % 2 ? "bright" : "deep"}
          points={mintPoints([CENTER, CENTER], corner(index), corner(index + 1))}
        />
      ))}
    </g>
  );
}

/** 桂枝从正下方往两边长，叶子的对数越多越接近合拢。 */
export function CEETournamentMintLaurel({ pairs }: { pairs: number }) {
  const branch = Array.from({ length: pairs }, (_, index) => {
    const degrees = 104 + index * 17;
    const [x, y] = mintPolar(28.5, degrees);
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

/** 一面压好的金属：滚边、斜面、底子与扫过去的光，`children` 是压上去的花纹。 */
export function CEETournamentMintFace({ children }: { children: ReactNode }) {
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
      <g className="cee-mint-relief">{children}</g>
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
