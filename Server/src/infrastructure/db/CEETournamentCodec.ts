// ==================== 赛事存盘格式 ====================
// 写进库之前与读出来之后照同一份格式核对：写错的当场报错，不等重启时才发现读不出来。
import { inflateSync } from "node:zlib";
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
import {
  CEETournamentTalliedStatsSchema,
  type CEETournamentTalliedStats,
} from "../../domain/tournament/CEETournamentTally";
import {
  CEETournamentWalletSchema,
  type CEETournamentWallet,
} from "../../domain/tournament/CEETournamentWallets";

/** 第一次用到时再编译：没开锦标赛的进程不为它花启动时间。 */
const compiled = <T extends TSchema>(schema: T): (() => TypeCheck<T>) => {
  let check: TypeCheck<T> | null = null;
  return () => (check ??= TypeCompiler.Compile(schema));
};
const recordShape = compiled(CEETournamentRecordSchema);
const eventShape = compiled(CEETournamentEventSchema);
const statsShape = compiled(CEETournamentTalliedStatsSchema);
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
export const checkCEETournamentStats = (
  stats: CEETournamentTalliedStats
): CEETournamentTalliedStats => requireShape(statsShape(), stats, "选手数据");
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
interface RawEvent {
  readonly seq: number;
  readonly event: unknown;
}

/** COMPRESS 的前四字节是原文长度。限制单块解压量，超出时由仓储改读原行。 */
const MAX_BLOCK_BYTES = 8 * 1024 * 1024;

/** 聚合不保证顺序。任一块没读全就丢弃整批，不能把传输问题判成存档损坏。 */
export function unpackCEETournamentEvents(
  blocks: readonly { readonly size: number; readonly packed: unknown }[]
): RawEvent[] | null {
  const rows: RawEvent[] = [];
  for (const { size, packed } of blocks) {
    if (!Buffer.isBuffer(packed) || packed.length <= 4) return null;
    const bytes = packed.readUInt32LE(0);
    if (bytes === 0 || bytes > MAX_BLOCK_BYTES) return null;
    let items: unknown;
    try {
      const plain = inflateSync(packed.subarray(4), { maxOutputLength: bytes });
      if (plain.length !== bytes) return null;
      items = JSON.parse(plain.toString("utf8"));
    } catch {
      return null;
    }
    if (!Array.isArray(items) || items.length !== size || size === 0) return null;
    for (const item of items) {
      if (!Array.isArray(item) || item.length !== 2 || !Number.isSafeInteger(item[0])) return null;
      rows.push({ seq: item[0], event: item[1] });
    }
  }
  return rows.sort((a, b) => a.seq - b.seq);
}

/** 一场对局的全部事件，已按序号排好；缺了一条就不能重放。 */
export const readCEETournamentEvents = (rows: readonly RawEvent[]): CEETournamentEvent[] =>
  rows.map(({ seq, event }, index) => {
    if (seq !== index) throw new CEETournamentUnreadable(`对局日志缺少第 ${index} 条`);
    return withoutImages(requireShape(eventShape(), event, "对局事件"));
  });
