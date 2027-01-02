// ==================== 赛事应用服务 ====================
// 规则在 domain/CEETournament*，内存、时钟与推送在 CEETournamentEngine；这里只管连接、身份与命令。
import { randomInt } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { CEETournamentPageRole } from "./CEETournamentOfficials";
import type { ConnectionRecord } from "../../shared/Index";
import type { ClientEnvelope } from "../../shared/Protocol";
import {
  CEE_TOURNAMENT_LIMITS,
  packCEETournamentStats,
  type CEETournamentCommand,
  type CEETournamentPayload,
  type CEETournamentResponse,
} from "../../shared/CEETournament";
import {
  arrangeCEETournamentMatches,
  assignCEETournamentCrew,
  extendCEETournamentMatch,
  rearrangeCEETournamentMatch,
  removeCEETournamentMatch,
  requireCEETournamentMatch,
} from "../../domain/tournament/CEETournamentArrangement";
import {
  changeCEETournamentInfo,
  changeCEETournamentRules,
  changeCEETournamentStages,
  lockCEETournament,
} from "../../domain/tournament/CEETournamentDirectory";
import {
  drawCEETournamentNow,
  placeCEETournamentRound,
  planCEETournamentDraw,
  revealCEETournamentDraw,
  voidCEETournamentRound,
} from "../../domain/tournament/CEETournamentDraws";
import { requireCEETournamentGuess } from "../../domain/tournament/CEETournamentPlayFlow";
import { changeCEETournamentPickem } from "../../domain/tournament/CEETournamentPickem";
import {
  answerCEETournamentPrediction,
  closeCEETournamentPrediction,
  createCEETournamentPredictions,
  limitCEETournamentPrediction,
  removeCEETournamentPrediction,
} from "../../domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentPhaseOf,
  isCEETournamentStarted,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentAuthority } from "../../domain/tournament/CEETournamentReschedule";
import {
  applyToCEETournament,
  changeCEETournamentMember,
  changeCEETournamentTeams,
  createCEETournamentInvites,
  fillCEETournamentRoster,
  joinCEETournament,
  linkCEETournamentMember,
  registerCEETournamentSubstitute,
  removeCEETournamentMember,
  requireCEETournamentInvite,
  revokeCEETournamentInvites,
  withdrawFromCEETournament,
} from "../../domain/tournament/CEETournamentRoster";
import { changeCEETournamentStars } from "../../domain/tournament/CEETournamentStars";
import { substituteCEETournamentMember } from "../../domain/tournament/CEETournamentSubstitutions";
import { ceeTournamentPracticeSetupOf } from "../../domain/tournament/CEETournamentPractice";
import {
  betCEETournament,
  blankCEETournamentWallet,
  claimCEETournament,
  openCEETournamentMarket,
  pickCEETournament,
  type CEETournamentMarket,
  type CEETournamentWallet,
} from "../../domain/tournament/CEETournamentWallets";
import { AppError } from "../../domain/Errors";
import type { CEEDataProvider } from "../../infrastructure/CEEData";
import type { EventLogger } from "../../infrastructure/EventLogger";
import { SlidingWindowRateLimiter } from "../../infrastructure/RateLimiter";
import { requireCEEClientAdmission } from "../CEEClientAdmission";
import { runCEEDataCommand } from "../CEEDataCommands";
import {
  accessCEETournament,
  canCreateCEETournamentPractice,
  ceeTournamentGamblerOf,
  ceeTournamentMatchRoleOf,
  ceeTournamentMemberOf,
  type CEETournamentAccount,
  type CEETournamentAccounts,
} from "./CEETournamentAccess";
import { CEETournamentAdmin } from "./CEETournamentAdmin";
import { CEETournamentEngine, type CEETournamentEngineOptions } from "./CEETournamentEngine";
import { createId, createInviteCode, createTournamentId } from "./CEETournamentIds";
import type { CEETournamentTimer } from "./CEETournamentJournal";
import { ceeTournamentListEntry, readCEETournamentCard } from "./CEETournamentListing";
import { isCEETournamentRefereePicking } from "./CEETournamentMatches";
import type { CEETournamentPracticeRoom } from "./CEETournamentPracticeRoom";
import { ceeTournamentVisitorOf, type CEETournamentWatch } from "./CEETournamentPresence";
import { predictionStatsOf, publishedStatsOf } from "./CEETournamentRatings";
import { CEETournamentReplays, type CEETournamentReplay } from "./CEETournamentReplay";
import {
  ceeTournamentMatchState,
  ceeTournamentSceneOf,
  requireCEETournamentAlive,
  type CEETournamentRuntime,
} from "./CEETournamentRuntime";
import { sendCEETournamentChat } from "./CEETournamentChat";
import type { CEETournamentStore } from "./CEETournamentStore";

/** 报名、入场与撤回每次都要整份落库、推给所有人，按账号限次。 */
const APPLY_QUOTA = { windowMs: 60_000, maxRequests: 10 };
/** 翻看已完成的赛事、打开收起来的对局都要读库，不登录也能触发，按来源限次。 */
const READ_QUOTA = { windowMs: 60_000, maxRequests: 60 };
/**
 * 打开大厅、赛事、对局与回放每次都下发一整份，不登录也能反复要，按来源限次。
 * 线下赛几十人共用一个出口，要留得比个人翻看宽得多。
 */
const VIEW_QUOTA = { windowMs: 60_000, maxRequests: 300 };
/** 押注、竞猜与捡钱每次都要落库、重算彩池，按账号限次。 */
const PURSE_QUOTA = { windowMs: 60_000, maxRequests: 30 };
const ARCHIVE_PAGE = 20;
/** 管理类命令最多用这么久以前查到的身份：开着页面时账号可能被封禁、站点管理员可能被降级。 */
const IDENTITY_MAX_AGE_MS = 30_000;

/** 由部署方决定的部分：赛事存在哪、账号怎么查、角色属于哪个系列。 */
export interface CEETournamentWiring {
  readonly rating11?: CEETournamentEngineOptions["rating11"];
  readonly store: CEETournamentStore;
  readonly accounts: CEETournamentAccounts;
  readonly franchiseOf: CEETournamentEngineOptions["franchiseOf"];
}
export interface CEETournamentServiceOptions extends CEETournamentWiring {
  readonly data: CEEDataProvider;
  readonly logger?: Pick<EventLogger, "warn" | "error">;
  readonly now?: () => number;
  readonly random?: () => number;
  /** 抽签用的随机数，缺省是加密随机源；测试注入固定序列。 */
  readonly draw?: CEETournamentEngineOptions["draw"];
  /** 计时器接缝：测试注入假时钟。缺省 setTimeout / clearTimeout（定时器 unref，不拖住进程）。 */
  readonly setTimer?: CEETournamentTimer;
}

