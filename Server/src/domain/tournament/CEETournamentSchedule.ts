// ==================== 赛制：整张赛制图的推导 ====================
// 整个赛程由「赛制图 + 各场赛果 + 揭晓的抽签」推导，不另存中间状态：
// 每次读取都从头算一遍，赛果一落盘后面的对阵与名次就跟着更新。
import {
  ceeTournamentSeatsOf,
  isCEETournamentBracket,
  planCEETournament,
  planCEETournamentSwiss,
  shareCEETournament,
  type CEETournamentBoard,
  type CEETournamentBucket,
  type CEETournamentElimination,
  type CEETournamentFormat,
  type CEETournamentSeat,
  type CEETournamentStage,
  type CEETournamentStageView,
} from "../../shared/CEETournament";
import { runCEETournamentBracket } from "./CEETournamentBracket";
import {
  CEETournamentScheduleConflict,
  type CEETournamentDrawing,
  type CEETournamentDraws,
  type CEETournamentFixture,
  type CEETournamentFixtures,
  type CEETournamentStageRun,
} from "./CEETournamentFixtures";
import { dealCEETournamentHeats, requireCEETournamentDraw } from "./CEETournamentHeats";
import { runCEETournamentLeague } from "./CEETournamentLeague";
import { runCEETournamentPools } from "./CEETournamentPools";
import { rankCEETournament } from "./CEETournamentStandings";
import { runCEETournamentSwiss } from "./CEETournamentSwiss";

/** 一个阶段此刻的全部状态。 */
export interface CEETournamentStageState {
  readonly stage: CEETournamentStage;
  readonly layer: number;
  readonly status: CEETournamentStageView["status"];
  readonly seats: readonly CEETournamentSeat[];
  readonly buckets: CEETournamentBucket[];
  readonly run: CEETournamentStageRun;
}
export interface CEETournamentSchedule {
  /** 次序同赛制图里的次序。 */
  readonly stages: readonly CEETournamentStageState[];
  readonly boards: CEETournamentBoard[];
  /** 全部阶段都打完了；还没定赛制时为假。 */
  readonly finished: boolean;
}

/** 只分组：按种子蛇形分，或抽签。各组依次占一段名次。 */
function runSplit(
  format: Extract<CEETournamentFormat, { kind: "split" }>,
  {
    prefix,
    drawn,
    count,
    entrants,
    kin,
  }: {
    prefix: string;
    drawn: boolean;
    count: number;
    entrants: readonly string[] | null;
    kin: (left: string, right: string) => boolean;
  },
  draws: CEETournamentDraws
): CEETournamentStageRun {
  const heats = shareCEETournament(count, format.groups);
  const clash = (left: string, right: string) => Number(kin(left, right));
  const drawings: CEETournamentDrawing[] = [];
  let groups: readonly (readonly string[])[] | null = null;
  if (entrants && drawn) {
    const pools = [{ members: entrants, heats }];
    const drawing = draws.get(`${prefix}-p1`);
    if (drawing) groups = requireCEETournamentDraw(`${prefix}-p1`, drawing, pools);
    else drawings.push({ round: "p1", pools, tiered: true, clash });
  } else if (entrants) groups = dealCEETournamentHeats(entrants, heats, clash);
  return {
    nodes: [],
    table: [],
    batches: [{ size: count, entrants: groups ? entrants! : [] }],
    order: groups ? groups.flat() : Array.from({ length: count }, () => undefined),
    ranges: new Map(),
    drawings,
  };
}

