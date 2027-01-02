import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AppError } from "../../domain/Errors";
import { CEE_TOURNAMENT_ID } from "../../shared/CEETournamentValues";

/** 单届启用。切换与回滚时刻均为固定的 Unix 毫秒，进程重启不能重置这两条界线。 */
export interface CEETournamentRatingWindow {
  tournamentId: string;
  from: number;
  until?: number;
}

/** 格式为赛事编号@启用时刻，回滚时追加 -回滚时刻，以便仍可还原期间的已决预测。 */
export function readCEETournamentRatingWindow(
  raw: string | undefined,
  now = Date.now()
): CEETournamentRatingWindow | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const found = /^([A-Z0-9]+)@([1-9]\d{12})(?:-([1-9]\d{12}))?$/.exec(value);
  const fail = () =>
    new AppError(
      "CONFIG_ERROR",
      "赛事 Rating 配置需要有效的赛事编号、已生效的启用时刻和可选的回滚时刻"
    );
  if (!found) throw fail();
  const [, tournamentId, start, end] = found;
  const from = Number(start);
  const until = end ? Number(end) : undefined;
  if (
    tournamentId.length !== CEE_TOURNAMENT_ID.length ||
    [...tournamentId].some((char) => !CEE_TOURNAMENT_ID.alphabet.includes(char)) ||
    from <= 0 ||
    from > now ||
    (until !== undefined && (until <= from || until > now))
  )
    throw fail();
  return { tournamentId, from, until };
}

/** 重启不会更新容器创建时的环境。两处都有设置时必须一致，不能悄悄覆盖已决预测的界线。 */
export function loadCEETournamentRatingWindow(raw: string | undefined, file: string) {
  let stored: string;
  try {
    stored = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return readCEETournamentRatingWindow(raw);
    throw new AppError("CONFIG_ERROR", "赛事 Rating 发布配置读取失败");
  }
  if (!stored || stored !== stored.trim() || (raw?.trim() && raw.trim() !== stored))
    throw new AppError("CONFIG_ERROR", "赛事 Rating 发布配置损坏或与环境不一致");
  return readCEETournamentRatingWindow(stored);
}

export const readTournamentEnv = () => ({
  tournamentRating11: loadCEETournamentRatingWindow(
    Bun.env.CEE_TOURNAMENT_RATING_11,
    resolve(import.meta.dir, "../../../build/cee-tournament-rating-11")
  ),
});