type Done = Record<string, never>;
type Handlers = {
  readonly [K in CEETournamentCommand]: (
    watch: CEETournamentWatch,
    payload: CEETournamentPayload<K>
  ) => Promise<CEETournamentResponse<K>>;
};
/** 这条连接正开着的对局，以及它在里面的身份。 */
interface Seat extends Pick<CEETournamentEngine, "matches" | "motions"> {
  readonly runtime: CEETournamentRuntime;
  readonly match: CEETournamentMatchRecord;
  readonly role: CEETournamentPageRole;
}

export class CEETournamentService {
  /** 管理后台的控制口。 */
  readonly admin: CEETournamentAdmin;
  private readonly engine: CEETournamentEngine;
  private readonly replays: CEETournamentReplays;
  private readonly accounts: CEETournamentAccounts;
  private readonly data: CEEDataProvider;
  private readonly now: () => number;
  private readonly draw: CEETournamentEngineOptions["draw"];
  private readonly applications = new SlidingWindowRateLimiter(APPLY_QUOTA);
  private readonly reads = new SlidingWindowRateLimiter(READ_QUOTA);
  private readonly views = new SlidingWindowRateLimiter(VIEW_QUOTA);
  private readonly purses = new SlidingWindowRateLimiter(PURSE_QUOTA);
  /** 正在建赛的账号：连点两下只建一个，也不会绕过数量上限。 */
  private readonly creating = new Set<string>();

  constructor({
    accounts,
    now = Date.now,
    random = Math.random,
    draw = (exclusiveMax) => randomInt(exclusiveMax),
    setTimer = startTimer,
    ...options
  }: CEETournamentServiceOptions) {
    this.accounts = accounts;
    this.data = options.data;
    this.now = now;
    this.draw = draw;
    this.engine = new CEETournamentEngine({ ...options, now, random, draw, setTimer });
    this.replays = new CEETournamentReplays(this.engine.ctx);
    this.admin = new CEETournamentAdmin(this.engine);
    void this.engine.load();
  }

  runHousekeeping(): void {
    this.engine.runHousekeeping();
  }
  notifyShutdown(): void {
    this.engine.shutdown();
  }
  /** 停机前把还没写进库的改动写完；要赶在数据库连接关闭之前。 */
  drainPendingWrites(): Promise<void> {
    return this.engine.drain();
  }
  close(): void {
    this.engine.shutdown();
  }

  // ==================== 连接与身份 ====================

  unregisterConnection(connectionId: string): void {
    const { presence, stopping } = this.engine.ctx;
    const watch = presence.find(connectionId);
    if (!watch) return;
    if (!stopping) this.leaveMatch(watch);
    presence.remove(connectionId);
  }
  /** 关掉正开着的对局。本来在场的人走了，比赛要知道；只是用网页看过一眼的选手不算在场过。 */
  private leaveMatch(watch: CEETournamentWatch): void {
    const { runtimes, presence } = this.engine.ctx;
    const { match: left } = watch;
    if (left?.practice) {
      watch.match = null;
      this.engine.practice(left.tournamentId, left.matchId)?.sync();
      return;
    }
    const runtime = left && runtimes.get(left.tournamentId);
    const match = runtime?.record.matches.find(({ id }) => id === left?.matchId);
    if (!runtime || !match || !left) {
      watch.match = null;
      return;
    }
    const { roster, online, state } = ceeTournamentSceneOf(this.engine.ctx, runtime, match.id);
    const member = ceeTournamentMemberOf(roster, ceeTournamentVisitorOf(watch));
    const leftDesk = state.officials.leave(left, this.now());
    watch.match = null;
    if (member && online.has(member.id)) {
      this.engine.matches.left(runtime, match.id, member.id);
      // 另一页仍在监看时账号没有离场，执裁席却要单独开始计宽限。
      if (leftDesk && presence.membersIn(roster, match).has(member.id))
        this.engine.ctx.changed(runtime, match.id);
    }
  }

  /**
   * 查这条连接的账号身份，查过的在 `maxAge` 之内不再查，为 0 就是现查。
   * 现查失败时先按普通人处理；其余的沿用上一次查到的，数据库断开时比赛还得有人管。
   */
  private async identify(watch: CEETournamentWatch, maxAge = Infinity): Promise<void> {
    const accountId = watch.connection.account?.userId;
    if (accountId === undefined) return;
    const known = watch.account !== null || watch.gone;
    if (known && this.now() - watch.identifiedAt < maxAge) return;
    const found = await (watch.identifying ??= this.lookUp(watch, accountId).finally(() => {
      watch.identifiedAt = this.now();
      watch.identifying = null;
    }));
    if (!found && maxAge === 0) watch.account = null;
  }
  private async lookUp(watch: CEETournamentWatch, accountId: string): Promise<boolean> {
    try {
      const account = await this.accounts.identify(accountId);
      const open = watch.match;
      const practice = open?.practice && this.engine.practice(open.tournamentId, open.matchId);
      if (!account && watch.match) {
        this.leaveMatch(watch);
        this.engine.publisher.dropMatch(watch);
      }
      const wasAdmin = watch.account?.admin;
      watch.account = account;
      watch.gone = account === null;
      if (open && !open.practice && wasAdmin !== account?.admin) {
        const runtime = this.engine.ctx.runtimes.get(open.tournamentId);
        if (runtime?.record.matches.some(({ id }) => id === open.matchId)) {
          const { officials } = ceeTournamentMatchState(runtime, open.matchId);
          officials.identify(watch);
          if (!account?.admin) officials.leave(open, this.now());
          this.engine.ctx.changed(runtime, open.matchId);
        }
      }
      if (practice && wasAdmin !== account?.admin) {
        practice.identify(watch);
        practice.sync();
      }
      if (wasAdmin !== undefined && wasAdmin !== account?.admin) {
        const page = this.openedBy(watch);
        if (page) this.engine.publisher.tournament(page, watch);
      }
      return true;
    } catch (error) {
      // 查询失败的错误文本里带着账号编号，日志只记是哪一类错误。
      const kind = error instanceof Error ? error.name : typeof error;
      this.engine.ctx.logger?.warn("账号身份查询失败", { error: kind });
      return false;
    }
  }
  /** 名单上按 QQ 号预填的位置，本人一来就对上账号。 */
  private link({ connection, account }: CEETournamentWatch, runtime: CEETournamentRuntime): void {
    const accountId = connection.account?.userId;
    const qqNumber = account?.qqNumber;
    if (accountId && qqNumber)
      this.engine.commit(runtime, (record) =>
        linkCEETournamentMember(record, { accountId, qqNumber })
      );
  }

  // ==================== 命令入口 ====================

  async execute<K extends CEETournamentCommand>(
    connection: ConnectionRecord,
    message: ClientEnvelope<K, CEETournamentPayload<K>>
  ): Promise<CEETournamentResponse<K>> {
    // 比赛要的是选手自己作答，看赛况的入口也不给 Agent 留。
    if (connection.isAgent || connection.agentDriven?.())
      throw new AppError("AGENTS_NOT_ALLOWED", "赛事不支持 Agent 进入");
    const watch = this.engine.ctx.presence.watchOf(connection);
    if (
      watch.match &&
      (watch.match.practice || watch.account?.admin) &&
      this.now() - watch.identifiedAt >= IDENTITY_MAX_AGE_MS &&
      message.type !== "cee.tournament.matchClose" &&
      message.type !== "cee.tournament.matchOpen"
    ) {
      const open = watch.match;
      await this.identify(watch, IDENTITY_MAX_AGE_MS);
      if (watch.match !== open) throw new AppError("MATCH_NOT_OPEN", "请重新进入对局");
    }
    return this.handlers[message.type](watch, message.payload);
  }

