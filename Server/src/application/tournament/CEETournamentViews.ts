// ==================== 赛事：赛事页视图 ====================
// 整张赛事页只分三档，同一档的人共用一份；因人而异的只有很小的 self。
// 账号编号从不下发，预填名单里的 QQ 号只给管理员看打码后的样子。
import { isDeepStrictEqual } from "node:util";
import type {
  CEETournamentDrawView,
  CEETournamentLiveScore,
  CEETournamentManualRound,
  CEETournamentMatchEntry,
  CEETournamentMemberView,
  CEETournamentPracticeEntry,
  CEETournamentSelfView,
  CEETournamentStageView,
  CEETournamentView,
} from "../../shared/CEETournament";
import { ceeTournamentDrawOrder, shareCEETournament } from "../../shared/CEETournamentPlan";
import { ceeTournamentFormatOf } from "../../domain/tournament/CEETournamentArrangement";
import {
  ceeTournamentDrawNextAt,
  ceeTournamentDrawRevealed,
} from "../../domain/tournament/CEETournamentDraws";
import { ceeTournamentPlacesOf } from "../../domain/tournament/CEETournamentFixtures";
import { dealCEETournamentHeats } from "../../domain/tournament/CEETournamentHeats";
import {
  isCEETournamentBetweenGames,
  type CEETournamentPlay,
} from "../../domain/tournament/CEETournamentPlay";
import {
  countOpenCEETournamentPredictions,
  countUnansweredCEETournamentPredictions,
} from "../../domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentLockedStages,
  ceeTournamentPhaseOf,
  ceeTournamentRulesOf,
  ceeTournamentScheduleOf,
  isCEETournamentApplying,
  isCEETournamentLocked,
  isCEETournamentMemberSeated,
  isCEETournamentPlayer,
  type CEETournamentDrawRecord,
  type CEETournamentMatchRecord,
  type CEETournamentMemberRecord,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentStageState } from "../../domain/tournament/CEETournamentSchedule";
import {
  ceeTournamentSubstitutionsOf,
  ceeTournamentSubstitutionStandings,
  ceeTournamentSuccessorsOf,
} from "../../domain/tournament/CEETournamentSubstitutions";
import {
  ceeTournamentScoreOf,
  rankCEETournamentGame,
} from "../../domain/tournament/CEETournamentScoring";
import {
  ceeTournamentStarRulesOf,
  settleCEETournamentStars,
} from "../../domain/tournament/CEETournamentStars";
import {
  canCreateCEETournamentPractice,
  ceeTournamentEntrancesOf,
  ceeTournamentMemberOf,
  type CEETournamentAccess,
  type CEETournamentVisitor,
  ceeTournamentStaffOf,
} from "./CEETournamentAccess";
import { awardStatsOf } from "./CEETournamentRatings";
import {
  ceeTournamentWindowOf,
  countedCEETournamentStats,
  type CEETournamentRuntime,
} from "./CEETournamentRuntime";

// ---------- 对局 ----------

export function ceeTournamentLiveScore(play: CEETournamentPlay): CEETournamentLiveScore {
  const { question } = play;
  const { game, wins, number } = play.series;
  const places = ceeTournamentPlacesOf({ ranking: rankCEETournamentGame(game) });
  return {
    ...ceeTournamentScoreOf(game),
    ranks: game.scores.map(({ entrantId }) => places.get(entrantId)!),
    question: question?.game === number ? question.number : null,
    wins: [...wins],
    game: number,
    betweenGames: isCEETournamentBetweenGames(play),
  };
}

export function ceeTournamentMatchStatus(
  match: CEETournamentMatchRecord,
  play: CEETournamentPlay | null,
  now: number
): CEETournamentMatchEntry["status"] {
  if (match.result) return "done";
  if (ceeTournamentWindowOf(match, play, now) === "closed") return "expired";
  return match.frozen ? "live" : "waiting";
}

