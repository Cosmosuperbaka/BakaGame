// 一间练习房只有一场。重开时换掉整份运行状态和日志，旧的异步操作即使稍后完成也不能写回来。
import { AppError } from "../../domain/Errors";
import type { CEETournamentEvent } from "../../domain/tournament/CEETournamentEvents";
import { isCEETournamentBetweenGames } from "../../domain/tournament/CEETournamentPlay";
import { snapshotCEETournamentPractice } from "../../domain/tournament/CEETournamentPractice";
import type {
  CEETournamentMemberRecord,
  CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentPayload,
  type CEETournamentPracticeEntry,
  type CEETournamentPracticeView,
} from "../../shared/CEETournament";
import {
  accessCEETournament,
  canCreateCEETournamentPractice,
  canRunCEETournamentPractices,
  type CEETournamentVisitor,
} from "./CEETournamentAccess";
import { createId } from "./CEETournamentIds";
import { CEETournamentMatches } from "./CEETournamentMatches";
import { CEETournamentMotions } from "./CEETournamentMotions";
import { CEETournamentPracticeBots } from "./CEETournamentPracticeBots";
import { ceeTournamentVisitorOf, type CEETournamentWatch } from "./CEETournamentPresence";
import type { CEETournamentPublisher } from "./CEETournamentPublisher";
import { CEETournamentReplays } from "./CEETournamentReplay";
import {
  ceeTournamentMatchState,
  ceeTournamentWindowOf,
  requireCEETournamentAlive,
  type CEETournamentContext,
  type CEETournamentMatchContext,
  type CEETournamentRuntime,
} from "./CEETournamentRuntime";
import { CEETournamentTimeline } from "./CEETournamentTimeline";

type Occupant =
  { kind: "bot" } | { kind: "account"; accountId: string; label: string; seatSessionId: string };
type Options = Pick<
  CEETournamentContext,
  "now" | "random" | "data" | "franchiseOf" | "presence" | "logger"
> & {
  publisher: CEETournamentPublisher;
  arm: () => void;
};
type Create = CEETournamentPayload<"cee.tournament.practiceCreate">;
type Seat = CEETournamentPayload<"cee.tournament.practiceSeat">;

const member = (
  id: string,
  label: string,
  accountId: string | null,
  staff: CEETournamentMemberRecord["staff"]
): CEETournamentMemberRecord => ({
  id,
  label,
  accountId,
  qqNumber: null,
  teamId: null,
  teamWish: null,
  player: staff.length ? "none" : "approved",
  staff,
});

export class CEETournamentPracticeRoom {
  readonly id = createId();
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly source: CEETournamentPracticeEntry["source"];
  readonly stages: number;
  private readonly initial: CEETournamentRecord;
  private readonly occupants = new Map<string, Occupant>();
  private readonly admins = new Map<string, CEETournamentMemberRecord>();
  /** 同一账号的所有连接共用执裁选择，避免另一个标签页仍在合议里占票。 */
  private readonly directorOnly = new Set<string>();
  private online = new Set<string>();
  /** 最后一位导播可能直接坐上选手席。给原身份保留掉线宽限，不再授予导播权限。 */
  lastDirector: CEETournamentMemberRecord | undefined;
  private emptySince: number | null;
  private previous = "";
  private run: ReturnType<CEETournamentPracticeRoom["begin"]>;

  constructor(
    private readonly options: Options,
    readonly parent: CEETournamentRuntime,
    readonly creatorId: string,
    private readonly createdBy: string,
    source: Create["source"]
  ) {
    this.createdAt = this.emptySince = options.now();
    this.expiresAt = this.createdAt + LIMITS.practiceLifetimeMs;
    const snapshot = snapshotCEETournamentPractice(
      parent.record,
      source,
      this.id,
      this.createdAt,
      this.expiresAt
    );
    this.initial = snapshot.record;
    this.source = snapshot.source;
    this.stages = parent.record.stages.filter(({ format }) => format.kind !== "split").length;
    this.run = this.begin();
  }

  get runtime() {
    return this.run.runtime;
  }
  get matches() {
    return this.run.matches;
  }
  get motions() {
    return this.run.motions;
  }
  get replays() {
    return this.run.replays;
  }
  get bots() {
    return this.run.bots;
  }
  get state() {
    return ceeTournamentMatchState(this.runtime, this.id);
  }
  get closesAt() {
    return this.emptySince === null
      ? this.expiresAt
      : Math.min(this.expiresAt, this.emptySince + LIMITS.practiceIdleMs);
  }
  private get seats() {
    return this.initial.matches[0]!.frozen!.seats;
  }