  private readonly handlers: Handlers = {
    // ---------- 大厅 ----------
    "cee.tournament.lobbyOpen": async (watch) => {
      this.requireViewQuota(watch);
      const { presence, runtimes } = this.engine.ctx;
      const isCurrent = presence.take(watch, "lobby");
      await this.identify(watch, 0);
      await this.engine.ready();
      if (!isCurrent()) return {};
      for (const runtime of runtimes.values()) this.link(watch, runtime);
      watch.lobby = true;
      this.engine.publisher.restart(watch, "lobby");
      this.engine.publisher.lobby(watch);
      return {};
    },
    "cee.tournament.lobbyClose": async (watch) => {
      this.engine.ctx.presence.take(watch, "lobby");
      this.engine.publisher.dropLobby(watch);
      return {};
    },
    "cee.tournament.archive": async (watch, { official, before }) => {
      this.requireReadQuota(watch);
      const { accountId } = ceeTournamentVisitorOf(watch);
      const query = { official, before, accountId, limit: ARCHIVE_PAGE + 1 };
      const rows = await this.engine.ctx.store.archive(query);
      const now = this.now();
      const page = rows.slice(0, ARCHIVE_PAGE).map(({ card, duties }) =>
        ceeTournamentListEntry(readCEETournamentCard(card, now), duties, {
          applying: false,
          live: 0,
          playing: null,
        })
      );
      const last = rows.length > ARCHIVE_PAGE ? page.at(-1) : undefined;
      return { tournaments: page, next: last ? { endAt: last.endAt, id: last.id } : null };
    },
    "cee.tournament.create": (watch, payload) => this.create(watch, payload),
    "cee.tournament.remove": async (watch, { tournamentId }) => {
      await this.identify(watch, 0);
      const { record } = await this.acquire(watch, tournamentId);
      if (!accessCEETournament(record, ceeTournamentVisitorOf(watch)).own)
        throw new AppError("FORBIDDEN", "只有创建者可以删除赛事");
      if (isCEETournamentStarted(record))
        throw new AppError(
          "TOURNAMENT_STARTED",
          "已经有对局开打，不能删除；确实要删请联系 BakaGame 管理员"
        );
      await this.engine.remove(tournamentId);
      return {};
    },

    // ---------- 赛事页 ----------
    "cee.tournament.open": async (watch, { tournamentId }) => {
      this.requireViewQuota(watch);
      const isCurrent = this.engine.ctx.presence.take(watch, "tournament");
      await this.identify(watch, 0);
      const runtime = await this.acquire(watch, tournamentId);
      if (!isCurrent()) return {};
      this.link(watch, runtime);
      this.engine.publisher.dropPanel(watch);
      watch.tournamentId = tournamentId;
      this.engine.publisher.restart(watch, "tournament");
      this.engine.publisher.tournament(runtime, watch);
      return {};
    },
    "cee.tournament.close": async (watch) => {
      this.engine.ctx.presence.take(watch, "tournament");
      this.engine.publisher.dropTournament(watch);
      return {};
    },
    "cee.tournament.panel": async (watch, { panel }) => {
      this.requireViewQuota(watch);
      const runtime = this.openedBy(watch);
      if (!runtime) throw new AppError("TOURNAMENT_NOT_OPEN", "请先打开赛事");
      this.engine.publisher.dropPanel(watch);
      watch.panel = panel;
      this.engine.publisher.panel(runtime, watch);
      return {};
    },

    // ---------- 报名 ----------
    "cee.tournament.apply": (watch, { tournamentId, label, teamWish }) =>
      this.enroll(watch, tournamentId, (record, accountId) =>
        applyToCEETournament(record, { accountId, label, teamWish }, this.now(), createId)
      ),
    "cee.tournament.join": (watch, { tournamentId, code, label }) =>
      this.enroll(watch, tournamentId, (record, accountId) =>
        joinCEETournament(record, { accountId, code, label }, this.now(), createId)
      ),
    "cee.tournament.inviteCheck": async (watch, { tournamentId, code }) => {
      const { record } = await this.applicant(watch, tournamentId);
      const { grant } = requireCEETournamentInvite(record, code, this.now());
      const team = record.teams.find(({ id }) => id === grant.teamId);
      return { staff: grant.staff, player: grant.player, team: team?.name ?? null };
    },
    "cee.tournament.withdraw": (watch, { tournamentId }) =>
      this.enroll(watch, tournamentId, withdrawFromCEETournament),

    // ---------- 名单 ----------
    "cee.tournament.rosterAdd": async (watch, { tournamentId, entries }) => {
      const runtime = await this.managed(watch, tournamentId);
      const accounts = await this.accounts.findByQqNumbers(entries.map((row) => row.qqNumber));
      const rows = entries.map((row) => ({
        ...row,
        accountId: accounts.get(row.qqNumber) ?? null,
      }));
      return this.commitManaged(watch, runtime, (record) =>
        fillCEETournamentRoster(record, rows, createId)
      );
    },
    "cee.tournament.member": async (watch, { tournamentId, qqNumber, ...change }) => {
      const runtime = await this.managed(watch, tournamentId);
      const before = runtime.record.members;
      const accounts = qqNumber === null ? null : await this.accounts.findByQqNumbers([qqNumber]);
      const rebind =
        qqNumber === null ? null : { qqNumber, accountId: accounts!.get(qqNumber) ?? null };
      return this.commitManaged(
        watch,
        runtime,
        keepingSelf(watch, (record) => {
          // 改绑会整行保存。查号期间只看这个人的内容，改队伍时没变的人也会重建。
          if (rebind && record.members !== before) {
            const current = record.members.find((row) => row.id === change.memberId);
            const previous = before.find((row) => row.id === change.memberId);
            if (current && !isDeepStrictEqual(current, previous))
              throw new AppError("TOURNAMENT_CHANGED", "这名成员刚在别处改过，请核对后重新保存");
          }
          return changeCEETournamentMember(record, change, rebind);
        })
      );
    },
    "cee.tournament.memberRemove": (watch, { tournamentId, memberId }) =>
      this.manage(
        watch,
        tournamentId,
        keepingSelf(watch, (record) => removeCEETournamentMember(record, memberId))
      ),
    "cee.tournament.substitute": (watch, payload) => this.substitute(watch, payload),
    "cee.tournament.inviteCreate": async (watch, { tournamentId, count, grant }) => {
      const codes = Array.from({ length: count }, createInviteCode);
      await this.manage(watch, tournamentId, (record) =>
        createCEETournamentInvites(record, grant, codes)
      );
      return { codes };
    },
    "cee.tournament.inviteRevoke": (watch, { tournamentId, codes }) =>
      this.manage(watch, tournamentId, (record) => revokeCEETournamentInvites(record, codes)),

    // ---------- 赛事资料与赛制 ----------
    "cee.tournament.info": async (watch, { tournamentId, revision, info }) =>
      this.commitManaged(watch, await this.authorized(watch, tournamentId), (record) =>
        changeCEETournamentInfo(record, revision, info)
      ),
    "cee.tournament.rules": (watch, { tournamentId, revision, rules }) =>
      this.manage(watch, tournamentId, (record) =>
        changeCEETournamentRules(record, revision, rules)
      ),
    "cee.tournament.teams": (watch, { tournamentId, revision, teams }) =>
      this.manage(watch, tournamentId, (record) =>
        changeCEETournamentTeams(record, revision, teams, createId)
      ),
    "cee.tournament.stages": (watch, { tournamentId, revision, stages, force }) =>
      this.manage(watch, tournamentId, (record) =>
        changeCEETournamentStages(record, revision, stages, authorityOf(watch, force))
      ),
    "cee.tournament.lock": (watch, { tournamentId, revision, locked }) =>
      this.manage(watch, tournamentId, (record) =>
        lockCEETournament(record, revision, locked, this.now())
      ),

    // ---------- 抽签与排对阵 ----------
    "cee.tournament.drawPlan": (watch, { tournamentId, live, ...spot }) =>
      this.manage(watch, tournamentId, (record) =>
        planCEETournamentDraw(record, spot, live, this.now())
      ),
    "cee.tournament.drawNow": (watch, { tournamentId, ...spot }) =>
      this.manage(watch, tournamentId, (record) =>
        drawCEETournamentNow(record, spot, this.now(), this.draw)
      ),
    "cee.tournament.drawReveal": (watch, { tournamentId, revealed, ...spot }) =>
      this.manage(watch, tournamentId, (record) =>
        revealCEETournamentDraw(record, spot, revealed, this.now(), this.draw)
      ),
    "cee.tournament.drawPlace": (watch, { tournamentId, groups, ...spot }) =>
      this.manage(watch, tournamentId, (record) =>
        placeCEETournamentRound(record, spot, groups, this.now())
      ),
    "cee.tournament.drawVoid": (watch, { tournamentId, force, ...spot }) =>
      this.manage(watch, tournamentId, (record) => {
        const authority = authorityOf(watch, force);
        if (authority === "manager")
          throw new AppError("FORBIDDEN", "抽过的签只有 BakaGame 管理员可以作废");
        return voidCEETournamentRound(record, spot, authority);
      }),

    // ---------- 安排对局 ----------
    "cee.tournament.matchCreate": async (watch, { tournamentId, matches }) => {
      const runtime = await this.managed(watch, tournamentId);
      // 预排与正式场可以混排，回执按提交顺序逐一对应。
      const matchIds: string[] = [];
      this.commitManaged(watch, runtime, (record) =>
        arrangeCEETournamentMatches(record, matches, this.now(), () => {
          const id = createId();
          matchIds.push(id);
          return id;
        })
      );
      return { matchIds };
    },
    "cee.tournament.matchUpdate": (watch, { tournamentId, matchId, match }) =>
      this.manage(watch, tournamentId, (record) =>
        rearrangeCEETournamentMatch(record, matchId, match, this.now())
      ),
    "cee.tournament.matchCrew": (watch, { tournamentId, matchId, crew }) =>
      this.manage(watch, tournamentId, (record) => assignCEETournamentCrew(record, matchId, crew)),
    "cee.tournament.matchRemove": (watch, { tournamentId, matchId, force }) =>
      this.manage(watch, tournamentId, (record) =>
        removeCEETournamentMatch(record, matchId, authorityOf(watch, force))
      ),
    "cee.tournament.matchExtend": (watch, { tournamentId, matchId, endAt }) =>
      this.manage(watch, tournamentId, (record) =>
        extendCEETournamentMatch(record, matchId, endAt)
      ),
    "cee.tournament.matchAward": async (watch, { tournamentId, matchId, force, ...award }) => {
      const runtime = await this.managed(watch, tournamentId);
      // 比分照当时打到的记，所以先把日志读回来。
      await this.engine.loadMatch(runtime, requireCEETournamentMatch(runtime.record, matchId));
      this.requireManager(watch, runtime);
      const by = signerOf(watch, runtime);
      this.engine.matches.award(runtime, matchId, award, by, authorityOf(watch, force));
      return {};
    },

    // ---------- 立刻捡钱 ----------
    "cee.tournament.pickem": (watch, { tournamentId, revision, pickem }) =>
      this.manage(watch, tournamentId, (record) =>
        changeCEETournamentPickem(record, revision, pickem, this.now(), createId)
      ),
    "cee.tournament.stars": (watch, { tournamentId, revision, stars }) =>
      this.manage(watch, tournamentId, (record) =>
        changeCEETournamentStars(record, revision, stars)
      ),
    "cee.tournament.predictionCreate": (watch, { tournamentId, specs }) =>
      this.manage(watch, tournamentId, (record) =>
        createCEETournamentPredictions(record, specs, this.now(), createId)
      ),
    "cee.tournament.predictionClose": (watch, { tournamentId, predictionId }) =>
      this.manage(watch, tournamentId, (record) =>
        closeCEETournamentPrediction(record, predictionId, this.now())
      ),
    "cee.tournament.predictionAnswer": (watch, { tournamentId, predictionId, answer }) =>
      this.manage(watch, tournamentId, (record) =>
        answerCEETournamentPrediction(record, predictionId, answer, this.now())
      ),
    "cee.tournament.predictionRemove": async (watch, { tournamentId, predictionId }) => {
      const runtime = await this.managed(watch, tournamentId);
      return this.commitManaged(watch, runtime, (record) =>
        removeCEETournamentPrediction(record, predictionStatsOf(runtime), predictionId)
      );
    },
    "cee.tournament.bet": (watch, { tournamentId, ...bet }) =>
      this.gamble(watch, tournamentId, (wallet, market, record) => {
        const state = market.entries.get(bet.predictionId);
        const gambler = ceeTournamentGamblerOf(record, ceeTournamentVisitorOf(watch));
        const allowed = state ? limitCEETournamentPrediction(record, state, gambler) : null;
        return betCEETournament(market, wallet, bet, allowed);
      }),
    "cee.tournament.pick": (watch, { tournamentId, predictionId, picks }) =>
      this.gamble(watch, tournamentId, (wallet, market) =>
        pickCEETournament(market, wallet, predictionId, picks)
      ),
    "cee.tournament.claim": (watch, { tournamentId }) =>
      this.gamble(watch, tournamentId, (wallet, _market, record) => {
        const phase = ceeTournamentPhaseOf(record, this.now());
        if (phase === "upcoming")
          throw new AppError("TOURNAMENT_NOT_STARTED", "开赛之后才有钱可捡");
        if (phase === "finished")
          throw new AppError("TOURNAMENT_FINISHED", "赛事已经结束，没有钱可捡了");
        return claimCEETournament(wallet, this.now());
      }),

    // ---------- 练习房 ----------
    "cee.tournament.practiceTemplate": async (watch, { tournamentId, source }) => {
      this.requireViewQuota(watch);
      const { record } = await this.practiceParent(watch, tournamentId);
      return { setup: ceeTournamentPracticeSetupOf(record, source) };
    },
    "cee.tournament.practiceCreate": async (watch, { tournamentId, source }) => {
      const parent = await this.practiceParent(watch, tournamentId);
      const { name } = requireIdentity(watch);
      const { record } = parent;
      const visitor = ceeTournamentVisitorOf(watch);
      const label = ceeTournamentMemberOf(record, visitor)?.label ?? name;
      return { matchId: this.engine.createPractice(parent, requireAccount(watch), label, source) };
    },
    "cee.tournament.practiceClose": async (watch, target) => {
      const room = await this.managedPractice(watch, target);
      this.engine.closePractice(room);
      return {};
    },
    "cee.tournament.practiceRestart": async (watch, target) => {
      const room = await this.managedPractice(watch, target);
      room.restart();
      return {};
    },
    "cee.tournament.practiceRole": async (watch, { matchId, role }) => {
      const room = await this.currentPractice(watch, matchId);
      room.switchRole(ceeTournamentVisitorOf(watch), role);
      return {};
    },
    "cee.tournament.practiceSeat": async (watch, payload) => {
      const room = await this.currentPractice(watch, payload.matchId);
      room.seat(watch, payload);
      return {};
    },

    // ---------- 对局里 ----------
    "cee.tournament.matchOpen": (watch, payload) => this.openMatch(watch, payload),
    "cee.tournament.matchRole": async (watch, { matchId, role: choice }) => {
      const { runtime, match, role } = this.seatOf(watch);
      const page = watch.match;
      if (!page || match.id !== matchId)
        throw new AppError("MATCH_CHANGED", "对局已经切换，请重新选择身份");
      if (!role.staffRole || !role.memberId || page.practice)
        throw new AppError("FORBIDDEN", "只有兼任本场裁判和导播的管理员可以切换身份");
      if (match.result) throw new AppError("INVALID_PHASE", "这场对局已经结束");
      const state = ceeTournamentMatchState(runtime, matchId);
      if (choice === "referee") state.officials.join(page, role.memberId);
      else {
        if (
          role.staffRole === "referee" &&
          (state.picking || (state.motion?.authorId === role.memberId && !state.motion.ended))
        )
          throw new AppError("INVALID_PHASE", "请等开题完成，或先撤回你提出的裁决");
        state.officials.direct(page, role.memberId);
      }
      this.engine.ctx.changed(runtime, matchId);
      return {};
    },
    "cee.tournament.chat": async (watch, payload) => {
      const { runtime, match, role } = this.seatOf(watch);
      if (role.seatId && !runtime.practice)
        requireCEEClientAdmission(watch.connection, "tournament");
      const scene = ceeTournamentSceneOf(this.engine.ctx, runtime, match.id);
      sendCEETournamentChat(scene, role, payload);
      this.engine.publisher.match(runtime, match.id);
      return {};
    },
    "cee.tournament.matchClose": async (watch) => {
      this.engine.ctx.presence.take(watch, "match");
      this.leaveMatch(watch);
      this.engine.publisher.dropMatch(watch);
      return {};
    },
    "cee.tournament.matchStats": async (watch, payload) => {
      const { runtime, match } = await this.finishedMatch(watch, payload);
      const stats = publishedStatsOf(runtime).get(match.id);
      return { stats: stats ? packCEETournamentStats(stats) : null };
    },
    "cee.tournament.matchLog": async (watch, payload) =>
      (await this.openReplay(watch, payload)).log,
    "cee.tournament.matchQuestion": async (watch, { number, ...payload }) => {
      const question = (await this.openReplay(watch, payload)).questions.get(number);
      if (!question) throw new AppError("QUESTION_NOT_FOUND", "这场对局没有这一题");
      return question;
    },
    "cee.tournament.ruling": async (watch, { ruling }) => {
      const { runtime, match, refereeId, motions, officiated } = this.refereeSeat(watch);
      const pending = await motions.propose(runtime, match.id, refereeId, ruling, officiated);
      return { pending };
    },
    "cee.tournament.motionVote": async (watch, vote) => {
      const { runtime, match, refereeId, motions, officiated } = this.refereeSeat(watch);
      await motions.vote(runtime, match.id, refereeId, vote);
      officiated();
      return {};
    },
    "cee.tournament.motionWithdraw": async (watch, { motionId }) => {
      const { runtime, match, refereeId, motions } = this.refereeSeat(watch);
      motions.withdraw(runtime, match.id, refereeId, motionId);
      return {};
    },
    "cee.tournament.xray": async (watch, { on }) => {
      const { runtime, match, role, matches } = this.seatOf(watch);
      if (!role.director && !role.manage)
        throw new AppError("FORBIDDEN", "只有这场对局的导播可以开关 X 光");
      matches.xray(runtime, match.id, on, signerOf(watch, runtime));
      return {};
    },
    "cee.tournament.guess": async (watch, payload) => {
      const { runtime, match, seatId, matches } = this.playerSeat(watch);
      await matches.guess(runtime, match.id, seatId, payload);
      return {};
    },

    // ---------- 资料检索 ----------
    "cee.tournament.characterSearch": async (watch, payload) => {
      this.requireSearching(watch);
      return runCEEDataCommand(this.data, "cee.character.search", payload);
    },
    "cee.tournament.subjectSearch": async (watch, payload) => {
      if (
        !this.isOrganizing(watch) ||
        (watch.match?.practice && this.seatOf(watch).role.seatId !== null)
      )
        this.requireSubjectSearch(watch);
      return runCEEDataCommand(this.data, "cee.subject.search", payload);
    },
    "cee.tournament.subjectCharacters": async (watch, payload) => {
      this.requireSubjectSearch(watch);
      return runCEEDataCommand(this.data, "cee.subject.characters", payload);
    },
    "cee.tournament.subjectLookup": async (watch, payload) => {
      if (watch.tournamentId === null) throw new AppError("TOURNAMENT_NOT_OPEN", "请先打开赛事");
      return runCEEDataCommand(this.data, "cee.subject.lookup", payload);
    },
    "cee.tournament.directoryImport": async (watch, payload) => {
      if (!this.isOrganizing(watch)) throw new AppError("FORBIDDEN", "只有赛事管理员可以同步目录");
      return runCEEDataCommand(this.data, "cee.directory.import", payload);
    },
    // 观众看作答记录与答案也要取图；在赛事主页里看回放的人没有进到哪一场。
    "cee.tournament.characterImage": async (watch, payload) => {
      if (watch.match === null && watch.tournamentId === null)
        throw new AppError("TOURNAMENT_NOT_OPEN", "请先打开赛事");
      return runCEEDataCommand(this.data, "cee.character.image", payload);
    },
  };

