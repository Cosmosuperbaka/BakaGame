import {
  CEE_ORIGINAL_ENTER_MAX_PER_WINDOW,
  CEE_ORIGINAL_ENTER_WINDOW_MS,
  COMMAND_RATE_LIMIT_PER_CONNECTION,
  COMMAND_RATE_LIMIT_WINDOW_MS,
} from "../config/Constants";
import type { AdminRoomView } from "../domain/AdminRoom";
import { settingsForNewCEEGame } from "../domain/CEERules";
import type { GameService } from "./GameService";
import { normalizeRoomId } from "../domain/Rules";
import { assertTextAllowed } from "../infrastructure/SensitiveText";
import type { SnapshottedRoom } from "../shared/RoomSnapshot";
import type { GameRecorder } from "../domain/GameRecord";
import type { TestRoomPolicy } from "../domain/TestRooms";
import type {
  CEEClientMessage,
  CEERoomClientMessage,
  CEERoomEnterResult,
  CEERoomSummary,
  ConnectionRecord,
} from "../shared/Index";
import type { CEERankedCommand } from "../shared/CEERanked";
import type { CEETournamentCommand, CEETournamentMatchDraft } from "../shared/CEETournament";
import { CEE_LOBBY_ROOMS_EVENT } from "../shared/CEE";
import { AppError } from "../domain/Errors";
import type { CEEDataProvider } from "../infrastructure/CEEData";
import type { EventLogger } from "../infrastructure/EventLogger";
import { SlidingWindowRateLimiter } from "../infrastructure/RateLimiter";
import { CommandQuota } from "./room/CommandTable";
import { createEvent } from "../transport/Packets";
import { CEENativeService } from "./CEENativeService";
import { CEESearchProvenance, type CEEAntiCheatReviewQueue } from "./CEEAntiCheatSignals";
import { CEERankedService } from "./CEERankedService";
import type { CEERankedPoolProvider } from "./CEERankedPool";
import type { CEERankedStore } from "./CEERankedStore";
import { CEESearchQuota, isCEESearchCommand } from "./CEESearchQuota";
import { CEETournamentService, type CEETournamentWiring } from "./tournament/CEETournamentService";
import type { CEEUpstreamRoom } from "./CEEOriginalModel";
import { CEEOriginalService } from "./CEEOriginalService";
import { CEERoomDirectory, type CEERoomTarget } from "./CEERoomDirectory";
import { LobbyFanout } from "./LobbyFanout";
import { ChatLimiter } from "./room/ChatLog";

/** 上游房间列表的缓存时长；失败后同样等待该时长再重试，避免每次房号未命中都回源。 */
const REMOTE_ROOMS_TTL_MS = 5000;
/** 只限制大厅首屏的等待时间，入房解析仍等到完整的上游结果。 */
const LOBBY_PREVIEW_MS = 120;

function firstLobbyPage(refresh: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const preview = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, LOBBY_PREVIEW_MS);
    timer.unref();
  });
  return Promise.race([refresh, preview]).finally(() => clearTimeout(timer));
}

/** 统一入口的排位命令：`cee.ranked.` 前缀在类型层与运行层都用同一条判据分流。 */
type CEERankedClientMessage = Extract<CEEClientMessage, { type: CEERankedCommand }>;
const isCEERankedMessage = (message: CEEClientMessage): message is CEERankedClientMessage =>
  message.type.startsWith("cee.ranked.");
/** 赛事命令同样按前缀分流。 */
type CEETournamentClientMessage = Extract<CEEClientMessage, { type: CEETournamentCommand }>;
const isCEETournamentMessage = (message: CEEClientMessage): message is CEETournamentClientMessage =>
  message.type.startsWith("cee.tournament.");

/** 一场赛事对局里会公开的名称：标题，以及表演赛各方的名字。 */
const matchTextsOf = ({ title, contest }: CEETournamentMatchDraft): string[] => [
  title,
  ...(contest.mode === "exhibition" ? contest.sides.map((side) => side.name) : []),
];

