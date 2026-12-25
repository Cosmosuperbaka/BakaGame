// ==================== 赛事存盘格式 ====================
// 写进库之前与读出来之后照同一份格式核对：写错的当场报错，不等重启时才发现读不出来。
import type { Static, TSchema } from "@sinclair/typebox";
import { TypeCompiler, type TypeCheck } from "@sinclair/typebox/compiler";
import {
  CEETournamentUnreadable,
  type BrokenCEETournament,
  type CEETournamentSaved,
} from "../../application/tournament/CEETournamentStore";
import {
  CEETournamentEventSchema,
  type CEETournamentEvent,
} from "../../domain/tournament/CEETournamentEvents";
import {
  CEETournamentRecordSchema,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import { CEETournamentMatchStatsSchema } from "../../domain/tournament/CEETournamentTally";
import {
  CEETournamentWalletSchema,
  type CEETournamentWallet,
} from "../../domain/tournament/CEETournamentWallets";
import type { CEETournamentMatchStats } from "../../shared/CEETournament";

/** 第一次用到时再编译：没开锦标赛的进程不为它花启动时间。 */
const compiled = <T extends TSchema>(schema: T): (() => TypeCheck<T>) => {
  let check: TypeCheck<T> | null = null;
  return () => (check ??= TypeCompiler.Compile(schema));
};
const recordShape = compiled(CEETournamentRecordSchema);
const eventShape = compiled(CEETournamentEventSchema);
const statsShape = compiled(CEETournamentMatchStatsSchema);
const walletShape = compiled(CEETournamentWalletSchema);

/** 原因只说哪一处不对，不带内容：里面有账号编号和还没公布的答案。 */
function requireShape<T extends TSchema>(
  schema: TypeCheck<T>,
  value: unknown,
  what: string
): Static<T> {
  if (schema.Check(value)) return value;
  const { path } = schema.Errors(value).First()!;
  throw new CEETournamentUnreadable(`${what}格式不正确：${path || "/"}`);
}

export const checkCEETournamentRecord = (record: CEETournamentRecord): CEETournamentRecord =>
  requireShape(recordShape(), record, "赛事记录");
/** 图片地址看的时候按角色编号现取：图床会换，存进日志的旧地址到时就是一张破图。 */
const withoutImages = (event: CEETournamentEvent): CEETournamentEvent => {
  if (event.type === "started")
    return { ...event, answer: { ...event.answer, imageUrl: undefined } };
  if (event.type === "guessed")
    return { ...event, character: { ...event.character, imageUrl: undefined } };
  return event;
};
export const checkCEETournamentEvent = (event: CEETournamentEvent): CEETournamentEvent =>
  withoutImages(requireShape(eventShape(), event, "对局事件"));
export const checkCEETournamentStats = (stats: CEETournamentMatchStats): CEETournamentMatchStats =>
  requireShape(statsShape(), stats, "选手数据");
export const checkCEETournamentWallet = (wallet: CEETournamentWallet): CEETournamentWallet =>
  requireShape(walletShape(), wallet, "钱包");

/** 库里读出来的一个赛事，内容还没核对。 */
export interface CEETournamentRawRow {
  readonly id: string;
  readonly record: unknown;
  readonly stats: readonly unknown[];
  readonly wallets: ReadonlyArray<{ readonly userId: string; readonly wallet: unknown }>;
}
export function readCEETournament(row: CEETournamentRawRow): CEETournamentSaved {
  const record = requireShape(recordShape(), row.record, "赛事记录");
  if (record.id !== row.id) throw new CEETournamentUnreadable("赛事记录与编号不符");
  return {
    record,
    stats: row.stats.map((stats) => requireShape(statsShape(), stats, "选手数据")),
    wallets: new Map(
      row.wallets.map(({ userId, wallet }) => [userId, requireShape(walletShape(), wallet, "钱包")])
    ),
  };
}
/** 一批赛事：读不出来的只跳过它自己，编号与原因另列。 */
export function readCEETournaments(rows: readonly CEETournamentRawRow[]): {
  saved: CEETournamentSaved[];
  broken: BrokenCEETournament[];
} {
  const saved: CEETournamentSaved[] = [];
  const broken: BrokenCEETournament[] = [];
  for (const row of rows) {
    try {
      saved.push(readCEETournament(row));
    } catch (error) {
      if (!(error instanceof CEETournamentUnreadable)) throw error;
      broken.push({ id: row.id, reason: error.message });
    }
  }
  return { saved, broken };
}
/** 一场对局的全部事件，已按序号排好；缺了一条就不能重放。 */
export const readCEETournamentEvents = (
  rows: readonly { readonly seq: number; readonly event: unknown }[]
): CEETournamentEvent[] =>
  rows.map(({ seq, event }, index) => {
    if (seq !== index) throw new CEETournamentUnreadable(`对局日志缺少第 ${index} 条`);
    return withoutImages(requireShape(eventShape(), event, "对局事件"));
  });
