// 内存版的赛事存储：读写都过一遍 JSON 与格式核对，和真库一样断开引用；还能按需让某些操作失败。
import type { CEETournamentRow } from "../../src/application/tournament/CEETournamentListing";
import type {
  CEETournamentArchiveQuery,
  CEETournamentBatch,
  CEETournamentFolder,
  CEETournamentSearch,
  CEETournamentStore,
} from "../../src/application/tournament/CEETournamentStore";
import type { CEETournamentRecord } from "../../src/domain/tournament/CEETournamentRecord";
import {
  checkCEETournamentEvent,
  checkCEETournamentRecord,
  checkCEETournamentStats,
  checkCEETournamentWallet,
  readCEETournament,
  readCEETournamentEvents,
  readCEETournaments,
  type CEETournamentRawRow,
} from "../../src/infrastructure/db/CEETournamentCodec";

/** 「硬盘」：重开服务时换一个库对象，接着用同一份。 */
export class CEETournamentDisk {
  readonly rows = new Map<string, string>();
  readonly removed = new Set<string>();
  readonly events = new Map<string, { tournamentId: string; log: string[] }>();
  /** 键是对局编号。 */
  readonly stats = new Map<string, { tournamentId: string; text: string }>();
  /** 键是赛事编号加账号编号。 */
  readonly wallets = new Map<string, { tournamentId: string; userId: string; text: string }>();
}

export class CEETournamentMemoryStore implements CEETournamentStore {
  /** 返回真的操作会失败；键是赛事编号，读日志时是对局编号。 */
  fails: (operation: keyof CEETournamentStore, key: string) => boolean = () => false;
  /** 每种操作各做了几次，失败的也算。 */
  readonly calls: Partial<Record<keyof CEETournamentStore, number>> = {};
  /** 进程被杀：之后的读写都没有下文。 */
  dead = false;

  constructor(private readonly disk: CEETournamentDisk) {}

  private async enter(operation: keyof CEETournamentStore, key = ""): Promise<void> {
    this.calls[operation] = (this.calls[operation] ?? 0) + 1;
    if (this.dead) await new Promise<never>(() => {});
    if (this.fails(operation, key)) throw new Error("连不上数据库");
  }
  private rowsOf(): CEETournamentRow[] {
    return [...this.disk.rows.values()].map((text) => JSON.parse(text) as CEETournamentRow);
  }

  private rawOf({ card: { id }, record }: CEETournamentRow): CEETournamentRawRow {
    const mine = <T extends { tournamentId: string }>(entries: ReadonlyMap<string, T>) =>
      [...entries.values()].filter((entry) => entry.tournamentId === id);
    return {
      id,
      record,
      stats: mine(this.disk.stats).map(({ text }) => JSON.parse(text) as unknown),
      wallets: mine(this.disk.wallets).map(({ userId, text }) => ({
        userId,
        wallet: JSON.parse(text) as unknown,
      })),
    };
  }

  async loadActive() {
    await this.enter("loadActive");
    return readCEETournaments(
      this.rowsOf()
        .filter(({ card }) => card.phase !== "finished")
        .map((row) => this.rawOf(row))
    );
  }
  async load(tournamentId: string) {
    await this.enter("load", tournamentId);
    const text = this.disk.rows.get(tournamentId);
    return text === undefined
      ? null
      : readCEETournament(this.rawOf(JSON.parse(text) as CEETournamentRow));
  }
  check(record: CEETournamentRecord) {
    checkCEETournamentRecord(record);
  }
  async insert(row: CEETournamentRow) {
    await this.enter("insert", row.record.id);
    checkCEETournamentRecord(row.record);
    this.disk.rows.set(row.record.id, JSON.stringify(row));
  }
  async save(tournamentId: string, { row, events, stats, wallets }: CEETournamentBatch) {
    await this.enter("save", tournamentId);
    if (row) checkCEETournamentRecord(row.record);
    for (const { event } of events) checkCEETournamentEvent(event);
    stats.forEach(checkCEETournamentStats);
    wallets.forEach(checkCEETournamentWallet);
    if (row) this.disk.rows.set(tournamentId, JSON.stringify(row));
    for (const { matchId, seq, event } of events) {
      const known = this.disk.events.get(matchId) ?? { tournamentId, log: [] };
      known.log[seq] = JSON.stringify(event);
      this.disk.events.set(matchId, known);
    }
    for (const entry of stats)
      this.disk.stats.set(entry.matchId, { tournamentId, text: JSON.stringify(entry) });
    for (const [userId, wallet] of wallets)
      this.disk.wallets.set(`${tournamentId} ${userId}`, {
        tournamentId,
        userId,
        text: JSON.stringify(wallet),
      });
  }
  async remove(tournamentId: string) {
    await this.enter("remove", tournamentId);
    if (this.disk.rows.delete(tournamentId)) this.disk.removed.add(tournamentId);
  }
  async purgeRemoved(stopping: () => boolean) {
    await this.enter("purgeRemoved");
    for (const tournamentId of this.disk.removed) {
      if (stopping()) return;
      for (const entries of [this.disk.events, this.disk.stats, this.disk.wallets])
        for (const [key, entry] of entries)
          if (entry.tournamentId === tournamentId) entries.delete(key);
      this.disk.removed.delete(tournamentId);
    }
  }
  async events(matchId: string) {
    await this.enter("events", matchId);
    const log = this.disk.events.get(matchId)?.log ?? [];
    return readCEETournamentEvents(
      log.map((text, seq) => ({ seq, event: JSON.parse(text) as unknown }))
    );
  }
  async archive({ official, accountId, before, limit }: CEETournamentArchiveQuery) {
    await this.enter("archive");
    return this.rowsOf()
      .map(({ card, people }) => ({
        card,
        duties: (accountId === null ? undefined : people[accountId]) ?? [],
      }))
      .filter(({ card, duties }) => {
        if (card.phase !== "finished" || (official && !card.official)) return false;
        if (card.visibility !== "public" && duties.length === 0) return false;
        return (
          !before ||
          card.endAt < before.endAt ||
          (card.endAt === before.endAt && card.id < before.id)
        );
      })
      .sort((a, b) => b.card.endAt - a.card.endAt || (a.card.id < b.card.id ? 1 : -1))
      .slice(0, limit);
  }
  private foldersOf(): CEETournamentFolder[] {
    return this.rowsOf()
      .map(({ card, record: { ownerAccountId, createdAt } }) => ({
        card,
        ownerAccountId,
        createdAt,
      }))
      .sort((a, b) => b.createdAt - a.createdAt || (a.card.id < b.card.id ? 1 : -1));
  }
  async search({ query, finished, official, offset, limit }: CEETournamentSearch) {
    await this.enter("search");
    const found = this.foldersOf().filter(
      ({ card }) =>
        (query === null || card.id === query || card.title.includes(query)) &&
        (finished === null || (card.phase === "finished") === finished) &&
        (official === null || card.official === official)
    );
    return { items: found.slice(offset, offset + limit), total: found.length };
  }
  async find(tournamentId: string) {
    await this.enter("find", tournamentId);
    return this.foldersOf().find(({ card }) => card.id === tournamentId) ?? null;
  }
}
