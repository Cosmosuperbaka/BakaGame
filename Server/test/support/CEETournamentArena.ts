// 赛事服务用例的赛场：内存版的赛事存储，加上假时钟、假题库与若干条连接。
// 所有时间推进都走 `advance`；`restart` 换一个服务接着用同一份库。
import { CEETournamentService } from "../../src/application/tournament/CEETournamentService";
import type { CEETournamentAccount } from "../../src/application/tournament/CEETournamentAccess";
import { ceeTournamentRowOf } from "../../src/application/tournament/CEETournamentListing";
import type { CEETournamentServiceOptions } from "../../src/application/tournament/CEETournamentService";
import type { CEETournamentRecord } from "../../src/domain/tournament/CEETournamentRecord";
import type { CEEDataProvider } from "../../src/infrastructure/CEEData";
import type { CEECharacterView } from "../../src/shared/CEE";
import {
  CEE_TOURNAMENT_LOBBY_EVENT,
  CEE_TOURNAMENT_MATCH_EVENT,
  CEE_TOURNAMENT_PREDICTIONS_EVENT,
  CEE_TOURNAMENT_SELF_EVENT,
  CEE_TOURNAMENT_STATE_EVENT,
  CEE_TOURNAMENT_STATS_EVENT,
  CEE_TOURNAMENT_WALLET_EVENT,
  type CEETournamentCommand,
  type CEETournamentCrew,
  type CEETournamentFlow,
  type CEETournamentInfo,
  type CEETournamentLobbyView,
  type CEETournamentMatchDraft,
  type CEETournamentMatchRules,
  type CEETournamentMatchView,
  type CEETournamentNode,
  type CEETournamentPayload,
  type CEETournamentPredictionsView,
  type CEETournamentResponse,
  type CEETournamentRosterEntry,
  type CEETournamentRuling,
  type CEETournamentScoring,
  type CEETournamentSelfView,
  type CEETournamentStage,
  type CEETournamentStatsView,
  type CEETournamentUnit,
  type CEETournamentView,
  type CEETournamentWalletView,
} from "../../src/shared/CEETournament";
import type { ClientChannelProof, ConnectionRecord, EventPacket } from "../../src/shared/Index";
import { CEETournamentDisk, CEETournamentMemoryStore } from "./CEETournamentMemoryStore";
import {
  ANY_CREW,
  matchDraft,
  nodeContest,
  tournamentCharacter,
  tournamentInfo,
  TOURNAMENT_NOW,
} from "./CEETournamentRecords";
import { seededRandom, seedsOf, stageOf } from "./CEETournamentSimulator";
import { createTestConnection } from "./Connection";

/** 三次都猜错，且不碰任何系列。 */
export const MISS = [901, 902, 903];
/** 有共建者徽章，能办赛。 */
export const ORGANIZER = "organizer";
/** BakaGame 管理员。 */
export const SITE_ADMIN = "site-admin";

/** 官方客户端的通道证明；网页连接没有它。 */
const CLIENT: ClientChannelProof = {
  clientId: "client-1",
  clientType: "desktop",
  clientVersion: "2.0.0",
  keyProtection: "hardware",
};

