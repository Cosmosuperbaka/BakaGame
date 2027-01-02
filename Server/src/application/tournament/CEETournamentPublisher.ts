// ==================== 赛事：状态推送 ====================
// 每次推送都重新判定身份：被移出名单、或赛事改为仅成员可见之后，已经开着的对局立刻收到 null。
// 看到的内容相同的人共用同一个视图对象：差量同步按对象身份缓存，一次推送只算一遍。
import type { ConnectionRecord } from "../../shared/Index";
import { predictionStatsOf } from "./CEETournamentRatings";
import {
  CEE_TOURNAMENT_LOBBY_EVENT,
  CEE_TOURNAMENT_MATCH_EVENT,
  CEE_TOURNAMENT_PREDICTIONS_EVENT,
  CEE_TOURNAMENT_SELF_EVENT,
  CEE_TOURNAMENT_STATE_EVENT,
  CEE_TOURNAMENT_STATS_EVENT,
  CEE_TOURNAMENT_WALLET_EVENT,
  packCEETournamentTotals,
  type CEETournamentListEntry,
  type CEETournamentLobbyView,
  type CEETournamentMatchView,
  type CEETournamentPracticeEntry,
  type CEETournamentSelfView,
  type CEETournamentStatsView,
  type CEETournamentView,
  type CEETournamentWalletView,
} from "../../shared/CEETournament";
import { isCEETournamentApplying } from "../../domain/tournament/CEETournamentRecord";
import {
  openCEETournamentMarket,
  rankCEETournamentPurses,
} from "../../domain/tournament/CEETournamentWallets";
import { createEvent } from "../../transport/Packets";
import {
  accessCEETournament,
  ceeTournamentDutiesOf,
  ceeTournamentMatchRoleOf,
  ceeTournamentMemberOf,
} from "./CEETournamentAccess";
import { ceeClientIssue } from "../CEEClientAdmission";
import {
  ceeTournamentCardOf,
  ceeTournamentListEntry,
  ceeTournamentPlayingOf,
} from "./CEETournamentListing";
import { ceeTournamentMatchScope, ceeTournamentMatchView } from "./CEETournamentMatchView";
import {
  ceeTournamentPredictionsView,
  ceeTournamentWalletView,
} from "./CEETournamentPredictionViews";
import { ceeTournamentVisitorOf, type CEETournamentWatch } from "./CEETournamentPresence";
import {
  ceeTournamentSceneOf,
  ceeTournamentStatsOf,
  countedCEETournamentStats,
  type CEETournamentContext,
  type CEETournamentRuntime,
} from "./CEETournamentRuntime";
import { ceeTournamentSelfView, ceeTournamentView } from "./CEETournamentViews";

/** 大厅、赛事页与对局各收哪几条推送。 */
const CHANNELS = {
  lobby: [CEE_TOURNAMENT_LOBBY_EVENT],
  tournament: [
    CEE_TOURNAMENT_STATE_EVENT,
    CEE_TOURNAMENT_SELF_EVENT,
    CEE_TOURNAMENT_STATS_EVENT,
    CEE_TOURNAMENT_PREDICTIONS_EVENT,
    CEE_TOURNAMENT_WALLET_EVENT,
  ],
  match: [CEE_TOURNAMENT_MATCH_EVENT],
} as const;
const push = (connection: ConnectionRecord, event: string, view: unknown) =>
  connection.send(createEvent(event, view));
/** 取这一档已经算好的视图，没有就算一份。 */
const shared = <V>(views: Map<string, V>, key: string, build: () => V): V => {
  const view = views.get(key) ?? build();
  views.set(key, view);
  return view;
};

const PHASE_ORDER: Record<CEETournamentListEntry["phase"], number> = {
  running: 0,
  upcoming: 1,
  finished: 2,
};

export class CEETournamentPublisher {
  constructor(
    private readonly ctx: Pick<CEETournamentContext, "presence" | "runtimes" | "journal" | "now">,
    private readonly practices: (parent: CEETournamentRuntime) => CEETournamentPracticeEntry[]
  ) {}

  /**
   * 重新打开的那一处从整份开始，同一条连接上别处的差量接着走：
   * 开赛时大家一起点进对局，不该让赛事页也跟着各发一整份。
   */
  restart({ connection }: CEETournamentWatch, opened: keyof typeof CHANNELS): void {
    connection.resetStateSync?.(CHANNELS[opened]);
  }

  // ---------- 大厅 ----------