  private begin() {
    const { now, random, data, franchiseOf, presence, logger } = this.options;
    const runtime: CEETournamentRuntime = {
      practice: this,
      record: this.initial,
      matches: new Map(),
      stats: new Map(),
      wallets: new Map(),
      stale: false,
      archived: false,
      drawAt: null,
      usedAt: now(),
    };
    const events: CEETournamentEvent[] = [];
    const ctx: CEETournamentMatchContext = {
      now,
      random,
      data,
      franchiseOf,
      presence,
      logger,
      stopping: false,
      runtimes: new Map([[runtime.record.id, runtime]]),
      store: { events: async () => events },
      journal: {
        append: (_, { event }) => {
          events.push(event);
        },
        // 数据已经记在本场的 stats 里，日志当场可读。
        saveStats: () => {},
        settled: async () => {},
      },
      replace: (current, record) => {
        requireCEETournamentAlive(ctx, current);
        current.record = record;
      },
      changed: () => {
        if (!ctx.stopping) this.changed();
      },
      advance: (current, id) => timeline.advance(current, id),
    };
    const matches = new CEETournamentMatches(ctx);
    const motions = new CEETournamentMotions(ctx, matches);
    const timeline = new CEETournamentTimeline(ctx, matches, motions);
    const bots = new CEETournamentPracticeBots(ctx, runtime, matches);
    const replays = new CEETournamentReplays(ctx);
    return { runtime, ctx, matches, motions, timeline, bots, replays };
  }

  stop(): void {
    this.run.ctx.stopping = true;
    this.run.ctx.runtimes.clear();
  }
  restart(): void {
    this.stop();
    // 从头再来仍用原房号和席位，重置入座编号以隔离上一场尚未送达的发言。
    for (const [id, occupant] of this.occupants)
      if (occupant.kind === "account")
        this.occupants.set(id, { ...occupant, seatSessionId: createId() });
    this.run = this.begin();
    this.online.clear();
    this.lastDirector = undefined;
    this.sync();
  }
  advance(): void {
    this.run.timeline.advance(this.runtime, this.id);
    this.state.wakeAt = this.run.timeline.nextWakeAt(this.runtime, this.id);
  }
  private changed(): void {
    const { publisher, arm } = this.options;
    const { timeline, runtime, bots } = this.run;
    const scene = timeline.refresh(runtime, this.id);
    bots.refresh(scene);
    const { match, state, now } = scene;
    state.window = ceeTournamentWindowOf(match, state.play, now);
    state.wakeAt = timeline.nextWakeAt(runtime, this.id);
    publisher.match(runtime, this.id);
    const summary = JSON.stringify(this.entry());
    if (summary !== this.previous) {
      this.previous = summary;
      publisher.practiceList(this.parent);
    }
    arm();
  }

  // ---------- 身份与席位 ----------

  canView(visitor: CEETournamentVisitor): boolean {
    return visitor.accountId !== null && accessCEETournament(this.parent.record, visitor).open;
  }
  canManage(visitor: CEETournamentVisitor): boolean {
    const { record } = this.parent;
    return (
      visitor.accountId === this.creatorId ||
      canRunCEETournamentPractices(accessCEETournament(record, visitor))
    );
  }
  /** 房主失去参赛或执裁资格后仍能关房，不能再以原身份执裁。 */
  private canOfficiate(visitor: CEETournamentVisitor): boolean {
    const { record } = this.parent;
    const access = accessCEETournament(record, visitor);
    return visitor.accountId === this.creatorId
      ? canCreateCEETournamentPractice(record, access)
      : canRunCEETournamentPractices(access);
  }
  canSwitchRole(visitor: CEETournamentVisitor): boolean {
    return !!visitor.accountId && !this.seated(visitor.accountId) && this.canOfficiate(visitor);
  }
  switchRole(visitor: CEETournamentVisitor, role: "referee" | "director"): void {
    if (!visitor.accountId || !this.canSwitchRole(visitor))
      throw new AppError("FORBIDDEN", "只有未入座且能在本房执裁的人可以切换身份");
    if (role === "director") this.directorOnly.add(visitor.accountId);
    else this.directorOnly.delete(visitor.accountId);
    this.sync();
  }
  /** 站点管理员切为只当导播时，不能由管理权限重新推成裁判视角。 */
  matchVisitor(visitor: CEETournamentVisitor): CEETournamentVisitor {
    return visitor.accountId && this.directorOnly.has(visitor.accountId)
      ? { ...visitor, admin: false }
      : visitor;
  }
  isBot(id: string): boolean {
    return this.occupants.get(id)?.kind === "bot";
  }
  /** 换人后就算同一账号又坐回来，也有新的入座凭据，旧的作答不再占用位置。 */
  occupant(id: string): Occupant | undefined {
    return this.occupants.get(id);
  }
  private seated(accountId: string): boolean {
    return [...this.occupants.values()].some(
      (entry) => entry.kind === "account" && entry.accountId === accountId
    );
  }

  seat(watch: CEETournamentWatch, { seatId, action }: Seat): void {
    const visitor = ceeTournamentVisitorOf(watch);
    const accountId = visitor.accountId!;
    if (!this.seats.some(({ memberId }) => memberId === seatId))
      throw new AppError("SEAT_NOT_FOUND", "这个席位不存在");
    const current = this.occupants.get(seatId);
    if ((action === "bot" || action === "clear") && !this.canManage(visitor))
      throw new AppError("FORBIDDEN", "只有开房的人、管理员或裁判可以管理席位");
    if (action === "leave" || action === "clear") {
      if (action === "leave" && (current?.kind !== "account" || current.accountId !== accountId))
        throw new AppError("FORBIDDEN", "只能离开自己的席位");
      this.occupants.delete(seatId);
    } else {
      if (current) throw new AppError("SEAT_OCCUPIED", "这个席位已经有人了");
      if (action === "sit" && this.seated(accountId))
        throw new AppError("ALREADY_SEATED", "请先离开原来的席位");
      this.occupants.set(
        seatId,
        action === "bot"
          ? { kind: "bot" }
          : { kind: "account", accountId, label: watch.account!.name, seatSessionId: createId() }
      );
    }
    this.sync();
  }