  // ==================== 赛事命令 ====================

  private async create(
    watch: CEETournamentWatch,
    { info }: CEETournamentPayload<"cee.tournament.create">
  ): Promise<CEETournamentResponse<"cee.tournament.create">> {
    const accountId = requireAccount(watch);
    if (this.creating.has(accountId)) throw new AppError("ACTION_PENDING", "上一个赛事还在创建");
    this.creating.add(accountId);
    try {
      await this.identify(watch, 0);
      const { admin, builder, name } = requireIdentity(watch);
      if (!admin && !builder) throw new AppError("FORBIDDEN", "有「共建者」徽章的用户才能创建赛事");
      await this.engine.ready();
      // 开打过的赛事创建者自己删不了，不算在内，否则办得多的人迟早再也建不了。
      const idle = [...this.engine.ctx.runtimes.values()].filter(
        ({ record }) => record.ownerAccountId === accountId && !isCEETournamentStarted(record)
      );
      if (idle.length >= CEE_TOURNAMENT_LIMITS.owned)
        throw new AppError(
          "TOURNAMENT_FULL",
          `还没开打的赛事最多同时留 ${CEE_TOURNAMENT_LIMITS.owned} 个，请先删掉用不上的`
        );
      const { id } = await this.engine.create({
        id: createTournamentId(),
        ownerAccountId: accountId,
        ownerName: name,
        official: admin,
        info,
      });
      return { tournamentId: id };
    } finally {
      this.creating.delete(accountId);
    }
  }

