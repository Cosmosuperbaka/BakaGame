import { AnimatePresence, motion } from "framer-motion";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Hint } from "@/components/ui/Tooltip";
import { playerRelayout } from "@/lib/motion/Choreography";
import { optionTappable } from "@/lib/motion/Feedback";
import { fadeSwap, readoutSwap } from "@/lib/motion/NamedMoves";
import type { MatchName } from "@/lib/tournament/Locate";
import { matchupLabel, type Matchup, type MatchupRow } from "@/lib/tournament/Matchup";
import { cn } from "@/lib/Utils";
import { CEETournamentMatchName } from "./CEETournamentMatchName";
import { CEETournamentPips } from "./CEETournamentPips";
import { CEETournamentSpecialMark } from "./CEETournamentSpecialMark";
import { CEETournamentWinMark } from "./CEETournamentWinMark";
import "./CEETournament.css";

/** 混战最多列出几行，其余写还有几方。 */
const MAX_ROWS = 8;

/** 正在进行：呼吸的圆点配文字，不只靠颜色。 */
export function CEETournamentLiveDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full bg-primary motion-safe:animate-breathe",
        className
      )}
    />
  );
}

/** 右缘的比分格；没有比分的结果写「胜」「负」。 */
function Score({ row, brawl }: { row: MatchupRow; brawl: boolean }) {
  const { score, verdict } = row;
  if (score === null && verdict === null) return null;
  return (
    <span
      className={cn(
        "relative flex h-full w-11 shrink-0 items-center bg-muted/40",
        // 数字右缘对齐，右边留出小三角的位置：一位数、两位数都和它隔开。
        score === null ? "justify-center" : "justify-end pr-3",
        verdict && verdict.length > 1
          ? "text-xs"
          : cn("font-serif font-semibold", brawl || verdict ? "text-base" : "text-xl"),
        row.won === false && "text-muted-foreground"
      )}
    >
      {score === null ? verdict : <AnimatedNumber value={score} />}
      {row.won && !brawl && score !== null ? (
        <CEETournamentWinMark className="cee-win-corner" />
      ) : null}
    </span>
  );
}

function Row({
  row,
  bestOf,
  brawl,
  ranked,
  own,
  className,
}: {
  row: MatchupRow;
  bestOf: number;
  brawl: boolean;
  /** 名字前面写名次。 */
  ranked: boolean;
  own: boolean;
  className?: string;
}) {
  return (
    <motion.span
      // 混战的行随名次换位置；一对一两行从不换，不必量。
      layout={brawl ? "position" : false}
      transition={playerRelayout}
      data-entrant={row.entrantId ?? undefined}
      className={cn("relative flex h-7 items-center gap-2 pl-3", className)}
    >
      {own ? (
        <span aria-hidden="true" className="absolute inset-y-1 left-0 w-0.5 bg-primary" />
      ) : null}
      {ranked ? (
        <span className="w-4 shrink-0 font-serif text-xs text-muted-foreground tabular-nums">
          {row.rank ?? ""}
        </span>
      ) : null}
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={row.entrantId ?? row.name}
          {...readoutSwap}
          className={cn(
            "min-w-0 flex-1 truncate text-sm",
            row.won && "font-semibold",
            (row.won === false || !row.entrantId) && "text-muted-foreground"
          )}
        >
          {row.name}
        </motion.span>
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {row.sub ? (
          <motion.span
            key={row.sub}
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            title={`替补：${row.sub}`}
            className="max-w-20 shrink-0 truncate rounded-sm bg-muted px-1 py-px text-2xs leading-tight text-muted-foreground"
          >
            替 {row.sub}
          </motion.span>
        ) : null}
      </AnimatePresence>
      {row.points !== null ? (
        <AnimatedNumber
          value={row.points}
          className="shrink-0 font-serif text-sm text-muted-foreground"
        />
      ) : null}
      {row.extra !== null ? (
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            row.won ? "font-semibold" : "text-muted-foreground"
          )}
        >
          加赛 {row.extra}
        </span>
      ) : null}
      {/* 正在打的多局制，时间那一行已经写着在打加时，宽度让给名字与局分。 */}
      {row.overtime !== null && row.score !== null && row.wins === null ? (
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            row.won ? "font-semibold" : "text-muted-foreground"
          )}
        >
          加时 {row.overtime}
        </span>
      ) : null}
      {row.wins !== null ? (
        <CEETournamentPips name={row.name} wins={row.wins} bestOf={bestOf} small />
      ) : null}
      <Score row={row} brawl={brawl} />
    </motion.span>
  );
}