  /** 站点管理员可能不在名单上，给他一个只在本房使用的编号；断开时保留，合议仍有宽限。 */
  identify(watch: CEETournamentWatch): void {
    const id = watch.connection.account?.userId;
    if (!id) return;
    if (!watch.account?.admin) this.admins.delete(id);
    else if (!this.admins.has(id))
      this.admins.set(id, member(createId(), watch.account.name, id, ["referee", "director"]));
  }

  /** 名单只控制准入与工作人员资格。选手身份只认谁坐着，换人不动开题时固定的席位。 */
  private roster(): CEETournamentMemberRecord[] {
    const { record } = this.parent;
    const crew = new Map(this.admins);
    for (const { id, label, accountId, staff } of record.members) {
      if (!accountId) continue;
      if (
        accountId === record.ownerAccountId ||
        staff.includes("admin") ||
        staff.includes("referee") ||
        (accountId === this.creatorId && this.canOfficiate({ accountId, admin: false }))
      )
        crew.set(accountId, member(id, label, accountId, ["referee", "director"]));
      else if (staff.includes("director") && !crew.has(accountId))
        crew.set(accountId, member(id, label, accountId, ["director"]));
    }
    const players = this.seats.map(({ memberId, label }) => {
      const occupant = this.occupants.get(memberId);
      const id = occupant?.kind === "account" ? occupant.accountId : null;
      if (id) crew.delete(id);
      return member(memberId, label, id, []);
    });
    for (const [id, entry] of crew)
      if (this.directorOnly.has(id)) crew.set(id, { ...entry, staff: ["director"] });
    return [...players, ...crew.values()];
  }

  /** 进出、换座、赛事改名单时一起更新全部连接。以席位的到场变化驱动原有掉线与合议规则。 */
  sync(): void {
    const { presence, publisher, now } = this.options;
    for (const watch of presence.ofMatch(this.id)) {
      if (!this.canView(ceeTournamentVisitorOf(watch))) publisher.dropMatch(watch);
    }
    for (const [id, occupant] of this.occupants) {
      if (
        occupant.kind === "account" &&
        !this.canView({ accountId: occupant.accountId, admin: this.admins.has(occupant.accountId) })
      )
        this.occupants.delete(id);
    }
    if (presence.ofMatch(this.id).length === 0) this.emptySince ??= now();
    else this.emptySince = null;
    const { runtime, state } = this;
    runtime.record = { ...runtime.record, members: this.roster() };
    const online = presence.membersIn(runtime.record, runtime.record.matches[0]!, this);
    this.lastDirector =
      runtime.record.members.find(
        ({ id, staff }) => online.has(id) && staff.includes("director")
      ) ?? this.lastDirector;
    for (const id of this.online) if (!online.has(id)) state.missing.set(id, now());
    for (const id of online) state.missing.delete(id);
    // 空席视同从未到场。只撤销席位的等待，保留工作人员离场或导播入座时的宽限。
    for (const { memberId } of this.seats)
      if (!this.occupants.has(memberId)) state.missing.delete(memberId);
    this.online = online;
    this.changed();
  }

  // ---------- 视图 ----------

  entry(): CEETournamentPracticeEntry {
    const { play } = this.state;
    const status = this.runtime.record.matches[0]!.result
      ? "done"
      : !play
        ? "waiting"
        : play.pause
          ? "paused"
          : isCEETournamentBetweenGames(play)
            ? "betweenGames"
            : "playing";
    return {
      matchId: this.id,
      source: this.source,
      createdBy: this.createdBy,
      createdAt: this.createdAt,
      expiresAt: this.expiresAt,
      occupied: this.occupants.size,
      capacity: this.seats.length,
      status,
      game: play?.series.number ?? 1,
      question:
        play?.question?.game === play?.series.number ? (play?.question?.number ?? null) : null,
    };
  }
  view(
    seatId: string | null,
    manage: boolean | undefined,
    switchRole = false
  ): CEETournamentPracticeView {
    return {
      ...this.entry(),
      occupants: this.seats.map(({ memberId: seatId }) => {
        const occupant = this.occupants.get(seatId);
        return occupant?.kind === "account"
          ? { seatId, kind: "account", label: occupant.label }
          : { seatId, kind: occupant?.kind ?? "empty" };
      }),
      // 回放没有操作者。
      actions: {
        sit: manage !== undefined && seatId === null && this.occupants.size < this.seats.length,
        leave: seatId !== null,
        manage: manage ?? false,
        switchRole,
      },
      clientNotice: "训练房可以用网页作答，正式比赛须使用官方客户端。",
    };
  }
}