function matchEntry(
  { record, matches }: CEETournamentRuntime,
  match: CEETournamentMatchRecord,
  manage: boolean,
  now: number
): CEETournamentMatchEntry {
  const { draft, entrantIds, frozen, result, crew } = match;
  const { contest } = draft;
  const play = matches.get(match.id)?.play ?? null;
  const status = ceeTournamentMatchStatus(match, play, now);
  return {
    id: match.id,
    ...(match.substitutions?.length && {
      substitutions: ceeTournamentSubstitutionsOf(record, match),
    }),
    title: draft.title,
    nodeId: contest.mode === "node" ? contest.nodeId : null,
    exhibition:
      contest.mode === "exhibition"
        ? {
            stageId: contest.stageId,
            sides: contest.sides.map((side, index) => ({ ...side, id: entrantIds[index]! })),
          }
        : null,
    entrantIds,
    bestOf: ceeTournamentFormatOf(record, match).bestOf,
    startAt: draft.startAt,
    endAt: draft.endAt,
    status,
    begun: frozen !== null,
    // 相同规则无需逐场重复下发。原始覆盖留给编辑器，详情和复制优先用开赛时规则。
    ...(frozen &&
      !isDeepStrictEqual(frozen.rules, ceeTournamentRulesOf(record, { draft, frozen: null })) && {
        frozenRules: frozen.rules,
      }),
    live: status === "live" && play ? ceeTournamentLiveScore(play) : null,
    result,
    overrides: { ...draft.rules, ...(draft.bestOf === null ? {} : { bestOf: draft.bestOf }) },
    draft: manage ? draft : null,
    crew: manage ? crew : null,
  };
}

// ---------- 赛程 ----------

/** 签池按种子次序排，看不出谁会抽到哪；没揭晓的签位一律为 null，主办方也一样。 */
function drawView(
  draw: CEETournamentDrawRecord,
  { stage, seats, run }: CEETournamentStageState,
  now: number
): CEETournamentDrawView {
  const { round, reveal, at, groups } = draw;
  const revealed = ceeTournamentDrawRevealed(draw, now);
  const drawn = groups?.flat();
  const waiting = run.drawings.find((drawing) => drawing.round === round);
  const pool = new Set(drawn ?? waiting?.pools.flatMap((entry) => entry.members));
  // 每人占一个签位，还没开始抽时就知道总共几签。
  const total = pool.size;
  const order = ceeTournamentDrawOrder(stage.format.kind, groups ?? []);
  const shown = new Set(order.slice(0, revealed).map(([group, slot]) => `${group} ${slot}`));
  return {
    round,
    reveal,
    at,
    status: groups === null ? "scheduled" : revealed >= total ? "done" : "drawing",
    pool: seats.flatMap(({ entrantId }) =>
      entrantId !== null && pool.has(entrantId) ? [entrantId] : []
    ),
    groups: (groups ?? []).map((group, index) =>
      group.map((entrantId, slot) => (shown.has(`${index} ${slot}`) ? entrantId : null))
    ),
    revealed,
    total,
    nextAt: ceeTournamentDrawNextAt(draw, now),
  };
}

/** 分组阶段的名次按组依次排，照各组人数切开就是各组。 */
function groupsOf({ stage: { format }, run: { order } }: CEETournamentStageState): string[][] {
  const members = order.filter((entrantId) => entrantId !== undefined);
  if (format.kind !== "split" || members.length < order.length) return [];
  let from = 0;
  return shareCEETournament(order.length, format.groups).map((size) =>
    members.slice(from, (from += size))
  );
}

/** 主办方亲手排的各轮。还没排的给一份按种子排出来的草案，照着改就行。 */
const manualRounds = ({ run }: CEETournamentStageState): CEETournamentManualRound[] =>
  run.drawings.map(({ round, pools, groups, clash }) => ({
    round,
    groups: (
      groups ?? pools.flatMap(({ members, heats }) => dealCEETournamentHeats(members, heats, clash))
    ).map((group) => [...group]),
    pools: pools.map(({ heats }) => heats.length),
    placed: groups !== null,
  }));

function stageViews(
  record: CEETournamentRecord,
  now: number,
  manage: boolean
): CEETournamentStageView[] {
  const plans = new Map(
    record.plans?.map(
      ({ id, draft, crew }) =>
        [
          draft.contest.nodeId,
          {
            id,
            title: draft.title,
            startAt: draft.startAt,
            endAt: draft.endAt,
            draft: manage ? draft : null,
            crew: manage ? crew : null,
          },
        ] as const
    )
  );
  const locked = ceeTournamentLockedStages(record);
  return ceeTournamentScheduleOf(record).stages.map((state) => {
    const { stage, layer, status, seats, buckets, run } = state;
    const byDraw = stage.pairing === "draw";
    const draws = byDraw ? record.draws.filter((draw) => draw.stageId === stage.id) : [];
    const drawn = new Set(draws.filter((draw) => draw.groups).map((draw) => draw.round));
    return {
      ...stage,
      status,
      locked: locked.has(stage.id),
      layer,
      seats: [...seats],
      nodes: plans.size
        ? run.nodes.map((node) => {
            const plan = plans.get(node.id);
            return plan ? { ...node, plan } : node;
          })
        : run.nodes,
      table: run.table,
      buckets,
      // 约好之后才发现不用打的轮次，阶段打完就不再列出来。
      draws: draws
        .filter((draw) => draw.groups || status !== "finished")
        .map((draw) => drawView(draw, state, now)),
      drawable: byDraw
        ? run.drawings.map(({ round }) => round).filter((round) => !drawn.has(round))
        : [],
      manual: stage.pairing === "manual" ? manualRounds(state) : [],
      groups: groupsOf(state),
    };
  });
}