type Outcome<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export class ArenaClient {
  lobby: CEETournamentLobbyView | null | undefined;
  tournament: CEETournamentView | null | undefined;
  self: CEETournamentSelfView | null | undefined;
  match: CEETournamentMatchView | null | undefined;
  stats: CEETournamentStatsView | null | undefined;
  predictions: CEETournamentPredictionsView | null | undefined;
  wallet: CEETournamentWalletView | null | undefined;
  /** 收到过的全部推送原文，用来查有没有泄露。 */
  readonly frames: string[] = [];
  readonly connection: ConnectionRecord;
  constructor(
    private readonly arena: CEETournamentArena,
    readonly userId: string | undefined,
    overrides: Partial<ConnectionRecord> = {}
  ) {
    this.connection = createTestConnection(crypto.randomUUID(), {
      account: userId === undefined ? undefined : { userId, image: null },
      clientChannel: CLIENT,
      send: (packet) => this.receive(packet as EventPacket),
      ...overrides,
    });
  }
  private receive({ event, payload }: EventPacket): void {
    const text = JSON.stringify(payload);
    this.frames.push(text);
    const value = JSON.parse(text) as never;
    if (event === CEE_TOURNAMENT_LOBBY_EVENT) this.lobby = value;
    if (event === CEE_TOURNAMENT_STATE_EVENT) this.tournament = value;
    if (event === CEE_TOURNAMENT_SELF_EVENT) this.self = value;
    if (event === CEE_TOURNAMENT_MATCH_EVENT) this.match = value;
    if (event === CEE_TOURNAMENT_STATS_EVENT) this.stats = value;
    if (event === CEE_TOURNAMENT_PREDICTIONS_EVENT) this.predictions = value;
    if (event === CEE_TOURNAMENT_WALLET_EVENT) this.wallet = value;
  }
  send<K extends CEETournamentCommand>(
    type: K,
    payload: CEETournamentPayload<K>
  ): Promise<CEETournamentResponse<K>> {
    const message = { id: crypto.randomUUID(), type, payload };
    return this.arena.service.execute<K>(this.connection, message);
  }
  /** 只关心错误码时用：成功为 null。 */
  async code<K extends CEETournamentCommand>(
    type: K,
    payload: CEETournamentPayload<K>
  ): Promise<string | null> {
    const outcome = await this.attempt(type, payload);
    return outcome.ok ? null : outcome.code;
  }
  async attempt<K extends CEETournamentCommand>(
    type: K,
    payload: CEETournamentPayload<K>
  ): Promise<Outcome<CEETournamentResponse<K>>> {
    try {
      return { ok: true, value: await this.send(type, payload) };
    } catch (error) {
      const { code, message } = error as { code?: string; message: string };
      return { ok: false, code: code ?? `CRASH ${message}`, message };
    }
  }

  // ---------- 对局里的常用动作 ----------

  enter(cup: Pick<ArenaCup, "id">, matchId: string) {
    return this.send("cee.tournament.matchOpen", { tournamentId: cup.id, matchId });
  }
  /** 当前题号。 */
  get number(): number {
    return this.match?.question?.number ?? 0;
  }
  /** 本局各方得分，次序同参赛方。 */
  scores(): number[] {
    return this.match!.board.rows.map((row) => row.score);
  }
  rule(ruling: CEETournamentRuling) {
    return this.send("cee.tournament.ruling", { ruling });
  }
  ruleCode(ruling: CEETournamentRuling) {
    return this.code("cee.tournament.ruling", { ruling });
  }
  start(force = false) {
    return this.rule({ kind: "start", number: this.number + 1, force });
  }
  startCode(force = false) {
    return this.ruleCode({ kind: "start", number: this.number + 1, force });
  }
  async guess(...ids: number[]): Promise<void> {
    for (const characterId of ids)
      await this.send("cee.tournament.guess", { number: this.number, characterId });
  }
  guessCode(characterId: number, number = this.number) {
    return this.code("cee.tournament.guess", { number, characterId });
  }
  /** 对正在等表态的裁决投票；缺省是眼前这一项。 */
  vote(approve: boolean, motionId = this.match!.motion!.id) {
    return this.code("cee.tournament.motionVote", { motionId, approve });
  }
  disconnect(): void {
    this.arena.service.unregisterConnection(this.connection.id);
  }
}

export class CEETournamentArena {
  now = TOURNAMENT_NOW;
  service: CEETournamentService;
  store: CEETournamentMemoryStore;
  readonly disk = new CEETournamentDisk();
  /** 依次抽到的答案；抽完后从 801 起往后排。 */
  answers: number[] = [];
  /** 记下的警告与错误。没有取走的会让用例失败，免得悄悄出错。 */
  private logged: string[] = [];
  readonly contexts: unknown[] = [];
  readonly data: CEEDataProvider;
  /** 站内身份；没写的是普通用户。 */
  readonly accounts = new Map<string, Partial<CEETournamentAccount>>([
    [ORGANIZER, { builder: true, name: "主办方" }],
    [SITE_ADMIN, { admin: true }],
  ]);
  /** 被封禁的账号；已经建立的连接还在。 */
  readonly banned = new Set<string>();
  /** 账号库连不上了。 */
  accountsDown = false;
  /** 还没注册的 QQ 号查不到账号。 */
  readonly unregistered = new Set<string>();
  private readonly qqNumbers = new Map<string, string>();
  private timers: Array<{ at: number; run: () => void }> = [];
  /** 定时器一共响过几次，用来看服务有没有空转。 */
  fired = 0;
  private spare = 800;

