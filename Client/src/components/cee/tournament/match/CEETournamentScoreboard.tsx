import { Flag, Pause, Timer } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import {
  liveNotice,
  liveSides,
  ticksOffline,
  type LiveLoss,
  type LiveSide,
} from "@/lib/tournament/Live";
import { TOURNAMENT_MATCH_STATUS_TEXT } from "@/lib/tournament/Labels";
import type { MatchName } from "@/lib/tournament/Locate";
import { overtimeLabel, winLabel } from "@/lib/tournament/Rules";
import { formatTournamentClock } from "@/lib/tournament/Time";
import { CEETournamentDuelBoard, CEETournamentDuelProgress } from "./CEETournamentDuelBoard";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentMatchName } from "../CEETournamentMatchName";
import { CEETournamentNotice } from "./CEETournamentNotice";
import { CEETournamentRankBoard } from "./CEETournamentRankBoard";
import "../CEETournamentLive.css";

/** 总计时：只在答题时走，准备与出题的时候停着。 */
function MatchClock({
  clock,
  running,
  guessing,
}: {
  clock: NonNullable<CEETournamentMatchView["board"]["clock"]>;
  running: boolean;
  /** 有一题正在答：时间到了也要等它打完。 */
  guessing: boolean;
}) {
  const { limitMs, usedMs, runningSince } = clock;
  const leftMs = Math.max(0, limitMs - usedMs);
  const ticking = useSecondsLeft(runningSince === null ? null : runningSince + leftMs);
  const seconds = runningSince === null ? Math.ceil(leftMs / 1000) : ticking;
  const Icon = running ? Timer : Pause;
  if (!seconds)
    return (
      <span className="text-sm font-semibold text-foreground">
        {guessing ? "时间到，打完这一题就结束" : "时间到"}
      </span>
    );
  return (
    <span className="flex items-center gap-1.5">
      <Icon aria-hidden="true" className="size-3.5" />
      还剩
      <span role="timer" className="cee-clock text-base font-semibold text-foreground tabular-nums">
        {formatTournamentClock(seconds)}
      </span>
    </span>
  );
}

/** 离赢还有多远：到多少分、还剩多少时间，或打到第几题；打进加时后换成加时怎么算赢。 */
function Goal({ match: { board, rules, question, pause } }: { match: CEETournamentMatchView }) {
  const { win, overtime } = rules.scoring;
  const guessing = question?.phase === "guessing";
  if (board.phase === "overtime")
    return <span>{board.rows.length > 2 ? "加赛分先后" : overtimeLabel(overtime)}</span>;
  if (win.mode === "clock" && board.clock)
    return (
      <MatchClock
        clock={board.clock}
        running={board.phase === "regulation" && guessing && !pause}
        guessing={guessing}
      />
    );
  if (win.mode === "questions")
    return (
      <span>
        已打 {board.questions} / {win.count} 题
      </span>
    );
  return <span>{winLabel(win)}</span>;
}

function Caption({
  match,
  name,
  still,
}: {
  match: CEETournamentMatchView;
  name?: MatchName;
  /** 画面不是正在打的：放的是回放，或断线停住了。 */
  still: boolean;
}) {
  const { board, question, result, phase } = match;
  const series = board.bestOf > 1 ? `BO${board.bestOf}` : null;
  const live = !still && question !== null && result === null && phase !== "closed";
  return (
    <div className="cee-caption flex min-h-8 flex-wrap items-center gap-x-4 gap-y-0.5 border-b px-4 py-1.5 font-ui text-xs text-muted-foreground tabular-nums">
      <span className="flex min-w-0 items-center gap-1.5">
        {live ? <CEETournamentLiveDot /> : null}
        {name ? <CEETournamentMatchName name={name} className="text-sm" /> : null}
        {series ? (
          <Badge variant="subtle" size="xs" className="shrink-0">
            {series}
          </Badge>
        ) : null}
        {!name && !series ? (match.entrants.length > 2 ? "混战" : "一局定胜负") : null}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {result ? (
          TOURNAMENT_MATCH_STATUS_TEXT.done
        ) : (
          <>
            <Flag aria-hidden="true" className="size-3.5 text-primary" />
            <Goal match={match} />
          </>
        )}
      </span>
    </div>
  );
}

/** 比分下面的一条：在等什么，或本题各方答到哪。高度大致不变，换题时下面的内容不跳。 */
function Strip({
  match,
  sides,
  loss,
  replay,
}: {
  match: CEETournamentMatchView;
  sides: LiveSide[];
  loss: LiveLoss | null;
  replay: boolean;
}) {
  const notice = liveNotice(match, { loss, replay });
  const guessing = match.question?.phase === "guessing";
  const thinking = sides.filter(
    ({ progress, benched }) => progress.status === "playing" && !benched
  );
  return (
    <div className="cee-strip border-t bg-muted/30 font-ui text-sm">
      {notice ? <CEETournamentNotice notice={notice} /> : null}
      {!guessing ? null : sides.length > 2 ? (
        notice ? null : (
          <p className="px-4 py-3 text-center tabular-nums">
            第 {match.question?.number} 题
            <span className="text-muted-foreground">
              {" · "}
              {thinking.length ? `${thinking.length} 方还在猜` : "都答完了"}
            </span>
          </p>
        )
      ) : (
        <CEETournamentDuelProgress match={match} sides={sides} />
      )}
    </div>
  );
}

/**
 * 一场对局的比分板，分三层：比分与队名最大；下面一条是本题进度或此刻在等什么；
 * 顶上一行小字写是哪一场、离赢还有多远。锁了哪些系列、规则细则另外收着。
 */
export function CEETournamentScoreboard({
  match,
  size = "page",
  name,
  loss = null,
  replay = false,
}: {
  match: CEETournamentMatchView;
  size?: "compact" | "page" | "screen";
  /** 页首没有写是哪一场时，写在比分板顶上。 */
  name?: MatchName;
  /** 和服务器断开了：停住的计时变淡，下面那条说明停在什么时候。 */
  loss?: LiveLoss | null;
  /** 回放里不标「正在打」，也没有人在等。 */
  replay?: boolean;
}) {
  const sides = liveSides(match);
  return (
    <section
      aria-label="比分"
      data-size={size}
      data-lost={(loss !== null && !ticksOffline(match)) || undefined}
      className="cee-board overflow-hidden rounded-md border bg-card text-card-foreground shadow-sm"
    >
      <Caption match={match} name={name} still={replay || loss !== null} />
      {sides.length > 2 ? (
        <CEETournamentRankBoard match={match} sides={sides} screen={size === "screen"} />
      ) : (
        <CEETournamentDuelBoard match={match} sides={sides} />
      )}
      <Strip match={match} sides={sides} loss={loss} replay={replay} />
    </section>
  );
}
