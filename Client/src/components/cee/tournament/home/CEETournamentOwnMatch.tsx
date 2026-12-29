import { AnimatePresence, motion } from "framer-motion";
import { ClientRequiredHint } from "@/components/ClientRequiredHint";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { isBakaClient } from "@/lib/BakaChannel";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { matchup, type Matchup, type MatchupRow } from "@/lib/tournament/Matchup";
import { ownMatches, type OwnMatch } from "@/lib/tournament/OwnMatches";
import { formatMatchTime, formatTournamentWait } from "@/lib/tournament/Time";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentMatchName } from "../CEETournamentMatchName";
import { CEETournamentName } from "../CEETournamentName";
import { CEETournamentOvertime } from "../CEETournamentOvertime";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 开打前这么久起，进场就是眼下最该做的事。 */
const SOON_SECONDS = 3600;

/** 正在打的那一场：混战只写领先的这几方，本人落在后面时另补一行。 */
const LEADING = 3;

/** 正在打的写到了第几题，还没开打的写什么时候。 */
function When({
  match: { startAt, status },
  caption,
}: Pick<OwnMatch, "match"> & { caption: string }) {
  const seconds = useSecondsLeft(startAt);
  if (status === "live")
    return (
      <span className="flex items-center gap-1.5 text-primary tabular-nums">
        <CEETournamentLiveDot />
        {caption}
      </span>
    );
  return (
    <span className="tabular-nums">
      {formatMatchTime(startAt)}
      {seconds ? `，还有 ${formatTournamentWait(seconds * 1000)}` : "，已经到时间"}
    </span>
  );
}

/** 谁对谁；正在打的带着比分写。 */
function Versus({
  live,
  rows,
  own,
}: Pick<Matchup, "rows"> & { live: boolean; own: ReadonlySet<string> }) {
  const brawl = rows.length > 2;
  if (live) return brawl ? <BrawlScore rows={rows} own={own} /> : <DuelScore rows={rows} />;
  return (
    <p className="font-serif text-xl font-semibold text-balance break-words">
      {brawl ? `${rows.length} 方混战` : rows.map(({ name }) => name).join(" 对 ")}
    </p>
  );
}

function Enter({ match }: Pick<OwnMatch, "match">) {
  const { view } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const seconds = useSecondsLeft(match.startAt);
  const due = match.status === "live" || seconds < SOON_SECONDS;
  return (
    <Button
      variant={due ? "default" : "outline"}
      className="max-sm:w-full"
      onClick={() => void navigate(tournamentMatchPath(view.id, match.id))}
    >
      进场
    </Button>
  );
}

/** 一对一：两边的名字夹着比分，比分是这一条里最大的字；多局制下面写各赢了几局。 */
function DuelScore({ rows: [left, right] }: Pick<Matchup, "rows">) {
  if (!left || !right) return null;
  const { overtime, wins } = left;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <p className="flex min-w-0 items-center gap-3 font-serif text-lg font-semibold sm:text-xl">
        <CEETournamentName inline name={left.name} />
        <span className="flex shrink-0 items-center gap-2 text-3xl leading-none tabular-nums sm:text-4xl">
          <AnimatedNumber value={left.score ?? 0} />
          <span className="text-2xl text-muted-foreground">:</span>
          <AnimatedNumber value={right.score ?? 0} />
        </span>
        <CEETournamentName inline name={right.name} />
      </p>
      {overtime === null ? null : <CEETournamentOvertime scores={[overtime, right.overtime]} />}
      {wins === null ? null : (
        <p className="font-ui text-sm text-muted-foreground tabular-nums">
          局分 {wins} : {right.wins}
        </p>
      )}
    </div>
  );
}

/** 混战：领先的几方与本人各得几分。 */
function BrawlScore({ rows, own }: Pick<Matchup, "rows"> & { own: ReadonlySet<string> }) {
  const isOwn = ({ entrantId }: MatchupRow) => entrantId !== null && own.has(entrantId);
  const shown = rows.filter((row, index) => index < LEADING || isOwn(row));
  return (
    <ol
      aria-label={`${rows.length} 方混战，领先的几方`}
      className="flex flex-wrap gap-x-6 gap-y-2 font-serif"
    >
      {shown.map((row) => (
        <li key={row.entrantId} className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-base">{isOwn(row) ? "你" : row.name}</span>
          <span className="text-3xl leading-none font-semibold tabular-nums">
            <AnimatedNumber value={row.score ?? 0} />
          </span>
        </li>
      ))}
      {rows.length > shown.length ? (
        <li className="self-end font-ui text-sm text-muted-foreground">
          还有 {rows.length - shown.length} 方
        </li>
      ) : null}
    </ol>
  );
}

/** 轮到本人的那一场：选手去作答，裁判与导播去执裁转播。正在打的写到了哪一题、几比几。没有就不出现。 */
export function CEETournamentOwnMatch() {
  const { view, self, entrants, own, now } = useCEETournamentScope();
  const [next, ...later] = ownMatches(view.matches, self, own);
  if (!next) return null;
  const { match, playing } = next;
  const sub = match.substitutions?.find((entry) => entry.memberId === self?.member?.id);
  const found = locateMatch(view, { nodeId: null, matchId: match.id });
  const { rows, caption } = matchup(match, entrants, now, found?.node?.up);
  return (
    <section
      aria-label={playing ? "轮到你的对局" : "要你执裁的对局"}
      className="space-y-3 rounded-md border border-primary/40 bg-primary/5 px-5 py-4"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">
              {playing ? "轮到你上场" : "要你执裁"}
            </span>
            <AnimatePresence initial={false}>
              {sub ? (
                <motion.span
                  key={sub.originalId}
                  variants={fadeSwap}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="inline-flex shrink-0"
                >
                  <Badge variant="subtle" size="xs">
                    替补上场 · 代 {sub.originalLabel}
                  </Badge>
                </motion.span>
              ) : null}
            </AnimatePresence>
            <When match={match} caption={caption} />
          </p>
          <Versus live={match.status === "live"} rows={rows} own={own} />
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-sm text-muted-foreground">
            <CEETournamentMatchName name={found?.name ?? { tag: null, title: match.title }} />
            {later.length ? <span>之后还有 {later.length} 场</span> : null}
          </p>
        </div>
        <Enter match={match} />
      </div>
      {playing && !isBakaClient() ? (
        <ClientRequiredHint>上场作答要用 BakaGame 客户端，网页里只能看</ClientRequiredHint>
      ) : null}
    </section>
  );
}