/** 入口要过敏感词的展示字段：房名、昵称、自填提示，以及赛事里会公开的名称与说明。聊天按会话另判，不在这里取。 */
const textFieldsOf = (message: CEEClientMessage): string[] => {
  switch (message.type) {
    case "cee.room.create":
      return [message.payload.name, message.payload.userName];
    case "cee.room.join":
      return [message.payload.userName];
    case "cee.room.update":
      return [message.payload.name];
    case "cee.game.setAnswer":
      return message.payload.hints;
    case "cee.tournament.create":
    case "cee.tournament.info":
      return [message.payload.info.title, message.payload.info.notice];
    case "cee.tournament.apply":
      return [message.payload.label, message.payload.teamWish ?? ""];
    case "cee.tournament.join":
    case "cee.tournament.member":
      return [message.payload.label];
    case "cee.tournament.rosterAdd":
      return message.payload.entries.map((entry) => entry.label);
    case "cee.tournament.substitute": {
      const { replacement } = message.payload;
      return replacement && "label" in replacement ? [replacement.label ?? ""] : [];
    }
    case "cee.tournament.teams":
      return message.payload.teams.map((team) => team.name);
    case "cee.tournament.stages":
      return message.payload.stages.map((stage) => stage.name);
    case "cee.tournament.matchCreate":
      return message.payload.matches.flatMap(({ match }) => matchTextsOf(match));
    case "cee.tournament.matchUpdate":
      return matchTextsOf(message.payload.match);
    case "cee.tournament.practiceCreate": {
      const { source } = message.payload;
      if ("custom" in source)
        return [source.custom.title, ...source.custom.sides.map(({ name }) => name)];
      return "nodeId" in source ? [source.title] : [];
    }
    case "cee.tournament.practiceTemplate":
      return "nodeId" in message.payload.source ? [message.payload.source.title] : [];
    case "cee.tournament.matchAward":
      return [message.payload.note];
    case "cee.tournament.predictionCreate":
      return message.payload.specs.flatMap((spec) =>
        spec.kind === "custom" ? [spec.title, ...spec.options] : []
      );
    case "cee.tournament.predictionAnswer":
      return [message.payload.answer?.note ?? ""];
    case "cee.tournament.ruling": {
      const { ruling } = message.payload;
      return "note" in ruling ? [ruling.note] : [];
    }
    default:
      return [];
  }
};