// ---------- 名单 ----------

/** 只留头两位与末两位，够主办方认出是谁，又不把别人的号码摊开。 */
const maskQqNumber = (qqNumber: string): string =>
  `${qqNumber.slice(0, 2)}${"*".repeat(qqNumber.length - 4)}${qqNumber.slice(-2)}`;

const memberView = (
  record: CEETournamentRecord,
  { id, accountId, label, staff, player, teamId, teamWish, qqNumber }: CEETournamentMemberRecord
): CEETournamentMemberView => ({
  id,
  label,
  creator: accountId === record.ownerAccountId,
  staff,
  player,
  teamId,
  teamWish,
  awaiting: qqNumber === null ? null : maskQqNumber(qqNumber),
  seated: isCEETournamentMemberSeated(record, id),
});

// ---------- 整页 ----------

export interface CEETournamentViewContext {
  readonly now: number;
  readonly online: number;
  readonly unsaved: boolean;
}
export function ceeTournamentView(
  runtime: CEETournamentRuntime,
  { open, manage }: Pick<CEETournamentAccess, "open" | "manage">,
  { now, online, unsaved }: CEETournamentViewContext
): CEETournamentView {
  const { record } = runtime;
  const { members } = record;
  const substitutions = open ? ceeTournamentSubstitutionStandings(record, now) : [];
  const successors = ceeTournamentSuccessorsOf(substitutions);
  return {
    id: record.id,
    revision: record.revision,
    official: record.official,
    open,
    phase: ceeTournamentPhaseOf(record, now),
    info: record.info,
    // 创建者移不出名单，一定找得到。
    owner: ceeTournamentMemberOf(record, { accountId: record.ownerAccountId })!.label,
    rules: record.rules,
    locked: isCEETournamentLocked(record),
    online,
    unsaved: manage && unsaved,
    applying: isCEETournamentApplying(record, now),
    teams: open ? record.teams : [],
    players: open
      ? members.filter(isCEETournamentPlayer).map(({ id, label, teamId }) => {
          const successor = successors.get(id);
          return { id, label, teamId, ...(successor && { successor }) };
        })
      : [],
    ...(substitutions.length && { substitutions }),
    staff: open ? ceeTournamentStaffOf(record) : [],
    members: manage ? members.map((member) => memberView(record, member)) : [],
    invites: manage ? record.invites : [],
    matches: open ? record.matches.map((match) => matchEntry(runtime, match, manage, now)) : [],
    stages: open ? stageViews(record, now, manage) : [],
    boards: open ? ceeTournamentScheduleOf(record).boards : [],
    stars: open
      ? settleCEETournamentStars(
          record,
          countedCEETournamentStats(runtime, awardStatsOf(runtime)),
          now
        )
      : [],
    starRules: manage ? ceeTournamentStarRulesOf(record) : null,
    chronicle: open ? record.chronicle : null,
    predictions: open ? countOpenCEETournamentPredictions(record, now) : 0,
    unanswered: manage ? countUnansweredCEETournamentPredictions(record, now) : 0,
  };
}

export function ceeTournamentSelfView(
  record: CEETournamentRecord,
  visitor: CEETournamentVisitor,
  access: CEETournamentAccess,
  practices: CEETournamentPracticeEntry[] = []
): CEETournamentSelfView {
  const { duties, manage, own } = access;
  const member = ceeTournamentMemberOf(record, visitor);
  return {
    tournamentId: record.id,
    duties,
    manage,
    admin: visitor.admin,
    own,
    canCreatePractice: canCreateCEETournamentPractice(record, access),
    practices: duties.some((duty) => duty !== "applicant") ? practices : [],
    member: member ? memberView(record, member) : null,
    enter: manage
      ? record.matches.map(({ id }) => id)
      : ((member && ceeTournamentEntrancesOf(record).get(member.id)) ?? []),
  };
}