  /** 推大厅；给了 `only` 时只推给刚打开的那一个。 */
  lobby(only?: CEETournamentWatch): void {
    const watches = only ? [only] : this.ctx.presence.inLobby();
    if (watches.length === 0) return;
    const now = this.ctx.now();
    // 已完成的不在推送里，由页面另外翻页取。
    const active = [...this.ctx.runtimes.values()].flatMap((runtime) => {
      const card = ceeTournamentCardOf(runtime.record, now);
      if (card.phase === "finished") return [];
      const { record } = runtime;
      const applying = isCEETournamentApplying(record, now);
      return [{ record, card, state: { applying, ...ceeTournamentPlayingOf(runtime, now) } }];
    });
    active.sort(
      (left, right) =>
        PHASE_ORDER[left.card.phase] - PHASE_ORDER[right.card.phase] ||
        left.card.startAt - right.card.startAt
    );
    const views = new Map<string, CEETournamentLobbyView>();
    for (const watch of watches) {
      const { accountId } = ceeTournamentVisitorOf(watch);
      const canCreate = Boolean(watch.account?.builder || watch.account?.admin);
      const known = active.some(
        ({ record }) => ceeTournamentDutiesOf(record, { accountId }).length > 0
      );
      // 跟哪个赛事都没关系的人看到的都一样。
      const view = shared(views, known ? `account:${accountId}` : `${canCreate}`, () => ({
        canCreate,
        tournaments: active.flatMap(({ record, card, state }) => {
          const duties = ceeTournamentDutiesOf(record, { accountId });
          return card.visibility === "public" || duties.length > 0
            ? [ceeTournamentListEntry(card, duties, state)]
            : [];
        }),
      }));
      push(watch.connection, CEE_TOURNAMENT_LOBBY_EVENT, view);
    }
  }
  dropLobby(watch: CEETournamentWatch): void {
    watch.lobby = false;
    push(watch.connection, CEE_TOURNAMENT_LOBBY_EVENT, null);
  }

  // ---------- 赛事页 ----------

  /** 练习只动名单成员的个人推送，不重算整张赛程、数据与竞猜。 */
  practiceList(runtime: CEETournamentRuntime): void {
    const { record } = runtime;
    const entries = this.practices(runtime);
    for (const watch of this.ctx.presence.ofTournament(record.id)) {
      const visitor = ceeTournamentVisitorOf(watch);
      const access = accessCEETournament(record, visitor);
      if (!access.duties.some((duty) => duty !== "applicant")) continue;
      push(
        watch.connection,
        CEE_TOURNAMENT_SELF_EVENT,
        ceeTournamentSelfView(record, visitor, access, entries)
      );
    }
  }

  tournament(runtime: CEETournamentRuntime, only?: CEETournamentWatch): void {
    const { record } = runtime;
    const watches = this.ctx.presence.ofTournament(record.id);
    if (watches.length === 0) return;
    const context = {
      now: this.ctx.now(),
      // 同一账号开几个页面只算一个人；没登录的按连接算。
      online: new Set(watches.map(({ connection }) => connection.account?.userId ?? connection.id))
        .size,
      unsaved: this.ctx.journal.isFailing(record.id),
    };
    const views = new Map<string, CEETournamentView>();
    const selves = new Map<string, CEETournamentSelfView>();
    const practices = this.practices(runtime);
    for (const watch of only ? [only] : watches) {
      const visitor = ceeTournamentVisitorOf(watch);
      const access = accessCEETournament(record, visitor);
      const memberId = ceeTournamentMemberOf(record, visitor)?.id;
      const self = shared(selves, memberId ?? `${access.manage} ${visitor.admin}`, () =>
        ceeTournamentSelfView(record, visitor, access, practices)
      );
      push(watch.connection, CEE_TOURNAMENT_SELF_EVENT, self);
      const view = shared(views, `${access.manage} ${access.open}`, () =>
        ceeTournamentView(runtime, access, context)
      );
      push(watch.connection, CEE_TOURNAMENT_STATE_EVENT, view);
    }
  }
  dropTournament(watch: CEETournamentWatch): void {
    this.dropPanel(watch);
    watch.tournamentId = null;
    push(watch.connection, CEE_TOURNAMENT_STATE_EVENT, null);
    push(watch.connection, CEE_TOURNAMENT_SELF_EVENT, null);
  }

  // ---------- 数据与立刻捡钱 ----------

  /** 推给刚打开这一页的人。 */
  panel(runtime: CEETournamentRuntime, watch: CEETournamentWatch): void {
    if (watch.panel === "stats") this.stats(runtime, watch);
    if (watch.panel === "predictions") this.predictions(runtime, watch);
  }
  dropPanel(watch: CEETournamentWatch): void {
    const { connection, panel } = watch;
    watch.panel = null;
    if (panel === "stats") push(connection, CEE_TOURNAMENT_STATS_EVENT, null);
    if (panel !== "predictions") return;
    push(connection, CEE_TOURNAMENT_PREDICTIONS_EVENT, null);
    push(connection, CEE_TOURNAMENT_WALLET_EVENT, null);
  }

