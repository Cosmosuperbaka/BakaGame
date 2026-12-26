// ==================== 赛事：在场 ====================
import type { CEETournamentPayload } from "../../shared/CEETournament";
import type { ConnectionRecord } from "../../shared/Index";
import { ceeTournamentLineupOf } from "../../domain/tournament/CEETournamentArrangement";
import type {
  CEETournamentMatchRecord,
  CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import { ceeClientIssue } from "../CEEClientAdmission";
import type { CEETournamentAccount, CEETournamentVisitor } from "./CEETournamentAccess";
import type { CEETournamentPracticeRoom } from "./CEETournamentPracticeRoom";

/** 一条连接正开着什么。大厅、赛事页与对局各占一处，可以同时开着：观战页签就是赛事页加对局。 */
export interface CEETournamentWatch {
  readonly connection: ConnectionRecord;
  /** 查到的账号身份；没登录、还没查到、或账号已经不能用了为 null。 */
  account: CEETournamentAccount | null;
  /** 账号已经不在或被封禁。封禁只删登录会话，开着的连接还带着账号，查到之后按没登录的人看。 */
  gone: boolean;
  /** 上一次去查是什么时候。 */
  identifiedAt: number;
  /** 正在查的那一次，同一条连接上的命令一起等它；返回查没查到。 */
  identifying: Promise<boolean> | null;
  lobby: boolean;
  tournamentId: string | null;
  /** 赛事页之外另要的一页；赛事页一关就跟着关掉。 */
  panel: CEETournamentPanel;
  match: {
    readonly tournamentId: string;
    readonly matchId: string;
    readonly practice: boolean;
  } | null;
  /** 三处各打开或关闭过几次，见 `CEETournamentPresence.take`。 */
  readonly turns: Record<CEETournamentPlace, number>;
}
export type CEETournamentPlace = "lobby" | "tournament" | "match";
export type CEETournamentPanel = CEETournamentPayload<"cee.tournament.panel">["panel"];

export const ceeTournamentVisitorOf = ({
  connection,
  account,
  gone,
}: CEETournamentWatch): CEETournamentVisitor => ({
  accountId: gone ? null : (connection.account?.userId ?? null),
  admin: account?.admin ?? false,
});

/** 谁开着大厅、哪个赛事、哪场对局。同一账号可以有多条连接，全断开才算离场。 */
export class CEETournamentPresence {
  private readonly watches = new Map<string, CEETournamentWatch>();

  watchOf(connection: ConnectionRecord): CEETournamentWatch {
    const known = this.watches.get(connection.id);
    if (known) return known;
    const watch: CEETournamentWatch = {
      connection,
      account: null,
      gone: false,
      identifiedAt: 0,
      identifying: null,
      lobby: false,
      tournamentId: null,
      panel: null,
      match: null,
      turns: { lobby: 0, tournament: 0, match: 0 },
    };
    this.watches.set(connection.id, watch);
    return watch;
  }
  find(connectionId: string): CEETournamentWatch | undefined {
    return this.watches.get(connectionId);
  }
  remove(connectionId: string): void {
    this.watches.delete(connectionId);
  }
  /**
   * 开始打开或关闭一处。打开要先查账号、读库，返回的函数说明读完时这一次还算不算数：
   * 期间又开了别的、关掉了，或者连接已经断开，就不再打开。
   */
  take(watch: CEETournamentWatch, place: CEETournamentPlace): () => boolean {
    const turn = ++watch.turns[place];
    return () => watch.turns[place] === turn && this.watches.get(watch.connection.id) === watch;
  }

  inLobby(): CEETournamentWatch[] {
    return [...this.watches.values()].filter((watch) => watch.lobby);
  }
  ofTournament(tournamentId: string): CEETournamentWatch[] {
    return [...this.watches.values()].filter((watch) => watch.tournamentId === tournamentId);
  }
  onPanel(tournamentId: string, panel: CEETournamentPanel): CEETournamentWatch[] {
    return this.ofTournament(tournamentId).filter((watch) => watch.panel === panel);
  }
  ofMatch(matchId: string): CEETournamentWatch[] {
    return [...this.watches.values()].filter((watch) => watch.match?.matchId === matchId);
  }
  /** 正开着这个赛事任意一场对局的连接。 */
  inMatchesOf(tournamentId: string): CEETournamentWatch[] {
    return [...this.watches.values()].filter((watch) => watch.match?.tournamentId === tournamentId);
  }

  /** 到场的成员编号。正式对局的选手要用客户端打开才算到场，练习房也算网页与模拟选手。 */
  membersIn(
    record: CEETournamentRecord,
    match: CEETournamentMatchRecord,
    practice: CEETournamentPracticeRoom | null = null
  ): Set<string> {
    const watches = this.ofMatch(match.id);
    if (watches.length === 0 && !practice) return new Set();
    const accounts = new Set<string | null>();
    const clients = new Set<string | null>();
    for (const watch of watches) {
      const { accountId } = ceeTournamentVisitorOf(watch);
      accounts.add(accountId);
      if (practice || ceeClientIssue(watch.connection) === null) clients.add(accountId);
    }
    const seated = new Set(ceeTournamentLineupOf(record, match).map((seat) => seat.memberId));
    return new Set(
      record.members.flatMap(({ id, accountId }) =>
        practice?.isBot(id) ||
        (accountId !== null && (seated.has(id) ? clients : accounts).has(accountId))
          ? [id]
          : []
      )
    );
  }
}
