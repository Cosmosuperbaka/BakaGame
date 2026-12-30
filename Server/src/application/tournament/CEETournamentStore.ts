import type { CEETournamentDuty } from "../../shared/CEETournament";
import type { CEETournamentEvent } from "../../domain/tournament/CEETournamentEvents";
import type { CEETournamentRecord } from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentWallet } from "../../domain/tournament/CEETournamentWallets";
import type { CEETournamentTalliedStats } from "../../domain/tournament/CEETournamentTally";
import type { CEETournamentCard, CEETournamentRow } from "./CEETournamentListing";

/** 读到了、但内容对不上：重试也没用。库连不上之类的一时故障不用它。 */
export class CEETournamentUnreadable extends Error {}

/** 读不出来的一个赛事。原因只说哪一处不对，不带记录内容。 */
export interface BrokenCEETournament {
  readonly id: string;
  readonly reason: string;
}
export interface CEETournamentAppend {
  readonly matchId: string;
  /** 这一场的第几条事件，从 0 起。 */
  readonly seq: number;
  readonly event: CEETournamentEvent;
}
/** 记录之外随赛事一起常驻内存的部分。 */
export interface CEETournamentLedgers {
  /** 打完的各场数据。 */
  readonly stats: readonly CEETournamentTalliedStats[];
  /** 「立刻捡钱」里各人的钱包，键是账号编号。 */
  readonly wallets: ReadonlyMap<string, CEETournamentWallet>;
}
/** 一次事务要写的全部内容：最新的整份记录（没变为 null），以及期间新发生与改过的。 */
export interface CEETournamentBatch extends CEETournamentLedgers {
  readonly row: CEETournamentRow | null;
  readonly events: readonly CEETournamentAppend[];
}
/** 库里的一个赛事。对局日志不在内：打开那一场时才读。 */
export interface CEETournamentSaved extends CEETournamentLedgers {
  readonly record: CEETournamentRecord;
}
export interface CEETournamentArchiveQuery {
  /** 只要官方赛事。 */
  readonly official: boolean;
  /** 来看的人：不公开的赛事只列给名单上的他；没登录为 null。 */
  readonly accountId: string | null;
  readonly before: { readonly endAt: number; readonly id: string } | null;
  readonly limit: number;
}

/** 后台的查找条件；为 null 的不限。 */
export interface CEETournamentSearch {
  /** 赛事名称里的字，或整个赛事编号。 */
  readonly query: string | null;
  readonly finished: boolean | null;
  readonly official: boolean | null;
  readonly offset: number;
  readonly limit: number;
}
/** 后台列表的一行，不用解开整份记录：读不出来的赛事也列得到、删得掉。 */
export interface CEETournamentFolder {
  readonly card: CEETournamentCard;
  readonly ownerAccountId: string;
  readonly createdAt: number;
}

/**
 * 赛事的存储端口。运行中以内存为准，这里是它的日志：写入由 `CEETournamentJournal` 按次序排队、
 * 失败重试，所以每个写操作都要能安全地重复执行。
 */
export interface CEETournamentStore {
  /** 没结束的赛事。读不出来的只跳过它自己，编号与原因交给调用方上报。 */
  loadActive(): Promise<{ saved: CEETournamentSaved[]; broken: BrokenCEETournament[] }>;
  /** 读一个赛事；没有为 null，内容对不上抛 `CEETournamentUnreadable`。 */
  load(tournamentId: string): Promise<CEETournamentSaved | null>;
  /** 这份记录存得进去、也读得回来；不行就当场抛错，免得改动已经生效、排队写库时才发现永远写不进。 */
  check(record: CEETournamentRecord): void;
  insert(row: CEETournamentRow): Promise<void>;
  /** 要么全部写进去，要么都不写。 */
  save(tournamentId: string, batch: CEETournamentBatch): Promise<void>;
  /** 删除后立即不可读；保留编号和来源，以便清理中断后能继续。 */
  remove(tournamentId: string): Promise<void>;
  /** 分批清理本环境已经删除的赛事，最后释放编号。 */
  purgeRemoved(stopping: () => boolean): Promise<void>;
  /** 一场对局的全部事件，按发生次序；内容对不上抛 `CEETournamentUnreadable`。 */
  events(matchId: string): Promise<CEETournamentEvent[]>;
  /** 已完成赛事的一页，从最近结束的往前。 */
  archive(
    query: CEETournamentArchiveQuery
  ): Promise<Array<{ card: CEETournamentCard; duties: CEETournamentDuty[] }>>;
  /** 全部赛事的一页，从最近创建的往前。 */
  search(search: CEETournamentSearch): Promise<{ items: CEETournamentFolder[]; total: number }>;
  find(tournamentId: string): Promise<CEETournamentFolder | null>;
}