  private stats(runtime: CEETournamentRuntime, only?: CEETournamentWatch): void {
    const { record } = runtime;
    const watches = only ? [only] : this.ctx.presence.onPanel(record.id, "stats");
    if (watches.length === 0) return;
    const view: CEETournamentStatsView = {
      tournamentId: record.id,
      matches: countedCEETournamentStats(runtime).map(packCEETournamentTotals),
    };
    for (const watch of watches) {
      const { open } = accessCEETournament(record, ceeTournamentVisitorOf(watch));
      push(watch.connection, CEE_TOURNAMENT_STATS_EVENT, open ? view : null);
    }
  }
  /** 预测与财富榜大家看到的都一样，钱包各看各的。 */
  predictions(runtime: CEETournamentRuntime, only?: CEETournamentWatch): void {
    const { record, wallets } = runtime;
    const watches = only ? [only] : this.ctx.presence.onPanel(record.id, "predictions");
    if (watches.length === 0) return;
    const now = this.ctx.now();
    const market = openCEETournamentMarket(record, predictionStatsOf(runtime), wallets, now);
    const ranked = rankCEETournamentPurses(market, wallets);
    const view = ceeTournamentPredictionsView(record, market, ranked, now);
    const owns = new Map<string, CEETournamentWalletView>();
    for (const watch of watches) {
      const visitor = ceeTournamentVisitorOf(watch);
      const { open } = accessCEETournament(record, visitor);
      const { accountId } = visitor;
      const own =
        open && accountId !== null
          ? shared(owns, accountId, () =>
              ceeTournamentWalletView(runtime, market, ranked, { ...visitor, accountId }, now)
            )
          : null;
      push(watch.connection, CEE_TOURNAMENT_PREDICTIONS_EVENT, open ? view : null);
      push(watch.connection, CEE_TOURNAMENT_WALLET_EVENT, own);
    }
  }

  // ---------- 对局 ----------

  match(runtime: CEETournamentRuntime, matchId: string, only?: CEETournamentWatch): void {
    const { record } = runtime;
    const watches = only ? [only] : this.ctx.presence.ofMatch(matchId);
    if (watches.length === 0) return;
    const scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
    const stats = ceeTournamentStatsOf(runtime, scene.match, scene.state.play);
    const scope = ceeTournamentMatchScope(scene, stats);
    const views = new Map<string, CEETournamentMatchView>();
    for (const watch of watches) {
      const visitor = ceeTournamentVisitorOf(watch);
      const { practice } = runtime;
      if (!(practice ? practice.canView(visitor) : accessCEETournament(record, visitor).open)) {
        this.dropMatch(watch);
        continue;
      }
      const role = scene.state.officials.roleOf(
        watch.match,
        ceeTournamentMatchRoleOf(
          scene.roster,
          scene.match,
          practice?.matchVisitor(visitor) ?? visitor
        )
      );
      const practiceManage = practice?.canManage(visitor);
      const practiceSwitch = practice?.canSwitchRole(visitor) ?? false;
      const clientIssue =
        practice || role.seatId === null ? null : ceeClientIssue(watch.connection);
      // 选手、裁判、导播各有自己的队聊历史；其余同身份的观众共用一份视图。
      const own = role.seatId ?? (role.referee || role.director ? role.memberId : null);
      const key = JSON.stringify([
        own,
        clientIssue,
        role.duties,
        role.manage,
        role.staffRole,
        practiceManage,
        practiceSwitch,
      ]);
      const view = shared(views, key, () =>
        ceeTournamentMatchView(scope, { role, clientIssue, practiceManage, practiceSwitch })
      );
      push(watch.connection, CEE_TOURNAMENT_MATCH_EVENT, view);
    }
  }
  dropMatch(watch: CEETournamentWatch): void {
    watch.match = null;
    push(watch.connection, CEE_TOURNAMENT_MATCH_EVENT, null);
  }

  /**
   * 全部对局、赛事页与赛事数据；正看着的对局已经删掉的，收到 null。
   * 对局排在前面：赛事页一份就可能占满慢连接的积压水位，跟在它后面的会被丢掉。
   */
  all(runtime: CEETournamentRuntime): void {
    const { matches } = runtime.record;
    for (const { id } of matches) this.match(runtime, id);
    for (const watch of this.ctx.presence.inMatchesOf(runtime.record.id))
      if (!watch.match?.practice && !matches.some(({ id }) => id === watch.match?.matchId))
        this.dropMatch(watch);
    this.tournament(runtime);
    this.stats(runtime);
  }
}