function runStage(
  stage: CEETournamentStage,
  seats: readonly CEETournamentSeat[],
  exact: boolean,
  fixtures: CEETournamentFixtures,
  draws: CEETournamentDraws
): CEETournamentStageRun {
  const { id: prefix, format, pairing } = stage;
  const count = seats.length;
  const sides = seats.map((seat) => seat.entrantId ?? undefined);
  const known = sides.every((side) => side !== undefined);
  const upstream = new Map(seats.map((seat) => [seat.entrantId, seat.from?.stageId]));
  const kin = (left: string, right: string) =>
    upstream.get(left) !== undefined && upstream.get(left) === upstream.get(right);
  if (isCEETournamentBracket(stage)) {
    // 主办方直接排的种子还没填满时，整个阶段都不能开打；上游决出一个就先填一个。
    const open = seats.some((seat) => seat.from === null && seat.entrantId === null);
    return runCEETournamentBracket(
      {
        prefix,
        format: format as CEETournamentElimination,
        entrants: open ? sides.map(() => undefined) : sides,
      },
      fixtures
    );
  }
  const drawn = pairing === "draw";
  const options = { prefix, drawn, count, entrants: known ? sides : null, kin };
  switch (format.kind) {
    case "split":
      return runSplit(format, options, draws);
    case "league":
      return runCEETournamentLeague({ ...options, format }, fixtures, draws);
    case "swiss":
      if (known)
        return runCEETournamentSwiss(
          { prefix, format, drawn, entrants: sides, exact, kin },
          fixtures,
          draws
        );
      return {
        nodes: [],
        table: [],
        batches: exact
          ? seats.map(() => ({ size: 1, entrants: [] }))
          : [{ size: count, entrants: [], loose: true }],
        order: seats.map(() => undefined),
        ranges: new Map(),
        drawings: [],
      };
    default:
      return runCEETournamentPools({ ...options, format }, fixtures, draws);
  }
}

const isClosed = ({ status }: CEETournamentStageRun["nodes"][number]) =>
  status === "done" || status === "bye" || status === "skipped";

/**
 * 推导整个赛程。对局或抽签与赛程对不上时抛 `CEETournamentScheduleConflict`：
 * 收命令时由此拒绝会打乱已排对局的改动，读盘时则说明数据损坏。
 */
export function projectCEETournament(
  stages: readonly CEETournamentStage[],
  fixtures: readonly CEETournamentFixture[],
  draws: ReadonlyMap<string, readonly (readonly string[])[]>
): CEETournamentSchedule {
  const { order, stages: plans } = planCEETournament(stages);
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const byNode: CEETournamentFixtures = new Map(
    fixtures.map((fixture) => [fixture.nodeId, fixture])
  );
  const used = new Set<string>();
  const tracked: CEETournamentDraws = {
    get(key) {
      const groups = draws.get(key);
      if (groups) used.add(key);
      return groups;
    },
  };
  /** 名次还要往下游送人的阶段。 */
  const feeding = new Set(
    stages.flatMap((stage) =>
      stage.entries.flatMap((entry) => (entry.kind === "ranks" ? [entry.stageId] : []))
    )
  );
  const states = new Map<string, CEETournamentStageState>();
  for (const stageId of order) {
    const stage = byId.get(stageId)!;
    const seats = ceeTournamentSeatsOf(stage).map((seat) =>
      seat.from
        ? {
            ...seat,
            entrantId: states.get(seat.from.stageId)?.run.order[seat.from.rank - 1] ?? null,
          }
        : seat
    );
    const run = runStage(stage, seats, feeding.has(stageId), byNode, tracked);
    const waiting = seats.some((seat) => seat.entrantId === null);
    const finished =
      run.nodes.every(isClosed) && run.order.every((entrantId) => entrantId !== undefined);
    states.set(stageId, {
      stage,
      layer: plans.get(stageId)!.layer,
      status: waiting ? "waiting" : finished ? "finished" : "running",
      seats,
      buckets:
        stage.format.kind === "swiss" ? planCEETournamentSwiss(stage.format, seats.length) : [],
      run,
    });
  }
  const nodes = new Set([...states.values()].flatMap(({ run }) => run.nodes.map(({ id }) => id)));
  const stray = fixtures.find((fixture) => !nodes.has(fixture.nodeId));
  if (stray) throw new CEETournamentScheduleConflict({ matchId: stray.matchId });
  const lost = [...draws.keys()].find((key) => !used.has(key));
  if (lost !== undefined) throw new CEETournamentScheduleConflict({ draw: lost });
  const ordered = stages.map((stage) => states.get(stage.id)!);
  return {
    stages: ordered,
    boards: rankCEETournament(ordered, byNode),
    finished: ordered.length > 0 && ordered.every((state) => state.status === "finished"),
  };
}
