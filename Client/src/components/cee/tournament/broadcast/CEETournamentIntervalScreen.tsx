import type { CSSProperties } from "react";
import type { CEETournamentMatchEntry, CEETournamentView } from "@bakagame/shared";
import { upcomingDraws } from "@/lib/tournament/Draws";
import {
  matchEntrants,
  tournamentEntrants,
  type TournamentEntrants,
} from "@/lib/tournament/Entrants";
import { drawTitle, nodeTitle } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { matchup, type MatchupRow } from "@/lib/tournament/Matchup";
import {
  formatMatchTime,
  formatPlanned,
  formatTournamentClock,
  formatTournamentMoment,
  tournamentTimeZone,
} from "@/lib/tournament/Time";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentOfficialMark } from "../CEETournamentOfficialMark";
import "./CEETournamentIntervalScreen.css";

type Props = { view: CEETournamentView; now: number };

/** 混战一屏最多列几方，再多只写总数。 */
const MOST_ROWS = 8;

/** 只取公开赛程，不以安排顺序或开始时刻猜测谁最后完赛。 */
function programme(view: CEETournamentView, now: number) {
  const matches = view.open ? view.matches : [];
  const completed = matches.filter((match) => match.result !== null);
  const previous = completed.toSorted((a, b) => b.result!.endedAt - a.result!.endedAt)[0];
  const live = matches.find((match) => match.status === "live");
  const waiting = matches
    .filter((match) => match.status === "waiting")
    .sort((a, b) => a.startAt - b.startAt)[0];
  const plan =
    view.open && !live
      ? view.stages
          .flatMap((stage) =>
            stage.nodes.flatMap((node) => {
              const { plan } = node;
              if (
                !plan ||
                node.matchId ||
                plan.endAt <= now ||
                (node.status !== "pending" && node.status !== "undrawn")
              )
                return [];
              return [{ node, plan, stage }];
            })
          )
          .sort((a, b) => a.plan.startAt - b.plan.startAt)[0]
      : undefined;
  const nextPlan = plan && (!waiting || plan.plan.startAt < waiting.startAt) ? plan : undefined;
  const nextAt = nextPlan?.plan.startAt ?? waiting?.startAt ?? Infinity;
  const draw = upcomingDraws(view.open ? view.stages : []).find(
    ({ draw }) => draw.reveal !== "instant" && (draw.status === "drawing" || draw.at !== null)
  );
  const drawing = draw?.draw.status === "drawing";
  const showDraw = draw && (drawing || (!live && draw.draw.at! < nextAt));
  return {
    previous,
    completed: completed.length,
    draw: showDraw ? draw : undefined,
    plan: showDraw ? undefined : nextPlan,
    match: showDraw || nextPlan ? undefined : (live ?? waiting),
    pending: matches.some(({ status }) => status === "expired"),
    entrants: tournamentEntrants(view),
  };
}

const titleOf = (view: CEETournamentView, match: CEETournamentMatchEntry) =>
  locateMatch(view, { nodeId: match.nodeId, matchId: match.id })?.full ?? match.title;

/** 名字大约占几个汉字宽，长名字照它缩小，尽量一行写完。 */
const emsOf = (name: string) =>
  [...name].reduce((sum, char) => sum + (char.codePointAt(0)! < 0x2e80 ? 0.62 : 1), 0);
const fitName = (name: string) => ({ "--ems": emsOf(name) }) as CSSProperties;

// ---------- 书眉 ----------

/** 哪个赛事、现在是什么时候；右边的钟一直在走，没有比赛时也看得出画面没停。 */
function Masthead({ view, now, state, live }: Props & { state: string; live: boolean }) {
  const { name, offset } = tournamentTimeZone(now);
  return (
    <>
      <header className="cee-interval-head">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3">
            <h1 className="min-w-0 truncate font-serif text-3xl leading-tight font-bold">
              {view.info.title}
            </h1>
            {view.official ? <CEETournamentOfficialMark /> : null}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xl font-semibold">
            {live ? <CEETournamentLiveDot className="size-2" /> : null}
            <p>{state}</p>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-base text-muted-foreground">{name || offset}</p>
          <p className="font-serif text-4xl leading-none font-semibold tabular-nums">
            {formatTournamentMoment(now)}
          </p>
        </div>
      </header>
      <div aria-hidden="true" className="cee-interval-rule" />
    </>
  );
}

// ---------- 左页：接下来播什么 ----------

/** 向上取整，最后不到一秒仍是候场。是否已经开始由公开赛况决定。 */
function Countdown({ at, now, draw }: { at: number; now: number; draw: boolean }) {
  const left = Math.ceil((at - now) / 1000);
  const days = Math.floor(left / 86400);
  const clock = formatTournamentClock(Math.max(0, left) % 86400).padStart(5, "0");
  const time = left > 0 ? formatMatchTime(at, now) : formatPlanned("原定", at, now);
  const action = draw ? "抽签" : "开赛";
  return (
    <div className="cee-interval-foretell">
      <p className="text-xl text-muted-foreground tabular-nums">
        {time} {action}
      </p>
      {left > 0 ? (
        <p className="cee-interval-figure" data-size={days > 0 ? "long" : "clock"}>
          {days > 0 ? <small>{days} 天 </small> : null}
          {clock}
        </p>
      ) : (
        <p className="cee-interval-figure">等待{action}</p>
      )}
    </div>
  );
}

