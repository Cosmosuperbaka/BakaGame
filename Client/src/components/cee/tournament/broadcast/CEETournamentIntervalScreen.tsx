import { useMemo } from "react";
import { Clock3, Radio, Trophy } from "lucide-react";
import type { CEETournamentMatchEntry, CEETournamentView } from "@bakagame/shared";
import { upcomingDraws } from "@/lib/tournament/Draws";
import {
  matchEntrants,
  tournamentEntrants,
  type TournamentEntrants,
} from "@/lib/tournament/Entrants";
import { drawTitle } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { matchup } from "@/lib/tournament/Matchup";
import {
  formatMatchTime,
  formatTournamentClock,
  formatTournamentMoment,
  tournamentTimeZone,
} from "@/lib/tournament/Time";
import "./CEETournamentIntervalScreen.css";

type Props = { view: CEETournamentView; now: number };

/** 只取公开赛程，不以安排顺序或开始时刻猜测谁最后完赛。 */
function programme(view: CEETournamentView) {
  const matches = view.open ? view.matches : [];
  const completed = matches.filter((match) => match.result !== null);
  const previous = completed.toSorted((a, b) => b.result!.endedAt - a.result!.endedAt)[0];
  const live = matches.find((match) => match.status === "live");
  const waiting = matches
    .filter((match) => match.status === "waiting")
    .sort((a, b) => a.startAt - b.startAt)[0];
  const draw = upcomingDraws(view.open ? view.stages : []).find(
    ({ draw }) => draw.reveal !== "instant" && (draw.status === "drawing" || draw.at !== null)
  );
  const drawing = draw?.draw.status === "drawing";
  const showDraw = draw && (drawing || (!live && (!waiting || draw.draw.at! < waiting.startAt)));
  return {
    previous,
    completed: completed.length,
    draw: showDraw ? draw : undefined,
    match: showDraw ? undefined : (live ?? waiting),
    pending: matches.some(({ status }) => status === "expired"),
    entrants: tournamentEntrants(view),
  };
}

const titleOf = (view: CEETournamentView, match: CEETournamentMatchEntry) =>
  locateMatch(view, { nodeId: match.nodeId, matchId: match.id })?.full ?? match.title;

/** 向上取整，最后不到一秒仍是候场。是否已经开始由公开赛况决定。 */
function Countdown({ at, now, draw }: { at: number; now: number; draw: boolean }) {
  const left = Math.ceil((at - now) / 1000);
  const days = Math.floor(left / 86400);
  const clock = formatTournamentClock(Math.max(0, left) % 86400).padStart(5, "0");
  return (
    <div className="cee-interval-countdown">
      <p>
        {formatMatchTime(at, now)} · {draw ? "抽签" : "开赛"}
      </p>
      {left > 0 ? (
        <strong className="cee-interval-time" data-long={days > 0 || undefined}>
          {days > 0 ? <small>{days} 天 </small> : null}
          {clock}
        </strong>
      ) : (
        <strong>{draw ? "等待抽签" : "等待开赛"}</strong>
      )}
    </div>
  );
}

