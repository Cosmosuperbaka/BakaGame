import { ChevronRight } from "lucide-react";
import { motion } from "framer-motion";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { playerRelayout } from "@/lib/motion/Choreography";
import type { MatchName } from "@/lib/tournament/Locate";
import type { Matchup, MatchupRow } from "@/lib/tournament/Matchup";
import { cn } from "@/lib/Utils";
import { CEETournamentDuelScore } from "./CEETournamentDuelScore";
import { CEETournamentLiveDot } from "./CEETournamentMatchCard";
import { CEETournamentMatchName } from "./CEETournamentMatchName";
import { CEETournamentName } from "./CEETournamentName";
import "./CEETournament.css";

/** 混战最多摆几方，其余写还有几方。 */
const BRAWL_SHOWN = 4;
const NOBODY: ReadonlySet<string> = new Set();

function Side({
  row,
  members,
  own,
  large,
}: {
  row: MatchupRow;
  members: readonly string[];
  own: boolean;
  large: boolean;
}) {
  return (
    <span className="min-w-0 space-y-1 text-center">
      <CEETournamentName name={row.name} className={large ? "text-xl sm:text-2xl" : "text-lg"} />
      {members.length ? (
        <span className="cee-names block text-xs text-balance text-muted-foreground">
          {members.join("、")}
        </span>
      ) : null}
      {own ? <Badge variant="active">我方</Badge> : null}
    </span>
  );
}

/** 混战：领先的几方并排，得分在上、名字在下，名次变了就换位置。 */
function Brawl({ rows, own }: { rows: readonly MatchupRow[]; own: ReadonlySet<string> }) {
  return (
    <span className="cee-brawl flex w-full flex-wrap gap-4">
      {rows.map((row) => (
        <motion.span
          key={row.entrantId ?? row.name}
          layout="position"
          transition={playerRelayout}
          className="flex min-w-0 flex-col items-center gap-1"
        >
          <span className="font-serif text-4xl leading-none font-semibold tabular-nums">
            <AnimatedNumber value={row.score ?? 0} />
          </span>
          <span
            className={cn(
              "w-full truncate text-center font-serif text-base",
              row.entrantId && own.has(row.entrantId) && "text-primary"
            )}
          >
            {row.name}
          </span>
        </motion.span>
      ))}
    </span>
  );
}

/**
 * 正在打的一场：叫什么、打到哪、几比几，比分是最大的字。赛事主页与大厅共用；
 * 整块由调用处包成按钮或链接，点了去观战，所以只用行内元素。
 */
export function CEETournamentLiveMatch({
  name,
  matchup,
  size,
  own = NOBODY,
  members,
  more = 0,
  footer = null,
}: {
  name: MatchName;
  matchup: Pick<Matchup, "rows" | "bestOf" | "game" | "step">;
  /** 只有这一场在打时放大。 */
  size: "md" | "lg";
  /** 本人与本人的队伍。 */
  own?: ReadonlySet<string>;
  /** 各方的成员名；个人参赛没有。 */
  members?: ReadonlyMap<string, readonly string[]>;
  /** 同时还有几场在打；别处已经摆出来的不传。 */
  more?: number;
  /** 底部补充说明（例如队伍赛的替补摘要）。 */
  footer?: string | null;
}) {
  const { rows, step } = matchup;
  const [left, right] = rows;
  const brawl = rows.length > 2;
  const hidden = brawl ? rows.length - BRAWL_SHOWN : 0;
  const rest = [
    footer,
    hidden > 0 ? `还有 ${hidden} 方` : null,
    more > 0 ? `另有 ${more} 场正在打` : null,
  ].filter(Boolean);
  const side = (row: MatchupRow) => (
    <Side
      row={row}
      members={(row.entrantId && members?.get(row.entrantId)) || []}
      own={row.entrantId !== null && own.has(row.entrantId)}
      large={size === "lg"}
    />
  );
  return (
    <span className="flex w-full flex-1 flex-col items-center gap-4">
      <span className="flex w-full items-center gap-2 font-ui text-sm text-muted-foreground tabular-nums">
        <CEETournamentLiveDot />
        {/* 一行放不下时，打到哪一题另起一行，两样都看得全。 */}
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-left">
          <CEETournamentMatchName name={name} />
          {step ? (
            <Badge variant="active" size="sm">
              {step}
            </Badge>
          ) : null}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5 text-primary">
          观战
          <ChevronRight aria-hidden="true" className="size-4" />
        </span>
      </span>
      {/* 与旁边一栏等高时，比分停在正中。 */}
      <span className="flex w-full flex-1 items-center">
        {brawl ? (
          <Brawl rows={rows.slice(0, BRAWL_SHOWN)} own={own} />
        ) : left && right ? (
          <span className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4">
            {side(left)}
            <CEETournamentDuelScore matchup={matchup} size={size} />
            {side(right)}
          </span>
        ) : null}
      </span>
      {rest.length ? (
        <span className="font-ui text-sm text-muted-foreground tabular-nums">
          {rest.join(" · ")}
        </span>
      ) : null}
    </span>
  );
}