  /** 报名的人。查邀请码与兑换共用这一份次数，不能借查询去试码。 */
  private async applicant(
    watch: CEETournamentWatch,
    tournamentId: string
  ): Promise<CEETournamentRuntime> {
    if (!this.applications.allow(requireAccount(watch), this.now())) throw tooFrequent();
    return exceptChronicle(await this.acquire(watch, tournamentId));
  }
  private async enroll(
    watch: CEETournamentWatch,
    tournamentId: string,
    change: (record: CEETournamentRecord, accountId: string) => CEETournamentRecord
  ): Promise<Done> {
    const runtime = await this.applicant(watch, tournamentId);
    const accountId = requireAccount(watch);
    // 主办方已经按 QQ 号填过他的，先对上，不再多报一份。
    this.link(watch, runtime);
    this.engine.commit(runtime, (record) => change(record, accountId));
    return {};
  }
  /** 改自己钱包的共同写法。本人马上看到新的余额，别人那里的彩池合并着推。 */
  private async gamble(
    watch: CEETournamentWatch,
    tournamentId: string,
    change: (
      wallet: CEETournamentWallet,
      market: CEETournamentMarket,
      record: CEETournamentRecord
    ) => CEETournamentWallet
  ): Promise<Done> {
    const accountId = requireAccount(watch);
    if (!this.purses.allow(accountId, this.now())) throw tooFrequent();
    const runtime = await this.acquire(watch, tournamentId);
    const { name } = requireIdentity(watch);
    const { record, wallets } = runtime;
    if (!accessCEETournament(record, ceeTournamentVisitorOf(watch)).open)
      throw new AppError("FORBIDDEN", "这个赛事只对名单上的人公开");
    const market = openCEETournamentMarket(record, predictionStatsOf(runtime), wallets, this.now());
    const wallet = wallets.get(accountId) ?? blankCEETournamentWallet(name);
    this.engine.saveWallet(runtime, accountId, { ...change(wallet, market, record), name });
    if (watch.tournamentId === tournamentId) this.engine.publisher.panel(runtime, watch);
    return {};
  }
  private async substitute(
    watch: CEETournamentWatch,
    {
      tournamentId,
      matchId,
      originalId,
      replacement,
      keepPredictions = false,
    }: CEETournamentPayload<"cee.tournament.substitute">
  ): Promise<Done> {
    const runtime = await this.managed(watch, tournamentId);
    const before = runtime.record;
    const match = requireCEETournamentMatch(before, matchId);
    if (!replacement)
      return this.commitManaged(watch, runtime, (record) =>
        substituteCEETournamentMember(
          record,
          matchId,
          originalId,
          null,
          this.now(),
          keepPredictions
        )
      );
    const member =
      "memberId" in replacement
        ? before.members.find((row) => row.id === replacement.memberId)
        : undefined;
    const qqNumber = "qqNumber" in replacement ? replacement.qqNumber : (member?.qqNumber ?? null);
    const accountId =
      member?.accountId ??
      (qqNumber && (await this.accounts.findByQqNumbers([qqNumber])).get(qqNumber));
    const account = accountId && (await this.accounts.identify(accountId));
    if (!accountId || !account || (qqNumber !== null && account.qqNumber !== qqNumber))
      throw new AppError("MEMBER_NOT_FOUND", "没有找到可出场的站内账号");
    const label = ("label" in replacement && replacement.label) || account.name;
    return this.commitManaged(watch, runtime, (record) => {
      if (requireCEETournamentMatch(record, matchId) !== match || record.members !== before.members)
        throw new AppError("INVALID_LINEUP", "对局或名单已经变化，请重新选择替补");
      const registered = registerCEETournamentSubstitute(
        record,
        { accountId, qqNumber, label },
        createId
      );
      return substituteCEETournamentMember(
        registered.record,
        matchId,
        originalId,
        registered.memberId,
        this.now(),
        keepPredictions
      );
    });
  }