export class CEEService implements GameService<CEEClientMessage> {
  readonly native: CEENativeService;
  readonly original: CEEOriginalService;
  readonly ranked: CEERankedService;
  /** 没有数据库时不存在，赛事命令一律回「没有开启」。 */
  readonly tournament: CEETournamentService | undefined;
  /** 统一房号目录：增强房与原版房共用一个 4 位号空间，客户端只见到这一个号。 */
  readonly directory: CEERoomDirectory;
  private readonly connections = new Map<string, ConnectionRecord>();
  /** 每连接的命令总额度：与卧底、猜歌同一个类、同一组常量，在预检与分发之前扣。 */
  private readonly commandQuota = new CommandQuota({
    now: () => this.now(),
    windowMs: COMMAND_RATE_LIMIT_WINDOW_MS,
    maxRequests: COMMAND_RATE_LIMIT_PER_CONNECTION,
  });
  /** 增强房自己的聊天额度（窗口、次数与文案）：TODO(行为统一) 与另两款统一前保持现值。 */
  private readonly chatLimiter = new ChatLimiter({
    now: () => this.now(),
    windowMs: 10000,
    maxRequests: 8,
    rejection: { code: "RATE_LIMITED", message: "消息发送过快，请稍后再试" },
  });
  /** 原版房入房额度：按来源地址聚合，换连接不换额度。 */
  private readonly originalEnterLimiter = new SlidingWindowRateLimiter({
    windowMs: CEE_ORIGINAL_ENTER_WINDOW_MS,
    maxRequests: CEE_ORIGINAL_ENTER_MAX_PER_WINDOW,
  });
  private readonly searchQuota: CEESearchQuota;
  private readonly entering = new Set<string>();
  private readonly lobbyFanout: LobbyFanout;
  private readonly now: () => number;
  private remoteRooms: CEEUpstreamRoom[] = [];
  private remoteFetchedAt = Number.NEGATIVE_INFINITY;
  private remoteRequest: Promise<void> | null = null;
  private lobbyPreview: Promise<void> | null = null;
  private readonly waitingForRemote = new Set<ConnectionRecord>();
  private closed = false;
  private lastLobby = "";
  constructor(
    private readonly options: {
      data: CEEDataProvider;
      /** 图床地址：原版送来的角色图统一换成它；缺省不换。 */
      imageBase?: string;
      eventLogger?: EventLogger;
      serverUrl?: string;
      aesSecret?: string;
      now?: () => number;
      random?: () => number;
      originalService?: CEEOriginalService;
      /** 只记录增强房：原版房的对局在上游服务器进行，本端拿不到完整答案与全员猜测。 */
      gameRecorder?: GameRecorder;
      /** 测试房策略；缺省关闭，只有组合根与测试夹具显式注入打开的策略时测试房才存在。 */
      testRooms?: TestRoomPolicy;
      /** 反作弊人工复核队列：只在反作弊房产生条目，任何处罚都由人决定。 */
      reviewQueue?: CEEAntiCheatReviewQueue;
      /** 排位审计仓储；未注入时排位整体不可用。 */
      rankedStore?: CEERankedStore;
      /** 排位题库；未注入时排位整体不可用。 */
      rankedPool?: CEERankedPoolProvider;
      /** 取账号昵称作为排位显示名。 */
      resolveRankedName?: (userId: string) => Promise<string | null>;
      /** 锦标赛的存储、账号查询与系列推算；未注入时锦标赛整体不可用。 */
      tournament?: CEETournamentWiring;
    }
  ) {
    this.now = options.now ?? Date.now;
    this.searchQuota = new CEESearchQuota(this.now);
    const provenance = new CEESearchProvenance(this.now);
    this.directory = new CEERoomDirectory((roomId) => this.native.state.isRoomIdTaken(roomId));
    this.native = new CEENativeService({
      ...options,
      provenance,
      isRoomIdReserved: (roomId) => this.directory.isAliasTaken(roomId),
    });
    this.original =
      options.originalService ??
      new CEEOriginalService({ ...options, logger: options.eventLogger });
    this.ranked = new CEERankedService({
      data: options.data,
      provenance,
      store: options.rankedStore,
      pool: options.rankedPool,
      resolveName: options.resolveRankedName,
      logger: options.eventLogger,
      now: options.now,
      random: options.random,
    });
    this.tournament =
      options.tournament &&
      new CEETournamentService({
        ...options.tournament,
        data: options.data,
        logger: options.eventLogger,
        now: options.now,
        random: options.random,
      });
    this.lobbyFanout = new LobbyFanout({
      event: CEE_LOBBY_ROOMS_EVENT,
      now: () => this.now(),
      broadcast: (payload) => this.publishLobby(payload),
      summaries: () => this.listRooms(),
    });
    this.native.state.onChange = () => this.broadcastLobby();
  }
  registerConnection(connection: ConnectionRecord): void {
    this.connections.set(connection.id, connection);
    this.native.registerConnection(connection);
    this.original.registerConnection(connection);
    this.ranked.registerConnection(connection);
  }
  /** 原版房不支持 Agent：标签页坐在原版房里一律不能交出去，原生房看房主的开关。 */
  assertTabAgentsAllowed(tabKey: string): void {
    for (const connection of this.connections.values())
      if (connection.tabKey === tabKey && connection.roomId?.startsWith("original:"))
        throw new AppError("AGENTS_NOT_ALLOWED", "原版房不支持 Agent 进入");
    this.native.state.assertTabAgentsAllowed(tabKey);
  }
  publishTabRooms(tabKey: string): void {
    this.native.state.publishTabRooms(tabKey);
  }
  async unregisterConnection(id: string): Promise<void> {
    const connection = this.connections.get(id);
    if (connection) this.waitingForRemote.delete(connection);
    const isOriginal = Boolean(connection?.roomId?.startsWith("original:"));
    if (isOriginal && connection) this.native.state.connections.detach(connection);
    this.original.unregisterConnection(id);
    this.native.unregisterConnection(id);
    this.ranked.unregisterConnection(id);
    this.tournament?.unregisterConnection(id);
    this.connections.delete(id);
  }
  async execute(id: string, message: CEEClientMessage): Promise<unknown> {
    const connection = this.connections.get(id);
    if (!connection) throw new AppError("CONNECTION_NOT_FOUND", "连接已经断开");
    this.screen(id, connection, message);
    if (message.type === "cee.room.settings")
      return this.route(id, connection, {
        ...message,
        payload: { settings: settingsForNewCEEGame(message.payload.settings) },
      });
    return this.route(id, connection, message);
  }
  /** 派发前的统一筛查：命令额度、聊天限流、敏感词、检索配额，先后顺序与错误码都不变。 */
  private screen(id: string, connection: ConnectionRecord, message: CEEClientMessage): void {
    this.commandQuota.consume(connection);
    if (message.type === "cee.tournament.chat") {
      // 锦标赛按对局与发送身份决定范围，受理规范化后的文本时检测敏感词。
      this.chatLimiter.consume(id);
    } else if (message.type === "cee.chat.send") {
      this.chatLimiter.consume(id);
      // 增强房的聊天由房间内核在受理时检测一次（针对规范化、截断之后真正展示的文本）；
      // 原版房的聊天不经内核，只能在这里检测。每条聊天只看一遍。
      if (this.original.hasSession(id))
        assertTextAllowed(message.payload.text, message.payload.sticker);
    } else {
      // 敏感词在服务端入口统一检查：名称、昵称与自填提示都会展示给其他玩家。
      assertTextAllowed(...textFieldsOf(message));
    }
    // 三条检索命令在入口统一配额：回源之后才检查会让并发请求在挂起窗口内全部穿透。
    if (isCEESearchCommand(message.type)) this.searchQuota.require(message.type, connection);
  }
  private async subscribeLobby(connection: ConnectionRecord) {
    if (connection.roomId) throw new AppError("ALREADY_IN_ROOM", "请先离开当前房间");
    const refresh = this.refreshRemote();
    // 同一轮回源共用一个截止时间。后来的订阅者也不必再等一轮。
    if (refresh) await (this.lobbyPreview ??= firstLobbyPage(refresh));
    const partial = this.remoteRequest !== null;
    const rooms = partial ? this.native.listRooms() : this.listRooms();
    if (!this.closed && this.connections.get(connection.id) === connection && !connection.roomId) {
      connection.lobbySubscribed = true;
      if (partial) this.waitingForRemote.add(connection);
      connection.send(createEvent(CEE_LOBBY_ROOMS_EVENT, rooms));
    }
    return { rooms, originalAvailable: this.original.configured };
  }
  private async route(
    id: string,
    connection: ConnectionRecord,
    message: CEEClientMessage
  ): Promise<unknown> {
    if (isCEERankedMessage(message)) return this.ranked.execute(connection, message);
    if (isCEETournamentMessage(message)) {
      if (!this.tournament) throw new AppError("TOURNAMENT_DISABLED", "锦标赛没有开启");
      return this.tournament.execute(connection, message);
    }
    if (message.type === "cee.lobby.subscribeRooms") return this.subscribeLobby(connection);
    if (
      message.type === "cee.room.create" ||
      message.type === "cee.room.join" ||
      message.type === "cee.room.reconnect"
    ) {
      if (connection.roomId || this.entering.has(id))
        throw new AppError("ALREADY_IN_ROOM", "请先离开当前房间，或等待加入完成");
      this.entering.add(id);
      try {
        return await this.enter(id, message);
      } finally {
        this.entering.delete(id);
        this.broadcastLobby();
      }
    }
    if (this.original.hasSession(id)) {
      if (!message.sessionToken || !connection.roomId?.startsWith("original:"))
        throw new AppError("SESSION_INVALID", "请重新加入房间");
      try {
        const result = await this.original.execute(id, message);
        return result;
      } finally {
        this.broadcastLobby();
      }
    }
    try {
      return await this.native.execute(id, message);
    } finally {
      this.broadcastLobby();
    }
  }
  /** 后台只管增强房：原版房在上游服务器，本端没有关房与移人的权限。 */
  adminListRooms(): AdminRoomView[] {
    return this.native.adminListRooms();
  }
  async adminCloseRoom(roomId: string): Promise<void> {
    this.native.adminCloseRoom(roomId);
  }
  async adminKickPlayer(roomId: string, playerId: string): Promise<void> {
    try {
      this.native.adminKickPlayer(roomId, playerId);
    } finally {
      this.broadcastLobby();
    }
  }
  /** 大厅：增强房（含带锁的私密房）在前，原版服务器的公开房按上游顺序在后。 */
  listRooms(): CEERoomSummary[] {
    const remote = this.remoteRooms
      .filter((room) => room.isPublic)
      .flatMap((room): CEERoomSummary[] => {
        const alias = this.directory.aliasOf(room.id);
        return alias
          ? [
              {
                roomId: alias,
                source: "original",
                name: room.name,
                phase: room.phase,
                playerCount: room.playerCount,
                spectatorCount: null,
                hasPassword: false,
                allowSpectators: true,
                bakaAntiCheat: false,
                allowAgents: false,
              },
            ]
          : [];
      });
    return [...this.native.listRooms(), ...remote];
  }
  getHealthSnapshot() {
    const local = this.native.getHealthSnapshot();
    const remote = this.original.getHealthSnapshot();
    return {
      roomCount: local.roomCount + remote.rooms,
      onlinePlayerCount: local.onlinePlayerCount + remote.onlineSessions,
      playerCount: local.playerCount + remote.sessions,
      connectionCount: this.connections.size,
    };
  }
  async runHousekeeping(): Promise<void> {
    this.native.runHousekeeping();
    this.original.runHousekeeping();
    this.ranked.runHousekeeping();
    this.tournament?.runHousekeeping();
    if (
      [...this.connections.values()].some(
        (connection) => connection.lobbySubscribed && !connection.roomId
      )
    )
      await this.refreshRemote();
    this.broadcastLobby();
  }
  notifyShutdown(): void {
    this.native.notifyShutdown();
    this.ranked.notifyShutdown();
    this.tournament?.notifyShutdown();
  }
  /** 停机时要等写完的只有赛事：对局记录与排位各有自己的队列。 */
  async drainPendingWrites(): Promise<void> {
    await this.tournament?.drainPendingWrites();
  }
  /** 只有本地原生房间进快照；原版房是上游代理，恢复时按上游重新同步即可。 */
  exportSnapshots(): SnapshottedRoom[] {
    return this.native.exportSnapshots();
  }
  restoreSnapshots(rooms: readonly SnapshottedRoom[], savedAt: number): number {
    return this.native.restoreSnapshots(rooms, savedAt);
  }
  async close(): Promise<void> {
    this.closed = true;
    this.waitingForRemote.clear();
    this.ranked.close();
    this.tournament?.close();
    this.native.close();
    this.original.close();
    this.directory.clear();
    await this.options.data.close();
  }