  constructor(private readonly options: Partial<CEETournamentServiceOptions> = {}) {
    this.data = createArenaData(() => this.answers.shift() ?? ++this.spare);
    this.store = new CEETournamentMemoryStore(this.disk);
    this.service = this.createService();
  }
  /** 每个账号绑着一个 QQ 号，第一次问到时分配。 */
  qqOf(userId: string): string {
    const known = this.qqNumbers.get(userId) ?? String(10_001 + this.qqNumbers.size);
    this.qqNumbers.set(userId, known);
    return known;
  }
  private createService(): CEETournamentService {
    const log = (message: string, context?: unknown) => {
      this.logged.push(message);
      this.contexts.push(context);
    };
    return new CEETournamentService({
      data: this.data,
      store: this.store,
      accounts: {
        identify: async (userId) => {
          if (this.accountsDown) throw new Error(`查询 ${userId} 失败`);
          if (this.banned.has(userId)) return null;
          return {
            admin: false,
            builder: false,
            qqNumber: this.qqOf(userId),
            name: `昵称-${userId}`,
            ...this.accounts.get(userId),
          };
        },
        findByQqNumbers: async (wanted) =>
          new Map(
            [...this.qqNumbers].flatMap(([userId, qqNumber]) =>
              wanted.includes(qqNumber) && !this.unregistered.has(qqNumber)
                ? [[qqNumber, userId] as const]
                : []
            )
          ),
      },
      // 编号的百位就是作品系列；九百号段查不到归属。
      franchiseOf: async (characterId) => {
        const key = Math.floor(characterId / 100);
        return key < 1 || key > 8 ? null : { id: `f${key}`, name: `系列${key}` };
      },
      logger: { warn: log, error: log },
      now: () => this.now,
      random: () => 0,
      draw: seededRandom(7),
      setTimer: (run, ms) => {
        const timer = { at: this.now + ms, run };
        this.timers.push(timer);
        return () => {
          this.timers = this.timers.filter((entry) => entry !== timer);
        };
      },
      ...this.options,
    });
  }
  /** 重开服务。`crash` 是进程被杀：没写完的改动就此丢掉。`fails` 让重开后的某些读写失败。 */
  async restart(
    kind: "shutdown" | "crash" = "shutdown",
    fails: CEETournamentMemoryStore["fails"] = () => false
  ): Promise<void> {
    if (kind === "shutdown") {
      this.service.notifyShutdown();
      await this.service.drainPendingWrites();
      this.service.close();
    }
    this.store.dead = true;
    this.timers = [];
    this.store = new CEETournamentMemoryStore(this.disk);
    this.store.fails = fails;
    this.service = this.createService();
    await settle();
  }
  /** 让接下来的写库失败，返回恢复函数。 */
  failWrites(): () => void {
    this.store.fails = (operation) => operation === "save";
    return () => {
      this.store.fails = () => false;
    };
  }
  /** 绕过服务直接放进库里的赛事，重开之后才读得到。 */
  plant(record: CEETournamentRecord): void {
    this.disk.rows.set(record.id, JSON.stringify(ceeTournamentRowOf(record, this.now)));
  }
  /** 改坏库里的一行，重开之后才读得到。 */
  tamper(tournamentId: string, change: (record: Record<string, unknown>) => void): void {
    const row = JSON.parse(this.disk.rows.get(tournamentId)!) as {
      record: Record<string, unknown>;
    };
    change(row.record);
    this.disk.rows.set(tournamentId, JSON.stringify(row));
  }
  /** 取走记下的警告与错误。 */
  takeErrors(): string[] {
    this.contexts.length = 0;
    return this.logged.splice(0);
  }
  /** 收尾：有没料到的错误就让用例失败。 */
  finish(): void {
    const left = this.takeErrors();
    if (left.length > 0) throw new Error(`用例里有没料到的错误：${left.join("；")}`);
  }

