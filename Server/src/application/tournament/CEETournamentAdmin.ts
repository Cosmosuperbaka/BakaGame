// ==================== 赛事：后台控制口 ====================
// 管理后台经由它改赛事，和赛事页改的是同一份内存，正开着的页面马上跟着变。审计由 AdminService 记。
import type { CEETournamentInfo } from "../../shared/CEETournament";
import {
  changeCEETournamentInfo,
  createCEETournamentRecord,
  markCEETournamentOfficial,
} from "../../domain/tournament/CEETournamentDirectory";
import type { CEETournamentRecord } from "../../domain/tournament/CEETournamentRecord";
import {
  transferCEETournament,
  type CEETournamentOwner,
} from "../../domain/tournament/CEETournamentRoster";
import type { CEETournamentEngine } from "./CEETournamentEngine";
import { createId } from "./CEETournamentIds";
import { ceeTournamentCardOf, readCEETournamentCard } from "./CEETournamentListing";
import type { CEETournamentRuntime } from "./CEETournamentRuntime";
import type { CEETournamentFolder, CEETournamentSearch } from "./CEETournamentStore";

export type CEETournamentDraft = Parameters<CEETournamentEngine["create"]>[0];
export interface CEETournamentRevision {
  readonly revision: number;
  readonly info: CEETournamentInfo;
  readonly official: boolean;
  readonly owner: CEETournamentOwner;
}
const revise = (
  record: CEETournamentRecord,
  { revision, info, official, owner }: CEETournamentRevision
): CEETournamentRecord =>
  transferCEETournament(
    markCEETournamentOfficial(changeCEETournamentInfo(record, revision, info), official),
    owner,
    createId
  );

export class CEETournamentAdmin {
  constructor(private readonly engine: CEETournamentEngine) {}

  folderOf(record: CEETournamentRecord): CEETournamentFolder {
    return {
      card: ceeTournamentCardOf(record, this.engine.ctx.now()),
      ownerAccountId: record.ownerAccountId,
      createdAt: record.createdAt,
    };
  }
  /** 库里的摘要可能还差着没写完的改动，内存里有的以内存为准。 */
  private latest(folder: CEETournamentFolder): CEETournamentFolder {
    const runtime = this.engine.ctx.runtimes.get(folder.card.id);
    return runtime
      ? this.folderOf(runtime.record)
      : { ...folder, card: readCEETournamentCard(folder.card, this.engine.ctx.now()) };
  }
  async search(search: CEETournamentSearch) {
    const { items, total } = await this.engine.ctx.store.search(search);
    return { items: items.map((folder) => this.latest(folder)), total };
  }
  /** 只看摘要：内容坏了、读不出来的赛事也找得到。 */
  async find(tournamentId: string): Promise<CEETournamentFolder | null> {
    const folder = await this.engine.ctx.store.find(tournamentId);
    return folder && this.latest(folder);
  }

  private acquire(tournamentId: string): Promise<CEETournamentRuntime> {
    return this.engine.acquire(tournamentId, () => {});
  }
  async read(tournamentId: string): Promise<CEETournamentRecord> {
    return (await this.acquire(tournamentId)).record;
  }

  /** 只核对填的内容，不合适的在这里抛错。 */
  check(draft: CEETournamentDraft): void {
    createCEETournamentRecord({ ...draft, now: this.engine.ctx.now(), createId });
  }
  async create(draft: CEETournamentDraft): Promise<CEETournamentRecord> {
    await this.engine.ready();
    return this.engine.create(draft);
  }

  /** 改了会变成什么样，还不生效；改不成的在这里抛错。 */
  async preview(tournamentId: string, revision: CEETournamentRevision) {
    const before = await this.read(tournamentId);
    return { before, after: revise(before, revision) };
  }
  async update(
    tournamentId: string,
    revision: CEETournamentRevision
  ): Promise<CEETournamentRecord> {
    const runtime = await this.acquire(tournamentId);
    this.engine.commit(runtime, (record) => revise(record, revision));
    return runtime.record;
  }

  async remove(tournamentId: string): Promise<void> {
    await this.engine.ready();
    await this.engine.remove(tournamentId);
  }
}