  private async enter(
    id: string,
    message: Extract<
      CEERoomClientMessage,
      { type: "cee.room.create" | "cee.room.join" | "cee.room.reconnect" }
    >
  ): Promise<CEERoomEnterResult> {
    if (message.type === "cee.room.create") {
      if (message.payload.source === "native")
        return this.native.execute(id, message) as Promise<CEERoomEnterResult>;
      this.original.assertAvailable();
      this.requireOriginalEnterQuota(id);
      const target = this.directory.claimOriginal(message.payload.roomId);
      try {
        return await this.original.create(id, target, message.payload);
      } catch (error) {
        this.directory.release(target.roomId);
        throw error;
      }
    }
    const roomId = message.type === "cee.room.join" ? message.roomId : message.payload.roomId;
    const target = await this.resolveRoom(roomId);
    if (target.source === "native") {
      // 增强房自己的入房流程只认规范化后的房号。
      const normalized =
        message.type === "cee.room.join"
          ? { ...message, roomId: target.roomId }
          : { ...message, payload: { ...message.payload, roomId: target.roomId } };
      return this.native.execute(id, normalized) as Promise<CEERoomEnterResult>;
    }
    if (message.type === "cee.room.join") this.requireOriginalEnterQuota(id);
    return message.type === "cee.room.join"
      ? this.original.join(id, target, message.payload)
      : this.original.reconnect(id, target, message.payload.sessionToken);
  }