  /** 官方客户端里的一条连接；没给账号就是没登录。 */
  client(userId?: string, overrides: Partial<ConnectionRecord> = {}): ArenaClient {
    return new ArenaClient(this, userId, overrides);
  }
  /** 浏览器里的一条连接。 */
  web(userId?: string): ArenaClient {
    return this.client(userId, { clientChannel: undefined });
  }
  /** 时间走 `ms` 毫秒，途中到点的定时器依次触发，并等它们引出的异步工作做完。 */
  async advance(ms: number): Promise<void> {
    await settle();
    const target = this.now + ms;
    for (;;) {
      const next = this.timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers = this.timers.filter((timer) => timer !== next);
      this.now = Math.max(this.now, next.at);
      this.fired += 1;
      next.run();
      await settle();
    }
    this.now = target;
    await settle();
  }
  /** 巡检一次，并等它引出的读写做完。 */
  async housekeep(): Promise<void> {
    this.service.runHousekeeping();
    await settle();
  }
}
/** 假题库与内存库的异步都只有几层微任务。 */
export const settle = async () => {
  for (let turn = 0; turn < 60; turn += 1) await Promise.resolve();
};

export function createArenaData(nextAnswer: () => number): CEEDataProvider {
  const unused = () => Promise.reject(new Error("赛事用例不会用到"));
  const summary = ({ id, name, nameCn }: CEECharacterView) => ({ id, name, nameCn });
  return {
    searchCharacters: async (keyword) => [summary(tournamentCharacter(Number(keyword) || 1))],
    searchSubjects: async () => [],
    getSubjectCharacters: async (subjectId) => [summary(tournamentCharacter(subjectId))],
    getSubjects: unused,
    getRawCharacter: unused,
    getCharacter: async (id) => tournamentCharacter(id),
    chooseRandomCharacter: async () => tournamentCharacter(nextAnswer()),
    importDirectory: unused,
    resolveCharacterImage: async (id) => `https://images.invalid/${id}.jpg`,
    resolveSubjectImage: unused,
    close: () => {},
  };
}

// ---------- 规则的常用改法 ----------

export const withFlow =
  (changes: Partial<CEETournamentFlow>) =>
  (rules: CEETournamentMatchRules): CEETournamentMatchRules => ({
    ...rules,
    flow: { ...rules.flow, ...changes },
  });
export const withScoring =
  (changes: Partial<CEETournamentScoring>, flow: Partial<CEETournamentFlow> = {}) =>
  (rules: CEETournamentMatchRules): CEETournamentMatchRules => ({
    ...withFlow(flow)(rules),
    scoring: { ...rules.scoring, ...changes },
  });
/** 猜中一题就到赛点，再猜中一题赢下一局。 */
export const QUICK: Partial<CEETournamentScoring> = {
  win: { mode: "matchPoint", target: 3, clinch: true },
};

// ---------- 现成的场面 ----------

export interface ArenaCup {
  readonly id: string;
  readonly owner: ArenaClient;
  /** 每队的选手，次序同建队次序；个人赛每队一人。 */
  readonly teams: ArenaClient[][];
  readonly referees: ArenaClient[];
  readonly directors: ArenaClient[];
  /** 参赛方编号，次序同上：组队赛是队伍，个人赛是选手。 */
  readonly entrantIds: string[];
  /** 名单上叫这个名字的人的编号。 */
  readonly memberId: (label: string) => string;
  /** 第一个阶段的全部场次。 */
  readonly nodes: () => CEETournamentNode[];
}
export interface ArenaCupOptions {
  teams?: number;
  players?: number;
  unit?: CEETournamentUnit;
  /** 每场几方。 */
  size?: number;
  info?: Partial<CEETournamentInfo>;
  rules?: (rules: CEETournamentMatchRules) => CEETournamentMatchRules;
  /** 除了主办方自己，另外再请几位。 */
  referees?: number;
  directors?: number;
  /** 不给就是一个单败阶段，全部参赛方按次序做种子。 */
  stages?: (entrantIds: string[]) => CEETournamentStage[];
  /** 排好赛制之后锁不锁定；缺省锁定，接着就能安排对局。 */
  locked?: boolean;
}
/**
 * 主办方建好赛事、队伍与赛制，选手与工作人员都已在名单上；全程走真实命令。
 * 每题固定 3 次、限时 60 秒，猜中一题 3 分、赛点 30 分。
 */
