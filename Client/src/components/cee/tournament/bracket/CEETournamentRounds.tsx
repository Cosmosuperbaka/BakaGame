import { Fragment } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import type { CEETournamentNode, CEETournamentStageView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { listItem } from "@/lib/motion/Choreography";
import { PLACING_WAIT, recordText, stageParts } from "@/lib/tournament/Labels";
import { matchTitle } from "@/lib/tournament/Locate";
import { nodeMatchup } from "@/lib/tournament/Matchup";
import {
  currentRound,
  eliminationRegions,
  leagueRounds,
  swissColumns,
  type RoundRegion,
  type SwissExit,
} from "@/lib/tournament/Rounds";
import { CEETournamentMatchCard } from "../CEETournamentMatchCard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEarlierRounds } from "./CEETournamentEarlierRounds";
import { CEETournamentExitCard } from "./CEETournamentExitCard";
import {
  CEETournamentPoolSection,
  CEETournamentRoundColumn,
  CEETournamentRoundsScroller,
} from "./CEETournamentRoundColumns";
import { useCEEEarlierRounds } from "./UseCEEEarlierRounds";

/** 一格里的对局，后面跟着轮空的。下一轮排出来时，新的几场依次出现。 */
function Matches({
  stage,
  nodes,
  byes,
}: {
  stage: CEETournamentStageView;
  nodes: readonly CEETournamentNode[];
  byes: readonly string[];
}) {
  const { view, entrants, own, now, openMatch } = useCEETournamentScope();
  return (
    <ol className="space-y-2">
      <AnimatePresence initial={false}>
        {nodes.map((node) => {
          const match = view.matches.find(({ id }) => id === node.matchId);
          const title = matchTitle(node, stage, match);
          return (
            <motion.li key={node.id} variants={listItem} initial="initial" animate="animate">
              <CEETournamentMatchCard
                matchup={nodeMatchup(node, match, stage, view.stages, entrants, now)}
                title={`${stage.name}${title}`}
                own={own}
                compact
                onOpen={(event) => openMatch({ nodeId: node.id, matchId: node.matchId }, event)}
              />
            </motion.li>
          );
        })}
      </AnimatePresence>
      {byes.map((id) => (
        <li
          key={id}
          data-entrant={id}
          className="flex items-center gap-2 rounded-md border border-dashed px-3 py-1 text-sm"
        >
          <span className="min-w-0 truncate">{entrants.get(id)?.name}</span>
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">本轮轮空</span>
        </li>
      ))}
    </ol>
  );
}

/** 还没排出来的几场：只占位置，写明有几场、在等什么。 */
function PlannedMatches({ count, waits }: { count: number | null; waits: string }) {
  if (count === 0) return null;
  return (
    <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
      {count === null ? "场数等上一轮打完才知道" : `${count} 场，${waits}`}
    </p>
  );
}
/** 人已经齐了、只差定对阵的写等抽签或等主办方；第 1 轮前面没有别的轮次，等的是人。 */
function roundWaits(stage: CEETournamentStageView, round: number): string {
  const { drawable, draws } = stage;
  const key = `r${round}`;
  if (stage.pairing === "manual" && stage.manual.some((placing) => placing.round === key))
    return PLACING_WAIT;
  if (
    drawable.includes(key) ||
    draws.some((draw) => draw.round === key && draw.status === "drawing")
  )
    return "等抽签";
  return round === 1 ? "等人到齐" : "等上一轮打完";
}

// ---------- 瑞士轮 ----------

/** 打满胜场或负场的几方，写在他们打完那一轮的下一列；去处都一样时只写战绩。 */
function SwissExitCard({ exit, parting }: { exit: SwissExit | null; parting: boolean }) {
  if (!exit?.entrantIds.length) return null;
  const advanced = exit.outcome === "advanced";
  return (
    <CEETournamentExitCard
      record={recordText(exit.record)}
      label={parting ? (advanced ? "晋级" : "淘汰") : null}
      advanced={advanced}
      rows={exit.entrantIds.map((entrantId) => ({ entrantId }))}
    />
  );
}

export function CEETournamentSwiss({
  stage,
  embedded = false,
}: {
  stage: CEETournamentStageView;
  embedded?: boolean;
}) {
  const { view } = useCEETournamentScope();
  if (stage.format.kind !== "swiss") return null;
  const { wins, losses } = stage.format;
  const parting = stageParts(stage, view.stages);
  // 最后一列只写去向：还没有人走到那一步时不占地方。
  const columns = swissColumns(stage).filter(
    ({ pools, advanced, eliminated }) =>
      pools.length || advanced?.entrantIds.length || eliminated?.entrantIds.length
  );
  const playing =
    columns.find(({ pools }) => pools.some(({ nodes }) => nodes.some(isOpen)))?.round ??
    columns.find(({ pools }) => pools.some(({ nodes }) => !nodes.length))?.round;
  const stakesOf = ([won, lost]: [number, number]) => {
    if (!parting) return "";
    const up = won === wins - 1;
    const down = lost === losses - 1;
    if (up && down) return "一战定去留";
    return up ? "胜者晋级" : down ? "败者淘汰" : "";
  };
  return (
    <CEETournamentRoundsScroller label={`${stage.name}对阵图`} embedded={embedded}>
      {columns.map(({ round, pools, advanced, eliminated }) => (
        <CEETournamentRoundColumn
          key={round}
          title={pools.length ? `第 ${round} 轮` : "去向"}
          current={!embedded && round === playing}
        >
          <div className="cee-round-linked flex flex-1 flex-col gap-5">
            <SwissExitCard exit={advanced} parting={parting} />
            {pools.map(({ record, nodes, byes, planned }) => {
              const stakes = stakesOf(record);
              return (
                <CEETournamentPoolSection
                  key={record.join()}
                  title={recordText(record)}
                  badge={
                    stakes ? (
                      <Badge variant="subtle" size="xs">
                        {stakes}
                      </Badge>
                    ) : null
                  }
                >
                  {nodes.length || byes.length ? (
                    <Matches stage={stage} nodes={nodes} byes={byes} />
                  ) : (
                    <PlannedMatches count={planned} waits={roundWaits(stage, round)} />
                  )}
                </CEETournamentPoolSection>
              );
            })}
            <SwissExitCard exit={eliminated} parting={parting} />
          </div>
        </CEETournamentRoundColumn>
      ))}
    </CEETournamentRoundsScroller>
  );
}
const isOpen = ({ status }: CEETournamentNode) => status !== "done" && status !== "bye";

// ---------- 混战与抽签的淘汰赛 ----------

function EliminationRegion({
  stage,
  region: { title, columns },
  embedded = false,
}: {
  stage: CEETournamentStageView;
  region: RoundRegion;
  embedded?: boolean;
}) {
  const playing = columns.findIndex(({ nodes }) => nodes.some(isOpen));
  const earlier = useCEEEarlierRounds(Math.max(0, playing));
  const hidden = embedded ? 0 : earlier.hidden;
  const visible = columns.slice(hidden);
  return (
    <section className="space-y-3">
      {title || (!embedded && earlier.count) ? (
        <div className="flex items-center justify-between gap-3">
          {title ? <h4 className="font-serif text-base font-semibold">{title}</h4> : null}
          {embedded ? null : <CEETournamentEarlierRounds {...earlier} />}
        </div>
      ) : null}
      <CEETournamentRoundsScroller
        key={hidden}
        label={`${stage.name}${title ?? ""}对阵图`}
        embedded={embedded}
      >
        {visible.map((column, index) => (
          <Fragment key={column.key}>
            {embedded && index > 0 ? (
              <span
                aria-hidden="true"
                className="flex shrink-0 items-center self-stretch text-muted-foreground/60"
              >
                <ChevronRight className="size-4" />
              </span>
            ) : null}
            <CEETournamentRoundColumn
              title={column.title}
              note={column.note}
              current={!embedded && !earlier.open && column === columns[playing]}
            >
              <div className="cee-round-linked flex flex-1 flex-col">
                <Matches stage={stage} nodes={column.nodes} byes={column.byes} />
              </div>
            </CEETournamentRoundColumn>
          </Fragment>
        ))}
      </CEETournamentRoundsScroller>
    </section>
  );
}

export function CEETournamentElimination({
  stage,
  embedded = false,
}: {
  stage: CEETournamentStageView;
  embedded?: boolean;
}) {
  return (
    <div className={embedded ? "space-y-5" : "space-y-8"}>
      {eliminationRegions(stage).map((region) => (
        <EliminationRegion
          key={region.title ?? "rounds"}
          stage={stage}
          region={region}
          embedded={embedded}
        />
      ))}
    </div>
  );
}

// ---------- 循环赛 ----------

export function CEETournamentLeagueRounds({
  stage,
  embedded = false,
}: {
  stage: CEETournamentStageView;
  embedded?: boolean;
}) {
  const rounds = leagueRounds(stage);
  const playing = currentRound(rounds);
  return (
    <CEETournamentRoundsScroller label={`${stage.name}赛程`} embedded={embedded}>
      {rounds.map(({ round, nodes, byes }) => (
        <CEETournamentRoundColumn
          key={round}
          title={`第 ${round} / ${rounds.length} 轮`}
          current={!embedded && round === playing}
        >
          <Matches stage={stage} nodes={nodes} byes={byes} />
        </CEETournamentRoundColumn>
      ))}
    </CEETournamentRoundsScroller>
  );
}
