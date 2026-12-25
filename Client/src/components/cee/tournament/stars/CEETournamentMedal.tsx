import type { CEETournamentStarTitle } from "@bakagame/shared";
import { cn } from "@/lib/Utils";
import {
  CEETournamentMintFace,
  CEETournamentMintLaurel,
  CEETournamentMintStar,
} from "../CEETournamentMint";
import "./CEETournamentStars.css";

/** 一条绶带：斜着往中间收，正中一道亮纹。右边那条是左边的镜像。 */
const Ribbon = () => (
  <>
    <polygon points="17,0 43,0 58,42 38,48" className="cee-ribbon" />
    <polygon points="26,0 34,0 51,44 45,46" className="cee-ribbon-stripe" />
  </>
);

/** 奖章：MVP 是金的，EVP 是银的，正中刻着奖项的名字。旁边总写着是谁得的，所以只当装饰。 */
export function CEETournamentMedal({
  title,
  className,
}: {
  title: CEETournamentStarTitle;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 96 134"
      aria-hidden="true"
      data-metal={title === "MVP" ? "gold" : "silver"}
      className={cn("cee-mint shrink-0", className)}
    >
      <g transform="translate(96 0) scale(-1 1)">
        <Ribbon />
      </g>
      <Ribbon />
      <g transform="translate(0 38)">
        <CEETournamentMintFace>
          <CEETournamentMintLaurel pairs={title === "MVP" ? 9 : 6} />
          <CEETournamentMintStar radius={7.5} y={34} />
          <text x="48" y="58" textAnchor="middle" className="cee-medal-title">
            {title}
          </text>
        </CEETournamentMintFace>
      </g>
    </svg>
  );
}
