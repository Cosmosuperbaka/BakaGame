// ==================== 赛事：改动与已经定下的赛程对不上 ====================
// 后面按原来的赛果、种子或赛制抽过签、排好了对局时：赛事管理员要先一处处收回，抽过的签与开打过的
// 对局动不了；站点管理员可以强行改，先看清会作废哪些、再确认一次。
import { ceeTournamentDrawRounds, type CEETournamentLoss } from "../../shared/CEETournament";
import { CEETournamentScheduleConflict } from "./CEETournamentFixtures";
import {
  ceeTournamentDrawKey,
  checkCEETournamentSchedule,
  isCEETournamentDrawDone,
  type CEETournamentDrawRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import { AppError } from "../Errors";

/** 以什么身份改。manager：赛事管理员；admin：站点管理员，还没看过会作废什么；forced：站点管理员已经确认。 */
export type CEETournamentAuthority = "manager" | "admin" | "forced";

/** 赛程头一处对不上的地方；都对得上为 null。 */
function conflictOf(record: CEETournamentRecord): CEETournamentScheduleConflict["at"] | null {
  try {
    checkCEETournamentSchedule(record);
    return null;
  } catch (error) {
    if (error instanceof CEETournamentScheduleConflict) return error.at;
    throw error;
  }
}
const stageOf = (record: CEETournamentRecord, stageId: string) =>
  record.stages.find((stage) => stage.id === stageId);
const without = (
  record: CEETournamentRecord,
  at: CEETournamentScheduleConflict["at"]
): CEETournamentRecord =>
  "draw" in at
    ? { ...record, draws: record.draws.filter((draw) => ceeTournamentDrawKey(draw) !== at.draw) }
    : { ...record, matches: record.matches.filter((match) => match.id !== at.matchId) };

/**
 * 赛事管理员的改动：之后赛程仍要对得上。没开打的对局与亲手排的对阵都收得回，开打过的与抽过的签动不了：
 * 假设能收的都收了再核对一遍，免得让人收回一处才发现后面还有一处收不回。
 */
export function keepCEETournamentSchedule(
  record: CEETournamentRecord,
  action: string
): CEETournamentRecord {
  const locked = (message: string, matchId?: string) =>
    new AppError("TOURNAMENT_SCHEDULE_LOCKED", message, matchId && { matchId });
  let first: AppError | undefined;
  let rest = record;
  for (let at = conflictOf(rest); at; at = conflictOf(rest)) {
    if ("draw" in at) {
      const { name, pairing } = stageOf(record, at.draw.split("-")[0]!)!;
      if (pairing !== "manual")
        throw locked(`「${name}」后面的签已经按现在的赛程抽好，不能重抽，所以不能再${action}`);
      first ??= locked(`「${name}」后面的对阵已经按现在的赛程排好了，先收回再${action}`);
    } else {
      const { matchId } = at;
      const { draft, frozen } = rest.matches.find((match) => match.id === matchId)!;
      if (frozen)
        throw locked(`「${draft.title}」已经按现在的赛程开打，这一场不能再${action}`, matchId);
      first ??= locked(`「${draft.title}」已经按现在的赛程排好了，先把它删掉再${action}`, matchId);
    }
    rest = without(rest, at);
  }
  if (first) throw first;
  return record;
}

/** 改过赛制之后，这一轮的记录还能不能留：约好的要还有这一轮可抽，抽到一半的要还是抽签。 */
function stands(record: CEETournamentRecord, draw: CEETournamentDrawRecord): boolean {
  const stage = stageOf(record, draw.stageId);
  if (!stage) return false;
  if (stage.pairing !== "draw") return isCEETournamentDrawDone(draw);
  const entrants = stage.entries.reduce(
    (sum, entry) => sum + (entry.kind === "seeds" ? entry.count : entry.ranks.length),
    0
  );
  return draw.groups !== null || ceeTournamentDrawRounds(stage, entrants).includes(draw.round);
}

/**
 * 站点管理员的强行改动：对不上的抽签与对局一处处作废到对得上为止，打过的也不留。
 * `ask` 为真时哪怕什么都不用作废也要确认一次。
 */
export function overrideCEETournament(
  record: CEETournamentRecord,
  authority: "admin" | "forced",
  ask: boolean
): CEETournamentRecord {
  const loss: CEETournamentLoss = { draws: [], matchIds: [] };
  let rest: CEETournamentRecord = {
    ...record,
    draws: record.draws.filter((draw) => stands(record, draw)),
  };
  for (let at = conflictOf(rest); at; at = conflictOf(rest)) {
    if ("matchId" in at) loss.matchIds.push(at.matchId);
    rest = without(rest, at);
  }
  const kept = new Set(rest.draws);
  for (const draw of record.draws)
    if (!kept.has(draw)) loss.draws.push({ stageId: draw.stageId, round: draw.round });
  if (authority === "admin" && (ask || loss.draws.length + loss.matchIds.length > 0))
    throw new AppError("FORCE_REQUIRED", "这会强行改动已经定下的赛程，请核对后再确认", loss);
  return rest;
}