  /** 每次进原版房都新开一条上游 websocket：额度在开连接之前扣，超限当场拒绝。 */
  private requireOriginalEnterQuota(id: string): void {
    const connection = this.connections.get(id);
    const key = connection?.clientIp ?? id;
    if (!this.originalEnterLimiter.allow(key, this.now()))
      throw new AppError("RATE_LIMITED", "进入原版房间过于频繁，请稍后再试");
  }

  /** 房号未命中时回源刷新一次（受缓存时长节流）：服务重启后的首个分享链接也能解析到原版房。 */
  private async resolveRoom(roomId: string | undefined): Promise<CEERoomTarget> {
    if (!roomId?.trim()) throw new AppError("ROOM_NOT_FOUND", "房间不存在或已关闭");
    const id = normalizeRoomId(roomId);
    const known = this.directory.resolve(id);
    if (known) return known;
    await this.refreshRemote();
    const refreshed = this.directory.resolve(id);
    if (!refreshed) throw new AppError("ROOM_NOT_FOUND", "房间不存在或已关闭");
    return refreshed;
  }

  private broadcastLobby(): void {
    // 内容没变就不进合并窗：CEE 的每条命令都会走到这里，不去重等于任何操作都向大厅重发整张表。
    const serialized = JSON.stringify(this.listRooms());
    if (serialized === this.lastLobby) return;
    this.lastLobby = serialized;
    this.lobbyFanout.request();
  }