  /** 管理类命令的共同写法：核对身份、改记录、推送。 */
  private async manage(
    watch: CEETournamentWatch,
    tournamentId: string,
    change: (record: CEETournamentRecord) => CEETournamentRecord
  ): Promise<Done> {
    return this.commitManaged(watch, await this.managed(watch, tournamentId), change);
  }
  private async managed(
    watch: CEETournamentWatch,
    tournamentId: string
  ): Promise<CEETournamentRuntime> {
    return exceptChronicle(await this.authorized(watch, tournamentId));
  }
  /** 能管理的人；往届记录也放行，它只有赛事信息可改。 */
  private async authorized(
    watch: CEETournamentWatch,
    tournamentId: string
  ): Promise<CEETournamentRuntime> {
    requireAccount(watch);
    await this.identify(watch, IDENTITY_MAX_AGE_MS);
    const runtime = await this.acquire(watch, tournamentId);
    this.requireManager(watch, runtime);
    return runtime;
  }
  /** 查账号、读日志期间，赛事可能已删除，发起人也可能已被撤下。 */
  private requireManager(watch: CEETournamentWatch, runtime: CEETournamentRuntime): void {
    requireCEETournamentAlive(this.engine.ctx, runtime);
    if (accessCEETournament(runtime.record, ceeTournamentVisitorOf(watch)).manage) return;
    // 刚查到身份没了的，开着的页面也跟着收起管理入口。
    if (this.openedBy(watch) === runtime) this.engine.publisher.tournament(runtime, watch);
    throw new AppError("FORBIDDEN", "只有赛事管理员可以这样做");
  }
  private commitManaged(
    watch: CEETournamentWatch,
    runtime: CEETournamentRuntime,
    change: (record: CEETournamentRecord) => CEETournamentRecord
  ): Done {
    this.requireManager(watch, runtime);
    this.engine.commit(runtime, change);
    return {};
  }
  private async acquire(
    watch: CEETournamentWatch,
    tournamentId: string
  ): Promise<CEETournamentRuntime> {
    await this.identify(watch);
    return this.engine.acquire(tournamentId, () => this.requireReadQuota(watch));
  }
  private requireReadQuota({ connection }: CEETournamentWatch): void {
    if (!this.reads.allow(connection.clientIp ?? connection.id, this.now())) throw tooFrequent();
  }
  private requireViewQuota({ connection }: CEETournamentWatch): void {
    if (!this.views.allow(connection.clientIp ?? connection.id, this.now())) throw tooFrequent();
  }