function Previous({
  view,
  now,
  match,
  entrants,
}: Props & {
  match: CEETournamentMatchEntry;
  entrants: TournamentEntrants;
}) {
  const { rows, awarded } = matchup(match, entrants, now);
  const ranked = rows.toSorted((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  return (
    <section className="cee-interval-result" aria-label="上一场赛果">
      <div className="cee-interval-kicker">
        <Trophy aria-hidden="true" />
        上一场赛果
        <span>{awarded ? "裁定名次" : match.bestOf > 1 ? "局分" : "得分"}</span>
      </div>
      <h2>{titleOf(view, match)}</h2>
      <ol data-dense={ranked.length > 5 || undefined}>
        {ranked.slice(0, 8).map((row) => (
          <li key={row.entrantId} data-winner={row.rank === 1 || undefined}>
            <span className="cee-interval-place">{row.rank}</span>
            <span className="cee-interval-name">{row.name}</span>
            {row.extra !== null ? <small>加赛 {row.extra}</small> : null}
            {row.overtime !== null && !awarded ? <small>加时 {row.overtime}</small> : null}
            <b>{awarded ? row.verdict : row.score}</b>
          </li>
        ))}
      </ol>
      {ranked.length > 8 ? <p>共 {ranked.length} 方 · 展示前 8 位</p> : null}
    </section>
  );
}

function Spotlight({ view, now, schedule }: Props & { schedule: ReturnType<typeof programme> }) {
  const { match, draw, entrants, pending } = schedule;
  if (draw) {
    const title = drawTitle(draw.draw.round, draw.stage);
    return (
      <>
        <p className="cee-interval-kicker">直播抽签</p>
        <h2>{draw.stage.name === title ? title : `${draw.stage.name} · ${title}`}</h2>
        {draw.draw.status === "drawing" ? (
          <strong>
            已揭晓 {draw.draw.revealed} / {draw.draw.total}
          </strong>
        ) : (
          <Countdown at={draw.draw.at!} now={now} draw />
        )}
      </>
    );
  }
  if (match) {
    const live = match.status === "live";
    const opponents = matchEntrants(match, entrants);
    const board = live ? matchup(match, entrants, now) : null;
    return (
      <>
        <p className="cee-interval-kicker">{live ? "正在比赛" : "下一场"}</p>
        <h2>{titleOf(view, match)}</h2>
        {board ? (
          <div className="cee-interval-pairing">
            {board.rows.map((row) => (
              <span key={row.entrantId}>
                {row.name} <b>{row.score}</b>
              </span>
            ))}
          </div>
        ) : (
          <p className="cee-interval-pairing">
            {opponents.map(({ name }) => name).join(opponents.length === 2 ? "  对  " : "、")}
          </p>
        )}
        {board ? (
          <strong>{board.step ?? "比赛进行中"}</strong>
        ) : (
          <Countdown at={match.startAt} now={now} draw={false} />
        )}
      </>
    );
  }
  return <ScheduleNotice ended={view.phase === "finished"} pending={pending} />;
}

function ScheduleNotice({ ended, pending }: { ended: boolean; pending: boolean }) {
  return (
    <>
      <p className="cee-interval-kicker">{ended ? "赛事落幕" : "赛事动态"}</p>
      <h2>{ended ? "本届赛事已结束" : pending ? "赛果待裁定" : "赛程待公布"}</h2>
      {ended ? <p className="cee-interval-pairing">感谢收看</p> : null}
    </>
  );
}

/** 整届赛事的场间转播画面。赛况与时钟都来自外层，渲染不会打开对局或发出赛事指令。 */
export function CEETournamentIntervalScreen({ view, now }: Props) {
  const schedule = useMemo(() => programme(view), [view]);
  const { previous, completed, match, draw } = schedule;
  const live = match?.status === "live" || draw?.draw.status === "drawing";
  const state = live
    ? "直播中"
    : view.phase === "finished"
      ? "已完赛"
      : previous
        ? "场间休息"
        : "赛前候场";
  return (
    <div className="cee-interval">
      <header>
        <Trophy aria-hidden="true" />
        <h1>{view.info.title}</h1>
        <p data-live={live || undefined}>
          <Radio aria-hidden="true" />
          {state}
        </p>
      </header>
      <div className="cee-interval-main" data-solo={!previous || undefined}>
        <section className="cee-interval-focus" aria-label="转播预告">
          <Spotlight view={view} now={now} schedule={schedule} />
        </section>
        {previous ? (
          <Previous view={view} now={now} match={previous} entrants={schedule.entrants} />
        ) : null}
      </div>
      <footer>
        <p>{completed ? `已完赛 ${completed} 场` : "锦标赛"}</p>
        <p>
          <Clock3 aria-hidden="true" />
          {formatTournamentMoment(now)} <span>{tournamentTimeZone(now).offset}</span>
        </p>
      </footer>
    </div>
  );
}
