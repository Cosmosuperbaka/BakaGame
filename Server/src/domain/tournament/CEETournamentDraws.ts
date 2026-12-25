// ==================== 赛事：抽签与手动排对阵 ====================
// 一轮签在开始抽的那一刻由服务端一次抽定并落库，主办方不能重抽；之后只是一签一签揭晓，
// 全部揭晓才进赛程。没揭晓的部分对谁都不给，包括主办方。手动排的一轮记在同一处，排好就算揭晓。
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  ceeTournamentDrawRounds,
  type CEETournamentLiveDraw,
} from "../../shared/CEETournament";
import type { CEETournamentDrawing } from "./CEETournamentFixtures";
import { drawCEETournamentRound, isCEETournamentSeating } from "./CEETournamentHeats";
import {
  ceeTournamentDrawKey,
  ceeTournamentDrawTotal,
  ceeTournamentScheduleOf,
  isCEETournamentDrawDone,
  requireCEETournamentLocked,
  type CEETournamentDrawRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import { keepCEETournamentSchedule, overrideCEETournament } from "./CEETournamentReschedule";
import { AppError } from "../Errors";

/** 哪个阶段的哪一轮。 */
export type CEETournamentDrawSpot = Pick<CEETournamentDrawRecord, "stageId" | "round">;
/** `random(n)` 取 0 到 n-1 的均匀随机数，线上用加密随机源。 */
export type CEETournamentRandom = (exclusiveMax: number) => number;

const findDraw = (record: CEETournamentRecord, spot: CEETournamentDrawSpot) =>
  record.draws.find((draw) => ceeTournamentDrawKey(draw) === ceeTournamentDrawKey(spot));
/** 换上这一轮的记录；null 为去掉。 */
const putDraw = (
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  next: CEETournamentDrawRecord | null
): CEETournamentRecord => {
  const known = findDraw(record, spot);
  return {
    ...record,
    draws: [...record.draws.filter((draw) => draw !== known), ...(next ? [next] : [])],
  };
};

const stageStateOf = (record: CEETournamentRecord, stageId: string) =>
  ceeTournamentScheduleOf(record).stages.find(({ stage }) => stage.id === stageId);
/** 人已经齐了的那一轮；还没齐为 null。 */
const drawingOf = (
  record: CEETournamentRecord,
  { stageId, round }: CEETournamentDrawSpot
): CEETournamentDrawing | null =>
  stageStateOf(record, stageId)?.run.drawings.find((drawing) => drawing.round === round) ?? null;
/** 这一轮确实是要抽签（或要手动排）的，而且赛制已经整体锁定。 */
function requireSpot(
  record: CEETournamentRecord,
  { stageId, round }: CEETournamentDrawSpot,
  pairing: "draw" | "manual"
): void {
  const what = pairing === "draw" ? "抽签" : "排对阵";
  const state = stageStateOf(record, stageId);
  if (
    state?.stage.pairing !== pairing ||
    !ceeTournamentDrawRounds(state.stage, state.seats.length).includes(round)
  )
    throw new AppError("DRAW_NOT_FOUND", `这一轮不用${what}，请刷新后再看`);
  requireCEETournamentLocked(record, what);
}

function drawGroups(
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  random: CEETournamentRandom
): string[][] {
  const drawing = drawingOf(record, spot);
  if (!drawing) throw new AppError("DRAW_NOT_READY", "这一轮的参赛方还没到齐，暂时不能抽签");
  return drawCEETournamentRound(drawing, random);
}
/** 当场定下、不用揭晓的一轮。 */
const settled = (
  { stageId, round }: CEETournamentDrawSpot,
  groups: string[][],
  now: number
): CEETournamentDrawRecord => ({
  stageId,
  round,
  reveal: "instant",
  at: null,
  groups,
  drawnAt: now,
  revealed: groups.flat().length,
});
function requireUndrawn(record: CEETournamentRecord, spot: CEETournamentDrawSpot): void {
  if (findDraw(record, spot)?.groups)
    throw new AppError("DRAW_LOCKED", "这一轮已经抽过签，不能重抽");
}

// ---------- 主办方的操作 ----------

/** 约定、改约或取消（null）一轮直播抽签；人还没到齐的轮次也可以先约好。 */
export function planCEETournamentDraw(
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  live: CEETournamentLiveDraw | null,
  now: number
): CEETournamentRecord {
  requireUndrawn(record, spot);
  if (!live) return putDraw(record, spot, null);
  requireSpot(record, spot, "draw");
  if (live.at <= now) throw new AppError("INVALID_TIME", "直播抽签的时间要晚于现在");
  return putDraw(record, spot, { ...spot, ...live, groups: null, drawnAt: null, revealed: 0 });
}

/** 不直播，抽好直接公布。 */
export function drawCEETournamentNow(
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  now: number,
  random: CEETournamentRandom
): CEETournamentRecord {
  requireSpot(record, spot, "draw");
  requireUndrawn(record, spot);
  return putDraw(record, spot, settled(spot, drawGroups(record, spot, random), now));
}

/**
 * 主办方亲手排好一轮；null 为收回。没有对局按它安排之前可以反复改，
 * 后面已经按原来的排好时，要先把那些收回。
 */
export function placeCEETournamentRound(
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  groups: string[][] | null,
  now: number
): CEETournamentRecord {
  requireSpot(record, spot, "manual");
  if (groups) {
    const drawing = drawingOf(record, spot);
    if (!drawing) throw new AppError("DRAW_NOT_READY", "这一轮的参赛方还没到齐，暂时不能排对阵");
    if (!isCEETournamentSeating(groups, drawing.pools))
      throw new AppError("DRAW_MISMATCH", "排的人和这一轮对不上，请刷新后重新排");
  }
  return keepCEETournamentSchedule(
    putDraw(record, spot, groups && settled(spot, groups, now)),
    "重排"
  );
}

/** 站点管理员作废一轮：约好的、抽过的与手动排好的都可以，后面按它排的随之作废。 */
export function voidCEETournamentRound(
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  authority: "admin" | "forced"
): CEETournamentRecord {
  if (!findDraw(record, spot)) throw new AppError("DRAW_NOT_FOUND", "这一轮还没有抽签，也没有排过");
  return overrideCEETournament(putDraw(record, spot, null), authority, true);
}

/** 在场的管理员揭晓下一签，第一次揭晓时开始抽。`revealed` 对不上说明是连点或别人先点了，不再多揭。 */
export function revealCEETournamentDraw(
  record: CEETournamentRecord,
  spot: CEETournamentDrawSpot,
  revealed: number,
  now: number,
  random: CEETournamentRandom
): CEETournamentRecord {
  const draw = findDraw(record, spot);
  if (draw?.reveal !== "manual") throw new AppError("DRAW_NOT_FOUND", "这一轮没有约手动揭晓的抽签");
  if (now < draw.at!) throw new AppError("DRAW_NOT_READY", "还没到约好的抽签时间");
  if (revealed !== draw.revealed || isCEETournamentDrawDone(draw)) return record;
  return putDraw(record, spot, {
    ...draw,
    groups: draw.groups ?? drawGroups(record, spot, random),
    drawnAt: draw.drawnAt ?? now,
    revealed: revealed + 1,
  });
}

// ---------- 无人值守 ----------

/** 此刻已经揭晓几签：自动抽签按开始抽的时刻推，不必每揭一签落一次盘。 */
export const ceeTournamentDrawRevealed = (draw: CEETournamentDrawRecord, now: number): number =>
  draw.reveal === "auto" && draw.drawnAt !== null
    ? Math.min(
        ceeTournamentDrawTotal(draw),
        Math.max(draw.revealed, Math.floor((now - draw.drawnAt) / LIMITS.drawStepMs))
      )
    : draw.revealed;

/** 自动揭晓时下一签翻开的时刻；手动的、还没开始抽的、已经揭完的为 null。 */
export const ceeTournamentDrawNextAt = (
  draw: CEETournamentDrawRecord,
  now: number
): number | null =>
  draw.reveal === "auto" &&
  draw.drawnAt !== null &&
  ceeTournamentDrawRevealed(draw, now) < ceeTournamentDrawTotal(draw)
    ? draw.drawnAt + (ceeTournamentDrawRevealed(draw, now) + 1) * LIMITS.drawStepMs
    : null;

/** 自动抽签下一次有动静的时刻：到点开始，之后每揭一签一次；都没有为 null。 */
export function nextCEETournamentDrawAt(record: CEETournamentRecord, now: number): number | null {
  const times = record.draws.flatMap((draw) => {
    if (draw.reveal !== "auto" || isCEETournamentDrawDone(draw)) return [];
    // 揭到最后一签、还没记成揭完的，马上再看一次。
    if (draw.drawnAt !== null) return [ceeTournamentDrawNextAt(draw, now) ?? now];
    // 到点了人还没齐的，等赛果来了自然会再看一次，不用定时去问。
    return draw.at! > now || drawingOf(record, draw) ? [draw.at!] : [];
  });
  return times.length > 0 ? Math.min(...times) : null;
}

/** 把到点的自动抽签抽出来，把揭晓完的记成揭完；没有变化就原样返回。 */
export function advanceCEETournamentDraws(
  record: CEETournamentRecord,
  now: number,
  random: CEETournamentRandom
): CEETournamentRecord {
  return record.draws.reduce((current, draw) => {
    if (draw.reveal !== "auto" || isCEETournamentDrawDone(draw)) return current;
    if (draw.groups) {
      const revealed = ceeTournamentDrawTotal(draw);
      return ceeTournamentDrawRevealed(draw, now) === revealed
        ? putDraw(current, draw, { ...draw, revealed })
        : current;
    }
    return draw.at! <= now && drawingOf(current, draw)
      ? putDraw(current, draw, { ...draw, groups: drawGroups(current, draw, random), drawnAt: now })
      : current;
  }, record);
}
