import type { AppEnv } from "../../config/Env";
import { CEETournamentRepository } from "../../infrastructure/db/CEETournamentRepository";
import type { Database } from "../../infrastructure/db/Database";
import type { CEETournamentAccounts } from "./CEETournamentAccess";
import type { CEETournamentWiring } from "./CEETournamentService";

/** 账号系统里锦标赛用得到的部分。 */
export interface CEETournamentAccountSource {
  identityOf: CEETournamentAccounts["identify"];
  idsOfQqNumbers: CEETournamentAccounts["findByQqNumbers"];
}

/**
 * 锦标赛随数据库启用：赛事、账号都在库里，缺了就整体不可用。
 * 多进程分片时只由承载 CEE 的那一片装配，每场赛事只有一个写入者。
 */
export function createCEETournament({
  env,
  database,
  environment,
  account,
  franchiseOf,
}: {
  env: Pick<AppEnv, "shardGames" | "tournamentRating11">;
  database: Database | undefined;
  /** 部署环境：开发与生产共用一个库，各读写各的赛事。 */
  environment: string;
  /** 账号装配在 CEE 之后，用到时才去取。 */
  account: () => CEETournamentAccountSource | undefined;
  franchiseOf: CEETournamentWiring["franchiseOf"];
}): CEETournamentWiring | undefined {
  if (!database || (env.shardGames && !env.shardGames.includes("cee"))) return undefined;
  return {
    store: new CEETournamentRepository(database, environment),
    rating11: env.tournamentRating11,
    accounts: {
      identify: async (accountId) => (await account()?.identityOf(accountId)) ?? null,
      findByQqNumbers: async (qqNumbers) =>
        (await account()?.idsOfQqNumbers(qqNumbers)) ?? new Map<string, string>(),
    },
    franchiseOf,
  };
}
