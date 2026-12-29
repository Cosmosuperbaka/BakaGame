import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { useIndicatorRect } from "@/hooks/UseIndicatorRect";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { optionTappable } from "@/lib/motion/Feedback";
import { TOURNAMENT_MATCH_STATUS_TEXT } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { matchup, type MatchupRow } from "@/lib/tournament/Matchup";
import { spotlightMatches } from "@/lib/tournament/Spotlight";
import { cn } from "@/lib/Utils";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentMatchName } from "../CEETournamentMatchName";
import { CEETournamentPips } from "../CEETournamentPips";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentWinMark } from "../CEETournamentWinMark";
import "../CEETournamentLive.css";

const GROUPS = [
  { key: "live", title: TOURNAMENT_MATCH_STATUS_TEXT.live },
  { key: "next", title: "接下来" },
  { key: "past", title: TOURNAMENT_MATCH_STATUS_TEXT.done },
] as const;

/** 一方一行，比分独占右边一列；一对一的赢家比分旁带小三角。 */
function OptionRow({ row, bestOf, duel }: { row: MatchupRow; bestOf: number; duel: boolean }) {
  const { own } = useCEETournamentScope();
  return (
    <span
      className={cn(
        "flex w-full items-center gap-2 font-serif",
        row.won === false ? "text-muted-foreground" : "text-foreground"
      )}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-sm",
          row.won && "font-semibold",
          row.entrantId && own.has(row.entrantId) && "text-primary"
        )}
      >
        {row.name}
      </span>
      {row.sub ? (
        <span
          title={`替补：${row.sub}`}
          className="shrink-0 rounded-sm bg-muted px-1 text-2xs text-muted-foreground"
        >
          替
        </span>
      ) : null}
      {row.wins !== null ? (
        <CEETournamentPips name={row.name} wins={row.wins} bestOf={bestOf} small />
      ) : null}
      {row.score === null ? (
        row.verdict && <span className="shrink-0 text-base font-semibold">{row.verdict}</span>
      ) : (
        <span className="relative shrink-0 pr-3 text-2xl leading-none font-semibold tabular-nums">
          <AnimatedNumber value={row.score} />
          {row.won && duel ? (
            <>
              <CEETournamentWinMark className="cee-win-corner" />
              <span className="sr-only">获胜</span>
            </>
          ) : null}
        </span>
      )}
    </span>
  );
}

/** 选场条上的一场：谁对谁与比分最显眼；混战只写领先的两方。 */
function MatchOption({
  match,
  selected,
  onSelect,
}: {
  match: CEETournamentMatchEntry;
  selected: boolean;
  onSelect: () => void;
}) {
  const { view, entrants, now } = useCEETournamentScope();
  const found = locateMatch(view, { nodeId: match.nodeId, matchId: match.id });
  const { rows, caption, status, bestOf } = matchup(match, entrants, now, found?.node?.up);
  const live = status === "live";
  return (
    <motion.button
      type="button"
      {...optionTappable}
      aria-pressed={selected}
      data-selected={selected || undefined}
      onClick={onSelect}
      className="cee-option relative flex shrink-0 cursor-pointer flex-col gap-1.5 rounded-md px-3 py-2 text-left"
    >
      {/* 带上阶段名后一行放不下：叫什么、什么时候打各占一行，两样都看得全。 */}
      <span className="w-full space-y-0.5 font-ui text-xs text-muted-foreground tabular-nums">
        <span className={cn("flex items-center gap-1.5", live && "text-primary")}>
          {live ? <CEETournamentLiveDot /> : null}
          <CEETournamentMatchName name={found?.name ?? { tag: null, title: match.title }} />
        </span>
        <span className="block truncate">
          {rows.length > 2 ? `${rows.length} 方 · ${caption}` : caption}
        </span>
      </span>
      <span className="flex w-full flex-1 flex-col justify-center gap-1">
        {rows.slice(0, 2).map((row) => (
          <OptionRow
            key={row.entrantId ?? row.name}
            row={row}
            bestOf={bestOf}
            duel={rows.length === 2}
          />
        ))}
      </span>
    </motion.button>
  );
}

/** 横排的对局：正在打的在最前。换选时底块滑过去，选中的那一场停在正中，两头的淡出只盖别的卡。 */
export function CEETournamentWatchStrip({
  selectedId,
  onSelect,
}: {
  selectedId: string;
  onSelect: (matchId: string) => void;
}) {
  const { view } = useCEETournamentScope();
  const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
  const matches = spotlightMatches(view.matches);
  // 选的还是这一场，前面的开打或打完也会把它挤到别处：组与次序变了就重新量。
  const order = GROUPS.map(({ key }) => matches[key].map(({ id }) => id).join()).join("|");
  const rect = useIndicatorRect(scrollerRef, "[data-selected]", `${selectedId} ${order}`);
  const reduced = useReducedMotion();
  const placed = useRef(false);
  useEffect(() => {
    scrollerRef.current?.querySelector("[data-selected]")?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: placed.current && !reduced ? "smooth" : "auto",
    });
    placed.current = true;
  }, [scrollerRef, selectedId, reduced]);
  return (
    <div className="rounded-md bg-muted p-1">
      <div
        ref={ref}
        role="group"
        aria-label="选择对局"
        className="cee-options scrollbar-hidden scroll-fade-x relative flex gap-1 overflow-x-auto"
      >
        <SlidingIndicator rect={rect} shape="block" />
        {GROUPS.map(({ key, title }) =>
          matches[key].length ? (
            <section key={key} aria-label={title} className="contents">
              <h3 className="cee-option-group relative flex shrink-0 items-center justify-center font-ui text-xs text-muted-foreground">
                {title}
              </h3>
              {matches[key].map((match) => (
                <MatchOption
                  key={match.id}
                  match={match}
                  selected={match.id === selectedId}
                  onSelect={() => onSelect(match.id)}
                />
              ))}
            </section>
          ) : null
        )}
      </div>
    </div>
  );
}