type Contender = Pick<MatchupRow, "entrantId" | "name" | "score">;
/** 还没开打的一场有谁，都没有比分。 */
const lineupOf = (match: CEETournamentMatchEntry, entrants: TournamentEntrants): Contender[] =>
  matchEntrants(match, entrants).map(({ id, name }) => ({ entrantId: id, name, score: null }));

/** 一场里的一方；打起来以后名字旁边写比分。 */
function Side({ side: { name, score } }: { side: Contender }) {
  return (
    <p className="cee-interval-side" style={fitName(name)}>
      <span className="cee-interval-name truncate">{name}</span>
      {score === null ? null : <span className="cee-interval-score">{score}</span>}
    </p>
  );
}

/** 谁对谁：两方各占一行大字；多方候场时连着写，打起来后按名次列比分。 */
function Contenders({ sides }: { sides: readonly Contender[] }) {
  const scored = sides.some(({ score }) => score !== null);
  const [left, right] = sides;
  if (left && right && sides.length === 2)
    return (
      <div className="cee-interval-duel" data-scored={scored || undefined}>
        <Side side={left} />
        <p className="cee-interval-versus">对</p>
        <Side side={right} />
      </div>
    );
  if (!scored)
    return <p className="cee-interval-roster">{sides.map(({ name }) => name).join("、")}</p>;
  return (
    <>
      <ol className="cee-interval-standing">
        {sides.slice(0, MOST_ROWS).map(({ entrantId, name, score }) => (
          <li key={entrantId}>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span>{score}</span>
          </li>
        ))}
      </ol>
      <Rest total={sides.length} />
    </>
  );
}

/** 列不下的只写一共几方。 */
const Rest = ({ total }: { total: number }) =>
  total > MOST_ROWS ? (
    <p className="cee-interval-rest text-muted-foreground">
      共 {total} 方，只列前 {MOST_ROWS} 名
    </p>
  ) : null;

/** 抽签与没有赛程可播时，标题就是这一页的正文。 */
const Headline = ({ children }: { children: string }) => (
  <div className="cee-interval-body">
    <h2 className="cee-interval-headline">{children}</h2>
  </div>
);

/** 只展示已公开且席位齐全的对阵。按赛程列出同一阶段，不把签位顺序说成开赛顺序。 */
function confirmedPairings(view: CEETournamentView, entrants: TournamentEntrants) {
  if (!view.open || !view.locked) return null;
  for (const stage of view.stages) {
    const rows = stage.nodes.flatMap((node) => {
      if (node.status !== "ready" || node.matchId || node.plan || node.slots.length < 2) return [];
      const names = node.slots.flatMap(({ entrantId }) =>
        entrantId ? (entrants.get(entrantId)?.name ?? []) : []
      );
      return names.length === node.slots.length ? [{ node, names }] : [];
    });
    if (rows.length) return { stage, rows };
  }
  return null;
}

const MAX_PAIRINGS = 4;
function Unscheduled({
  view,
  entrants,
}: {
  view: CEETournamentView;
  entrants: TournamentEntrants;
}) {
  const ready = confirmedPairings(view, entrants);
  if (!ready) return <Headline>赛程待公布</Headline>;
  const { stage, rows } = ready;
  return (
    <>
      <p className="cee-interval-kicker text-primary">已确定对阵</p>
      <div className="flex items-end gap-4">
        <h2 className="cee-interval-title min-w-0 flex-1 text-2xl">{stage.name}</h2>
        <p className="shrink-0 text-lg text-muted-foreground">开赛时间待定</p>
      </div>
      <ul className="cee-interval-table" aria-label="已确定对阵">
        {rows.slice(0, MAX_PAIRINGS).map(({ node, names }) => (
          <li key={node.id} className="cee-interval-row cee-interval-pair">
            <span className="cee-interval-aside text-muted-foreground">
              {nodeTitle(node, stage)}
            </span>
            {names.length === 2 ? (
              <>
                <span className="cee-interval-entrant truncate text-end" style={fitName(names[0]!)}>
                  {names[0]}
                </span>
                <span className="cee-interval-aside text-muted-foreground">对</span>
                <span
                  className="cee-interval-entrant truncate text-start"
                  style={fitName(names[1]!)}
                >
                  {names[1]}
                </span>
              </>
            ) : (
              <span className="min-w-0 flex-1 truncate text-end">{names.join("、")}</span>
            )}
          </li>
        ))}
      </ul>
      {rows.length > MAX_PAIRINGS ? (
        <p className="cee-interval-rest text-muted-foreground">
          本阶段另有 {rows.length - MAX_PAIRINGS} 场对阵已确定
        </p>
      ) : null}
    </>
  );
}

