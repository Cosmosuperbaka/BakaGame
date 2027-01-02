/**
 * 只读离线复算。输入为同一届赛事的已结算回放，省略第二个文件时采用正式冻结分布。
 * 传入自选参考样本时只作对照，不为试算输出标注正式版本。
 */
import { calculateCEETournamentRating11 } from "../src/domain/tournament/CEETournamentRating11";
import { CEE_TOURNAMENT_RATING_11_VERSION } from "../src/shared/CEETournamentStats";

if (import.meta.main) {
  const [replays, reference] = Bun.argv.slice(2);
  if (!replays) throw new Error("需要赛后回放 JSON 文件");
  const result = calculateCEETournamentRating11(
    await Bun.file(replays).json(),
    reference ? await Bun.file(reference).json() : undefined
  );
  console.log(
    JSON.stringify(reference ? result : { version: CEE_TOURNAMENT_RATING_11_VERSION, ...result })
  );
}
