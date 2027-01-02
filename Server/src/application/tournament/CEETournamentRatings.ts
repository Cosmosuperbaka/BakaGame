// ==================== 赛事：按届重算评分 ====================
// 原始账与新评分分开。重算只在内存里替换 Rating，不改事件、存盘统计、名单、裁定或钱包。
import type { CEETournamentRatingWindow } from "../../config/env/Tournament";
import type { CEETournamentPlay } from "../../domain/tournament/CEETournamentPlay";
import type { CEETournamentStatsByMatch } from "../../domain/tournament/CEETournamentPredictions";
import { readCEETournamentRating11Match } from "../../domain/tournament/CEETournamentRating11";
import type {
  CEETournamentTalliedStats,
  CEETournamentTally,
} from "../../domain/tournament/CEETournamentTally";
import { rateCEETournament, type CEETournamentStatLine } from "../../shared/CEETournamentStats";
import type { CEETournamentRuntime } from "./CEETournamentRuntime";
import { CEETournamentUnreadable } from "./CEETournamentStore";

export interface CEETournamentRatings {
  readonly window: CEETournamentRatingWindow;
  readonly matches: Map<string, CEETournamentTalliedStats>;
}

type Calculated = ReturnType<typeof readCEETournamentRating11Match>;
type Match = Pick<Calculated, "lines" | "games">;
// 在播时每个观众都读相同的一份账，只有结算下一题才需要重新计算。
const cached = new WeakMap<CEETournamentTally, Match>();
function calculate({ frozen, tally, room }: CEETournamentPlay): Match {
  const known = cached.get(tally);
  if (known) return known;
  const { lines, games } = readCEETournamentRating11Match({
    id: room.id,
    maxAttempts: tally[0]!.maxAttempts,
    players: frozen.seats.map(({ memberId, entrantId, label }) => ({
      memberId,
      entrantId,
      name: label,
    })),
    questions: tally.map((sheet) => {
      if (!sheet.rating11) throw new CEETournamentUnreadable("缺少当时的作答反馈");
      return sheet.rating11;
    }),
  });
  const match = { lines, games };
  cached.set(tally, match);
  return match;
}

function applyLines(lines: CEETournamentStatLine[], rated: Calculated["lines"]) {
  const byMember = new Map(rated.map((line) => [line.memberId, line]));
  if (byMember.size !== lines.length)
    throw new CEETournamentUnreadable("评分重放与统计的出场人数不符");
  return lines.map((line) => {
    const next = byMember.get(line.memberId);
    if (
      !next ||
      next.entrantId !== line.entrantId ||
      next.questions !== line.questions ||
      next.guesses !== line.guesses ||
      next.hits !== line.hits
    )
      throw new CEETournamentUnreadable("评分重放与统计的出场或命中不符");
    const {
      resultUnits,
      progressUnits,
      speedUnits,
      setupUnits,
      opportunities,
      disciplineQuestions,
      conflicts,
    } = next;
    const rating11 = {
      resultUnits,
      progressUnits,
      speedUnits,
      setupUnits,
      opportunities,
      disciplineQuestions,
      conflicts,
    };
    const rating = rateCEETournament({ questions: line.questions, parts: line.parts, rating11 });
    return { ...line, rating11, rating };
  });
}

/** 以存盘统计核对参赛人、题数和命中，避免在不完整的重放上发布新评分。 */
export function withCEETournamentRating11(
  stats: CEETournamentTalliedStats,
  play: CEETournamentPlay
): CEETournamentTalliedStats {
  if (play.room.id !== stats.matchId || play.tally.length !== stats.questions)
    throw new CEETournamentUnreadable("评分重放与统计的对局或题数不符");
  const rated = calculate(play);
  if (stats.games.length !== rated.games.length)
    throw new CEETournamentUnreadable("评分重放与统计的局数不符");
  return {
    ...stats,
    lines: applyLines(stats.lines, rated.lines),
    games: stats.games.map((game) => {
      const section = rated.games.find((row) => row.game === game.game);
      if (!section) throw new CEETournamentUnreadable("评分重放缺少分局");
      return { ...game, lines: applyLines(game.lines, section.lines) };
    }),
  };
}

export const publishedStatsOf = ({ stats, rating11 }: CEETournamentRuntime) =>
  rating11 && rating11.window.until === undefined ? rating11.matches : stats;

function ratedAt({ from, until }: CEETournamentRatingWindow, at: number) {
  return at >= from && (until === undefined || at < until);
}

/** 整届数据预测、自动奖项在赛程完成时定版。主办方改判不重置原完赛时刻。 */
export function awardStatsOf({ record, rating11, stats }: CEETournamentRuntime) {
  if (!rating11) return stats;
  const endedAt = record.matches.reduce(
    (at, match) =>
      match.draft.contest.mode === "node" ? Math.max(at, match.result?.endedAt ?? 0) : at,
    0
  );
  return ratedAt(rating11.window, endedAt) ? rating11.matches : stats;
}

/** 整届预测统一按整届结算版本汇总；单场预测各自取原完赛时刻生效的版本。 */
export function predictionStatsOf(runtime: CEETournamentRuntime): CEETournamentStatsByMatch {
  const { record, stats, rating11 } = runtime;
  if (!rating11) return stats;
  const totals = awardStatsOf(runtime);
  const output = new Map<
    string,
    CEETournamentTalliedStats & { settledMatch?: CEETournamentTalliedStats }
  >();
  for (const { id, result } of record.matches) {
    const total = totals.get(id);
    if (!result || !total) continue;
    const settledMatch = (ratedAt(rating11.window, result.endedAt) ? rating11.matches : stats).get(
      id
    );
    if (!settledMatch) throw new CEETournamentUnreadable("预测结算缺少原始单场评分");
    output.set(id, total === settledMatch ? total : { ...total, settledMatch });
  }
  return output;
}