  private publishLobby(payload: unknown): void {
    const registry = this.native.state.connections;
    const waiting = this.waitingForRemote;
    if (!waiting.size || !this.remoteRooms.length) return registry.broadcastToLobby(payload);
    // 刷新完成前，普通广播还带着上一轮的原版房。首屏正在等新列表的人只同步增强房变化。
    registry.broadcastToLobby(payload, { except: waiting });
    registry.broadcastToLobby(createEvent(CEE_LOBBY_ROOMS_EVENT, this.native.listRooms()), {
      only: waiting,
    });
  }

  /** 只有成功的列表才对齐别名：上游暂时不可达时保留现有别名，大厅暂不展示原版房。 */
  private refreshRemote(): Promise<void> | undefined {
    if (!this.original.configured || this.now() - this.remoteFetchedAt < REMOTE_ROOMS_TTL_MS)
      return;
    if (this.remoteRequest) return this.remoteRequest;
    this.remoteRequest = this.original
      .listUpstreamRooms()
      .then((rooms) => {
        if (this.closed) return;
        this.directory.syncUpstream(
          rooms.map((room) => room.id),
          this.original.activeUpstreamRoomIds()
        );
        this.remoteRooms = rooms;
      })
      .catch((error: unknown) => {
        this.options.eventLogger?.warn("原版房间列表暂不可用", {
          error: error instanceof Error ? error.message : String(error),
        });
        this.remoteRooms = [];
      })
      .finally(() => {
        this.remoteFetchedAt = this.now();
        this.remoteRequest = null;
        this.lobbyPreview = null;
        if (this.waitingForRemote.size && this.remoteRooms.some((room) => room.isPublic)) {
          this.native.state.connections.broadcastToLobby(
            createEvent(CEE_LOBBY_ROOMS_EVENT, this.listRooms()),
            { only: this.waitingForRemote }
          );
        }
        this.waitingForRemote.clear();
      });
    return this.remoteRequest;
  }
}
