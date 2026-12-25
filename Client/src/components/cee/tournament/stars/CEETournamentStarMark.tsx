import type { CEETournamentStarTitle } from "@bakagame/shared";
import { STAR_TEXT } from "@/lib/tournament/Stars";
import "../CEETournamentMint.css";
import "./CEETournamentStars.css";

/** 名字旁边的小牌：评上了 MVP 或 EVP。 */
export function CEETournamentStarMark({ title }: { title: CEETournamentStarTitle }) {
  return (
    <abbr title={STAR_TEXT[title]} data-title={title} className="cee-star-mark">
      {title}
    </abbr>
  );
}