  // ==================== 对局命令 ====================

  private async practiceParent(watch: CEETournamentWatch, tournamentId: string) {
    await this.identify(watch, 0);
    requireIdentity(watch);
    const parent = exceptChronicle(await this.acquire(watch, tournamentId));
    const { record } = parent;
    if (
      !canCreateCEETournamentPractice(
        record,
        accessCEETournament(record, ceeTournamentVisitorOf(watch))
      )
    )
      throw new AppError("FORBIDDEN", "只有赛事管理员、裁判、正式选手和已安排的替补可以开训练房");
    return parent;
  }

  private async currentPractice(watch: CEETournamentWatch, matchId: string) {
    const open = watch.match;
    await this.identify(watch, 0);
    requireIdentity(watch);
    if (!open?.practice || open !== watch.match || open.matchId !== matchId)
      throw new AppError("MATCH_NOT_OPEN", "请先进入这间训练房");
    return this.requirePractice(watch, open);
  }

  private requirePractice(
    watch: CEETournamentWatch,
    { tournamentId, matchId }: CEETournamentPayload<"cee.tournament.matchOpen">
  ): CEETournamentPracticeRoom {
    const room = this.engine.practice(tournamentId, matchId);
    if (!room?.canView(ceeTournamentVisitorOf(watch)))
      throw new AppError("MATCH_NOT_FOUND", "对局不存在，或者你没有观看权限");
    return room;
  }

  private async managedPractice(
    watch: CEETournamentWatch,
    target: CEETournamentPayload<"cee.tournament.practiceClose">
  ): Promise<CEETournamentPracticeRoom> {
    await this.identify(watch, 0);
    requireIdentity(watch);
    const room = this.requirePractice(watch, target);
    if (!room.canManage(ceeTournamentVisitorOf(watch)))
      throw new AppError("FORBIDDEN", "只有开房的人、管理员或裁判可以管理训练房");
    return room;
  }

  private async openMatch(
    watch: CEETournamentWatch,
    { tournamentId, matchId }: CEETournamentPayload<"cee.tournament.matchOpen">
  ): Promise<Done> {
    this.requireViewQuota(watch);
    const { matches, publisher, ctx } = this.engine;
    const isCurrent = ctx.presence.take(watch, "match");
    if (this.engine.practice(tournamentId, matchId)) {
      await this.identify(watch, 0);
      if (!isCurrent()) return {};
      const room = this.requirePractice(watch, { tournamentId, matchId });
      requireIdentity(watch);
      if (watch.match?.matchId !== matchId) this.leaveMatch(watch);
      watch.match = { tournamentId, matchId, practice: true };
      publisher.restart(watch, "match");
      room.identify(watch);
      room.sync();
      return {};
    }
    await this.identify(watch, IDENTITY_MAX_AGE_MS);
    const runtime = await this.acquire(watch, tournamentId);
    if (!isCurrent()) return {};
    if (runtime.record.matches.some(({ id }) => id === matchId)) this.link(watch, runtime);
    const match = this.requireViewable(watch, runtime, matchId);
    if (matches.isStored(runtime, match)) {
      this.requireReadQuota(watch);
      await this.engine.loadMatch(runtime, match);
      if (!isCurrent()) return {};
      // 读日志的这段时间里，名单与公开范围可能改过。
      this.requireViewable(watch, runtime, matchId);
    }
    if (watch.match?.matchId !== matchId) this.leaveMatch(watch);
    watch.match ??= { tournamentId, matchId, practice: false };
    publisher.restart(watch, "match");
    const { officials } = ceeTournamentMatchState(runtime, matchId);
    officials.identify(watch);
    const member = ceeTournamentMemberOf(
      officials.roster(runtime.record),
      ceeTournamentVisitorOf(watch)
    );
    if (member) matches.joined(runtime, matchId, member.id);
    else publisher.match(runtime, matchId, watch);
    return {};
  }
  /** 各选手的数据与回放都要等出了赛果；能看赛况的人都能看。 */
  private async finishedMatch(
    watch: CEETournamentWatch,
    { tournamentId, matchId }: CEETournamentPayload<"cee.tournament.matchLog">
  ) {
    this.requireViewQuota(watch);
    const practice = this.engine.practice(tournamentId, matchId);
    if (practice) await this.identify(watch, 0);
    const runtime = practice
      ? this.requirePractice(watch, { tournamentId, matchId }).runtime
      : await this.acquire(watch, tournamentId);
    if (practice) requireIdentity(watch);
    const match = practice
      ? requireCEETournamentMatch(runtime.record, matchId)
      : this.requireViewable(watch, runtime, matchId);
    if (!match.result) throw new AppError("MATCH_NOT_FINISHED", "这场还没打完，打完才能看");
    return { runtime, match };
  }
  private async openReplay(
    watch: CEETournamentWatch,
    payload: CEETournamentPayload<"cee.tournament.matchLog">
  ): Promise<CEETournamentReplay> {
    const { runtime, match } = await this.finishedMatch(watch, payload);
    if (!match.frozen || (runtime.practice && !runtime.matches.get(match.id)?.play))
      throw new AppError("MATCH_NOT_PLAYED", "这场没有开打，没有可看的回放");
    const checkRoom = () => {
      if (!runtime.practice) {
        this.requireViewable(watch, runtime, match.id);
        return;
      }
      if (this.requirePractice(watch, payload).runtime !== runtime)
        throw new AppError("MATCH_CHANGED", "训练房已经从头再来");
    };
    checkRoom();
    const replay = await (runtime.practice?.replays ?? this.replays).open(runtime, match, () =>
      this.requireReadQuota(watch)
    );
    checkRoom();
    return replay;
  }
  /** 没权限看与不存在同一个回应，免得拿编号试出有没有这一场。 */
  private requireViewable(
    watch: CEETournamentWatch,
    runtime: CEETournamentRuntime,
    matchId: string
  ): CEETournamentMatchRecord {
    const { record } = runtime;
    const match = record.matches.find(({ id }) => id === matchId);
    if (
      !match ||
      this.engine.ctx.runtimes.get(record.id) !== runtime ||
      !accessCEETournament(record, ceeTournamentVisitorOf(watch)).open
    )
      throw new AppError("MATCH_NOT_FOUND", "对局不存在，或者你没有观看权限");
    return match;
  }