/** 时间与进度，是卡片上最弱的一行；卡片外没写是哪一场的，写在最前面。 */
function Caption({
  matchup: { status, special, caption },
  name,
}: {
  matchup: Matchup;
  name: MatchName | undefined;
}) {
  const live = status === "live";
  return (
    <span
      className={cn(
        "flex h-6 w-full shrink-0 items-center gap-1.5 border-b px-3 text-xs text-muted-foreground tabular-nums",
        live && "bg-primary/5 text-primary",
        status === "expired" && "text-warning"
      )}
    >
      {live ? <CEETournamentLiveDot /> : null}
      {name ? <CEETournamentMatchName name={name} /> : null}
      <span className={cn("min-w-0 truncate", name && "ml-auto")}>{caption}</span>
      {/* 卡片窄，只留图标，宽度让给打到哪一题。 */}
      {special ? (
        <Hint label="这一场另有规定">
          <span className={cn("flex shrink-0", !name && "ml-auto")}>
            <CEETournamentSpecialMark room="icon" />
          </span>
        </Hint>
      ) : null}
    </span>
  );
}

/**
 * 一场对局。每方一行，比分是卡片上最大的字，独占右边一列，裁定的写判谁胜谁负；多局制正在打的，这一局的得分旁边是赢下几局。
 * 赢家加重、带小三角，输家变淡；本人那一方左缘一道主色。
 * 整张卡片可点，点开看各局比分与规则。
 */
export function CEETournamentMatchCard({
  matchup,
  title,
  heading,
  own,
  compact = false,
  full = false,
  onOpen,
  className,
}: {
  matchup: Matchup;
  /** 哪个阶段的哪一场，给读屏；卡片外已经写过的不再写上去。 */
  title: string;
  /** 卡片外没有写轮次的，写在时间前面。 */
  heading?: MatchName;
  own: ReadonlySet<string>;
  /** 赛程密的地方：正常打完的不写时间，只剩谁对谁与比分。 */
  compact?: boolean;
  /** 混战有几方就列几行。 */
  full?: boolean;
  onOpen: (event: { currentTarget: EventTarget | null }) => void;
  className?: string;
}) {
  const { rows, status, cut, special, awarded } = matchup;
  const brawl = rows.length > 2;
  // 还没打出名次的先空着，打完也没有名次的不留这一列。
  const ranked = brawl && (status !== "done" || rows.some(({ rank }) => rank !== null));
  const shown = full ? rows : rows.slice(0, MAX_ROWS);
  return (
    <motion.button
      type="button"
      {...optionTappable}
      aria-label={matchupLabel(title, matchup)}
      onClick={onOpen}
      className={cn(
        "flex w-full cursor-pointer flex-col overflow-hidden rounded-md border bg-card text-left font-ui text-card-foreground shadow-sm transition-colors hover:border-primary/40",
        status === "live" && "border-primary/50",
        status === "expired" && "border-warning/50",
        className
      )}
    >
      {(heading || matchup.caption) && (!compact || status !== "done" || awarded || special) ? (
        <Caption matchup={matchup} name={heading} />
      ) : null}
      {shown.map((row, index) => (
        <Row
          key={row.entrantId ?? index}
          row={row}
          bestOf={matchup.bestOf}
          brawl={brawl}
          ranked={ranked}
          own={row.entrantId !== null && own.has(row.entrantId)}
          className={cn(
            index > 0 && index === cut && "border-t border-dashed border-foreground/30"
          )}
        />
      ))}
      {rows.length > shown.length ? (
        <span className="px-3 py-1 text-xs text-muted-foreground">
          还有 {rows.length - shown.length} 方
        </span>
      ) : null}
    </motion.button>
  );
}