function Spotlight({ view, now, schedule }: Props & { schedule: ReturnType<typeof programme> }) {
  const { match, draw, entrants, pending } = schedule;
  if (draw) {
    const title = drawTitle(draw.draw.round, draw.stage);
    return (
      <>
        <p className="cee-interval-kicker text-primary">直播抽签</p>
        <Headline>{draw.stage.name === title ? title : `${draw.stage.name} · ${title}`}</Headline>
        {draw.draw.status === "drawing" ? (
          <div className="cee-interval-foretell">
            <p className="cee-interval-figure">
              已揭晓 {draw.draw.revealed} / {draw.draw.total}
            </p>
          </div>
        ) : (
          <Countdown at={draw.draw.at!} now={now} draw />
        )}
      </>
    );
  }
  if (schedule.plan) {
    const { node, plan } = schedule.plan;
    const place = locateMatch(view, { nodeId: node.id, matchId: null });
    return (
      <>
        <p className="cee-interval-kicker text-primary">
          {node.status === "undrawn" ? "下一场 · 等待抽签" : "下一场 · 参赛方待定"}
        </p>
        <Headline>{place?.full ?? plan.title}</Headline>
        <Countdown at={plan.startAt} now={now} draw={false} />
      </>
    );
  }
  if (match) {
    const board = match.status === "live" ? matchup(match, entrants, now) : null;
    return (
      <>
        <p className="cee-interval-kicker text-primary">{board ? "正在比赛" : "下一场"}</p>
        <h2 className="cee-interval-title text-2xl">{titleOf(view, match)}</h2>
        <div className="cee-interval-body">
          <Contenders sides={board?.rows ?? lineupOf(match, entrants)} />
        </div>
        {board ? (
          <div className="cee-interval-foretell">
            <p className="cee-interval-figure">{board.step ?? "比赛进行中"}</p>
          </div>
        ) : (
          <Countdown at={match.startAt} now={now} draw={false} />
        )}
      </>
    );
  }
  if (view.phase === "finished") return <Headline>本届赛事已结束</Headline>;
  if (pending) return <Headline>赛果待裁定</Headline>;
  return <Unscheduled view={view} entrants={entrants} />;
}

// ---------- 右页：上一场赛果 ----------

/** 两方时字最大，越多越密，八方也摆得进一页。 */
const densityOf = (count: number) => (count === 2 ? "duel" : count > 4 ? "dense" : undefined);

/** 三线表：按名次排，冠军加重。 */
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
    <section className="cee-interval-leaf" aria-label="上一场赛果">
      <p className="cee-interval-kicker text-muted-foreground">上一场赛果</p>
      <div className="flex items-end gap-4">
        <h2 className="cee-interval-title min-w-0 flex-1 text-2xl">{titleOf(view, match)}</h2>
        <p className="mt-2 shrink-0 text-lg text-muted-foreground">
          {awarded ? "裁定名次" : match.bestOf > 1 ? "局分" : "得分"}
        </p>
      </div>
      <ol className="cee-interval-table" data-density={densityOf(ranked.length)}>
        {ranked.slice(0, MOST_ROWS).map((row) => (
          <li
            key={row.entrantId}
            data-winner={row.rank === 1 || undefined}
            className="cee-interval-row"
            style={fitName(row.name)}
          >
            <span className="cee-interval-place">{row.rank}</span>
            <span className="cee-interval-entrant truncate">{row.name}</span>
            {row.extra !== null ? (
              <span className="cee-interval-aside">加赛 {row.extra}</span>
            ) : null}
            {row.overtime !== null && !awarded ? (
              <span className="cee-interval-aside">加时 {row.overtime}</span>
            ) : null}
            <span className="cee-interval-mark">{awarded ? row.verdict : row.score}</span>
          </li>
        ))}
      </ol>
      <Rest total={ranked.length} />
    </section>
  );
}

/** 整届赛事的场间转播画面。赛况与时钟都来自外层，渲染不会打开对局或发出赛事指令。 */
export function CEETournamentIntervalScreen({ view, now }: Props) {
  const schedule = programme(view, now);
  const { previous, completed, match, draw, entrants } = schedule;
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
      <div className="cee-interval-page font-ui">
        <Masthead view={view} now={now} state={state} live={live} />
        <div className="cee-interval-sheet" data-solo={!previous || undefined}>
          <section className="cee-interval-leaf" aria-label="转播预告">
            <Spotlight view={view} now={now} schedule={schedule} />
          </section>
          {previous ? (
            <Previous view={view} now={now} match={previous} entrants={entrants} />
          ) : null}
        </div>
        <footer className="cee-interval-foot text-sm text-muted-foreground">
          <p className="font-serif font-semibold">BakaGame</p>
          {completed ? <p className="tabular-nums">已完赛 {completed} 场</p> : null}
        </footer>
      </div>
    </div>
  );
}