  private seatOf(watch: CEETournamentWatch): Seat {
    const { match: open } = watch;
    const runtime =
      open &&
      (open.practice
        ? this.requirePractice(watch, open).runtime
        : this.engine.ctx.runtimes.get(open.tournamentId));
    if (!open || !runtime) throw new AppError("MATCH_NOT_OPEN", "请先进入一场对局");
    const { record } = runtime;
    const match = requireCEETournamentMatch(record, open.matchId);
    const visitor = ceeTournamentVisitorOf(watch);
    const { officials } = ceeTournamentMatchState(runtime, match.id);
    const role = officials.roleOf(
      open,
      ceeTournamentMatchRoleOf(
        runtime.practice ? record : officials.roster(record),
        match,
        runtime.practice?.matchVisitor(visitor) ?? visitor
      )
    );
    const { matches, motions } = runtime.practice ?? this.engine;
    return { runtime, match, role, matches, motions };
  }
  private refereeSeat(
    watch: CEETournamentWatch
  ): Seat & { readonly refereeId: string; readonly officiated: () => boolean } {
    const seat = this.seatOf(watch);
    const { memberId, referee } = seat.role;
    if (!referee || memberId === null)
      throw new AppError("FORBIDDEN", "只有这场对局的裁判可以这样做");
    const page = watch.match;
    const { runtime, match, role } = seat;
    const officiated = () => {
      if (!page || watch.match !== page) return false;
      if (page.practice || !role.manage) return true;
      const { ctx } = this.engine;
      if (
        ctx.runtimes.get(runtime.record.id) !== runtime ||
        !runtime.record.matches.some(({ id }) => id === match.id)
      )
        return false;
      // 查题或表决返回时，同一账号的这个页面可能已改为只做导播。
      const current = this.seatOf(watch).role;
      if (!current.referee || current.memberId !== memberId) return false;
      const { officials } = ceeTournamentMatchState(runtime, match.id);
      if (officials.join(page, memberId)) ctx.changed(runtime, match.id);
      return true;
    };
    return { ...seat, refereeId: memberId, officiated };
  }
  /** 选手在正式对局里作答要用官方客户端。 */
  private playerSeat(watch: CEETournamentWatch): Seat & { readonly seatId: string } {
    const seat = this.seatOf(watch);
    const { seatId } = seat.role;
    if (seatId === null) throw new AppError("FORBIDDEN", "只有这场对局的选手可以这样做");
    if (!seat.runtime.practice) requireCEEClientAdmission(watch.connection, "tournament");
    return { ...seat, seatId };
  }
  /** 这条连接正开着的赛事。 */
  private openedBy({ tournamentId }: CEETournamentWatch): CEETournamentRuntime | undefined {
    return tournamentId === null ? undefined : this.engine.ctx.runtimes.get(tournamentId);
  }
  /** 正开着自己能管的赛事：定题目范围要找作品、同步目录，与有没有对局在打无关。 */
  private isOrganizing(watch: CEETournamentWatch): boolean {
    const runtime = this.openedBy(watch);
    return (
      runtime !== undefined &&
      accessCEETournament(runtime.record, ceeTournamentVisitorOf(watch)).manage
    );
  }
  /**
   * 检索只给此刻轮到作答的选手（淘汰的、答完的、暂停中的都不放行），以及要自己选角色出题的裁判。
   * 返回能不能按作品找：选手看这一场的规则，裁判总是可以。
   */
  private requireSearching(watch: CEETournamentWatch): boolean {
    const { runtime, match, role } = this.seatOf(watch);
    if (role.referee && isCEETournamentRefereePicking({ record: runtime.record, match }))
      return true;
    const { seatId } = this.playerSeat(watch);
    const { play } = ceeTournamentMatchState(runtime, match.id);
    if (!play) throw new AppError("INVALID_PHASE", "现在没有进行中的题目");
    requireCEETournamentGuess(play, seatId);
    return play.room.settings.subjectSearch;
  }
  /** 按作品找角色还要看这一场的规则开没开，不能只靠界面藏起入口。 */
  private requireSubjectSearch(watch: CEETournamentWatch): void {
    if (!this.requireSearching(watch))
      throw new AppError("SUBJECT_SEARCH_DISABLED", "这场对局关闭了作品搜索");
  }
}

// ==================== 工具 ====================

const startTimer: CEETournamentTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  timer.unref();
  return () => clearTimeout(timer);
};
/** 事件与裁定里记下的是名单上的称呼；站点管理员不一定在名单上，用他的昵称。 */
const signerOf = (watch: CEETournamentWatch, { record }: CEETournamentRuntime): string[] => {
  const member = ceeTournamentMemberOf(record, ceeTournamentVisitorOf(watch));
  return [member?.label ?? watch.account?.name ?? "BakaGame 管理员"];
};
const tooFrequent = () => new AppError("RATE_LIMITED", "操作太频繁，请稍后再试");

function requireAccount(watch: CEETournamentWatch): string {
  const { accountId } = ceeTournamentVisitorOf(watch);
  if (accountId === null) throw new AppError("LOGIN_REQUIRED", "请先登录");
  return accountId;
}
/** 站点管理员可以越过锁定强行改；没带确认的，先告诉他会作废什么。 */
const authorityOf = (watch: CEETournamentWatch, force = false): CEETournamentAuthority =>
  !ceeTournamentVisitorOf(watch).admin ? "manager" : force ? "forced" : "admin";
/** 查到了的账号资料；账号库一时连不上时请他稍后再来。 */
function requireIdentity(watch: CEETournamentWatch): CEETournamentAccount {
  requireAccount(watch);
  if (!watch.account)
    throw new AppError("TOURNAMENT_UNAVAILABLE", "暂时查不到账号资料，请稍后再试");
  return watch.account;
}
/** 往届赛事的记录只有赛事信息能改，报名、名单、赛制与对局一律不动。 */
function exceptChronicle(runtime: CEETournamentRuntime): CEETournamentRuntime {
  if (runtime.record.chronicle)
    throw new AppError("TOURNAMENT_CHRONICLE", "这是往届赛事的记录，只能改赛事信息");
  return runtime;
}
/** 改名单的人自己还得是管理员：手滑撤掉自己就再也进不来，只能等别人加回去。 */
const keepingSelf =
  (watch: CEETournamentWatch, change: (record: CEETournamentRecord) => CEETournamentRecord) =>
  (record: CEETournamentRecord): CEETournamentRecord => {
    const next = change(record);
    if (!accessCEETournament(next, ceeTournamentVisitorOf(watch)).manage)
      throw new AppError("FORBIDDEN", "不能撤掉自己的管理员身份，请让创建者或别的管理员来改");
    return next;
  };