export async function openCup(
  arena: CEETournamentArena,
  options: ArenaCupOptions = {}
): Promise<ArenaCup> {
  const { teams = 2, players = 1, unit = "team", size = 2 } = options;
  const owner = arena.client(ORGANIZER);
  const { tournamentId: id } = await owner.send("cee.tournament.create", {
    info: tournamentInfo(options.info),
  });
  const target = { tournamentId: id };
  await owner.send("cee.tournament.open", target);
  const view = () => owner.tournament!;
  const revision = () => ({ ...target, revision: view().revision });
  if (unit === "team") {
    const rows = Array.from({ length: teams }, (_, index) => ({
      id: null,
      name: `队伍${index + 1}`,
    }));
    await owner.send("cee.tournament.teams", { ...revision(), teams: rows });
  }
  const { rules } = view();
  const short = { ...rules, settings: { ...rules.settings, maxAttempts: 3, timeLimit: 60 } };
  await owner.send("cee.tournament.rules", {
    ...revision(),
    rules: options.rules?.(short) ?? short,
  });

  const entries: CEETournamentRosterEntry[] = [];
  const enlist = (label: string, grant: CEETournamentRosterEntry["grant"]) => {
    const client = arena.client(`account-${label}`);
    entries.push({ qqNumber: arena.qqOf(client.userId!), label, grant });
    return client;
  };
  const roster = Array.from({ length: teams }, (_, team) =>
    Array.from({ length: players }, (__, player) =>
      enlist(`选手${team + 1}之${player + 1}`, {
        staff: [],
        player: true,
        teamId: unit === "team" ? view().teams[team]!.id : null,
      })
    )
  );
  const staff = (role: "referee" | "director", name: string, count = 0) =>
    Array.from({ length: count }, (_, index) =>
      enlist(`${name}${index + 1}`, { staff: [role], player: false, teamId: null })
    );
  const referees = staff("referee", "裁判", options.referees);
  const directors = staff("director", "导播", options.directors);
  await owner.send("cee.tournament.rosterAdd", { ...target, entries });

  const memberId = (label: string) => view().members.find((member) => member.label === label)!.id;
  const entrantIds =
    unit === "team"
      ? view().teams.map((team) => team.id)
      : roster.map((_, team) => memberId(`选手${team + 1}之1`));
  const stages = options.stages?.(entrantIds) ?? [
    stageOf("a", "single", [seedsOf(entrantIds)], { size, bestOf: 1, finalBestOf: 1 }, { unit }),
  ];
  if (stages.length > 0) {
    await owner.send("cee.tournament.stages", { ...revision(), stages });
    if (options.locked !== false)
      await owner.send("cee.tournament.lock", { ...revision(), locked: true });
  }
  return {
    id,
    owner,
    teams: roster,
    referees,
    directors,
    entrantIds,
    memberId,
    nodes: () => view().stages[0]!.nodes,
  };
}

/** 安排一场并让给定的人进场；缺省安排第一个可以打的场次，进场的是主办方与全部选手。 */
export async function openMatch(
  cup: ArenaCup,
  options: {
    contest?: CEETournamentMatchDraft["contest"];
    draft?: Partial<CEETournamentMatchDraft>;
    crew?: Partial<CEETournamentCrew>;
    clients?: ArenaClient[];
  } = {}
): Promise<string> {
  const contest =
    options.contest ?? nodeContest(cup.nodes().find((node) => node.status === "ready")!.id);
  const { matchIds } = await cup.owner.send("cee.tournament.matchCreate", {
    tournamentId: cup.id,
    matches: [
      { match: matchDraft(contest, options.draft), crew: { ...ANY_CREW, ...options.crew } },
    ],
  });
  const matchId = matchIds[0]!;
  for (const client of options.clients ?? [cup.owner, ...cup.teams.flat()])
    await client.enter(cup, matchId);
  return matchId;
}
/** 开好一场、第一题已经开出；答案是 101。返回常用的几个人。 */
export async function openPlaying(arena: CEETournamentArena, options: ArenaCupOptions = {}) {
  const cup = await openCup(arena, options);
  const matchId = await openMatch(cup);
  arena.answers = [101];
  await cup.owner.start();
  const [a, b] = cup.teams.map((team) => team[0]!) as [ArenaClient, ArenaClient];
  return { cup, matchId, owner: cup.owner, a, b };
}
