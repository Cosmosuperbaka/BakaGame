import { create } from "zustand";
import type {
  CEECharacterSummary,
  CEEImageSize,
  CEERankedCommand,
  CEERankedLeaderboard,
  CEERankedPayload,
  CEERankedProfile,
  CEERankedState,
  CEESubjectSummary,
  ServerMessage,
} from "@bakagame/shared";
import * as ws from "@/lib/CEEWs";
import { createQueryReuseCache, keywordQueryKey, type QueryReuseCache } from "@/lib/QueryReuse";
import { consumeStateSync } from "@bakagame/shared/values";
import { isProtocolError } from "@/lib/WebsocketClient";
import { rankedAntiCheatMessage } from "@/lib/AntiCheatCopy";
import { useAccountStore } from "./UseAccountStore";
import { useCEEStore } from "./UseCEEStore";

/** 排位状态事件名，与服务端 `CEE_RANKED_STATE_EVENT` 同值；那份常量住在带 TypeBox 的模块里，客户端不能引。 */
const RANKED_STATE_EVENT = "cee.ranked.state";

/**
 * 排位查询的复用窗口，与多人房各自一份、互不影响；窗口语义见 `lib/QueryReuse`。
 */
const rankedCharacterSearchCache = createQueryReuseCache<CEECharacterSummary[]>(keywordQueryKey);
const rankedSubjectSearchCache = createQueryReuseCache<CEESubjectSummary[]>(keywordQueryKey);
const rankedSubjectCharactersCache = createQueryReuseCache<CEECharacterSummary[]>(keywordQueryKey);

/** 清空排位复用窗口；测试用它隔离用例，运行期无需调用（查询结果与场次无关）。 */
export function clearCEERankedQueryCache() {
  rankedCharacterSearchCache.clear();
  rankedSubjectSearchCache.clear();
  rankedSubjectCharactersCache.clear();
}

export type CEERankedAction =
  "queue" | "cancel" | "playBot" | "guess" | "surrender" | "exit" | "leave";

/**
 * 进入排位页的方式：`play` 是客户端，取排位状态并接收推送；`view` 是网页端只读查看，
 * 只发资料、战绩与排行榜这类只读查询，不发状态请求、不占用账号的排位连接。
 */
export type CEERankedAttachMode = "play" | "view";

export interface CEERankedStore {
  /**
   * 已从服务端拿到过一次排位状态。只读查看没有排位状态可取，本页连上过一次服务端就算就绪，
   * 之后断线同样保留页面只读展示。
   */
  ready: boolean;
  /**
   * 连接一直在、状态请求却失败了，且还没就绪：页面据此给失败说明与重试入口。
   * 下一次请求发出、拿到状态或断线时撤下；断线后的恢复由重连自动重发负责，不算这种失败。
   */
  syncFailed: boolean;
  /** 玩家点的重试正在途中：重试入口转圈并挡住连点。 */
  syncRetrying: boolean;
  state: CEERankedState | null;
  profile: CEERankedProfile | null;
  profileLoading: boolean;
  profileFailed: boolean;
  /** 正在往前翻更早的战绩。 */
  historyLoading: boolean;
  leaderboard: CEERankedLeaderboard | null;
  leaderboardLoading: boolean;
  /** 正在提交的命令（按钮的进行中锁与加载反馈用）；同一时刻同类命令只有一条。 */
  pending: Partial<Record<CEERankedAction, true>>;
  /**
   * 进入排位页时调用：连接可用时发 `cee.ranked.status`（没连上就等连上再发），之后服务端推送 `cee.ranked.state`。
   * 断线不必释放，重连自动重取。返回释放函数（离开页面时调用，停止响应推送并清理本地状态）。
   * `view` 模式（网页端）不发状态请求也不订阅推送，只在连上后标记就绪，资料与榜单由页面照常取。
   */
  attach: (mode?: CEERankedAttachMode) => () => void;
  /** 状态请求失败后由玩家触发：再发一次 `cee.ranked.status`，已有请求在途时不重复发。 */
  retryStatus: () => Promise<void>;
  queue: () => Promise<void>;
  cancel: () => Promise<void>;
  playBot: () => Promise<void>;
  /** 返回 false 表示没成功（供搜索框保留结果）。 */
  guess: (characterId: number) => Promise<boolean>;
  surrender: () => Promise<void>;
  exit: () => Promise<void>;
  leave: () => Promise<void>;
  loadProfile: () => Promise<void>;
  /** 接着 profile.recent 的最后一条往前翻一页，拼到 recent 后面。 */
  loadMoreHistory: () => Promise<void>;
  loadLeaderboard: () => Promise<void>;
  searchCharacters: (keyword: string) => Promise<CEECharacterSummary[]>;
  searchSubjects: (keyword: string) => Promise<CEESubjectSummary[]>;
  loadSubjectCharacters: (subjectId: number) => Promise<CEECharacterSummary[]>;
  characterImage: (characterId: number, size: CEEImageSize) => Promise<string | undefined>;
}

// ==================== 模块级同步基线 ====================
// 基线只装服务端下发的公开数据模型（Engineering §4）：展示派生字段一律不进这里，
// 否则 JSON Patch 的路径与索引会错位。
let rawState: CEERankedState | null = null;
let stateRevision: number | undefined;
/** 全量请求的进行中标记：同一时刻只发一条 `cee.ranked.status`。 */
let syncPending = false;
let rankedConnected = false;
let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
function cancelStatusRecovery() {
  clearTimeout(recoveryTimer);
  recoveryTimer = undefined;
}
/** 事件流装入状态的次数：全量回包据此判断事件流是否已经抢先给过带修订号的基线。 */
let streamInstalls = 0;
/** 断线的次数：状态请求途中断过线，失败就交给重连后的自动重发，不记成「请求失败」。 */
let disconnects = 0;
/** 在途命令的归属代次：释放后晚到的回包一律忽略。 */
let commandGeneration = 0;
/**
 * 账号换了：档案与榜单属于上一个账号，在途的查询回包也必须作废。
 * 单独计数而不复用 `commandGeneration`——后者变化会让已挂上的事件订阅整体失效。
 */
let accountEpoch = 0;
let attachCount = 0;
let unsubscribeMessage: (() => void) | null = null;
let unsubscribeStatus: (() => void) | null = null;

const settlementOf = (state: CEERankedState | null): string | undefined =>
  state?.status === "series" ? state.series.result?.settlement : undefined;

/** 本场结算从「还没落定」变成「已计分 / 不计分」：档案要跟着刷新一次。 */
const settlementLanded = (previous: CEERankedState | null, next: CEERankedState | null): boolean =>
  settlementOf(previous) === "pending" &&
  (settlementOf(next) === "rated" || settlementOf(next) === "unrated");

const installState = (next: CEERankedState | null, revision: number | undefined) => {
  cancelStatusRecovery();
  const previous = rawState;
  rawState = next;
  stateRevision = revision;
  useCEERankedStore.setState({ state: next, ready: true, syncFailed: false });
  if (settlementLanded(previous, next)) void fetchProfile(true);
};

/**
 * 档案请求：加载中再来的请求只合并，不重复发。
 * 结算落定触发的刷新（`refresh`）例外——在途请求发出时结算还没落定，回包可能是旧战绩，
 * 所以先记下，等它结束后再补刷一次。
 */
let profileRefreshQueued = false;
async function fetchProfile(refresh: boolean): Promise<void> {
  const { profileLoading } = useCEERankedStore.getState();
  if (profileLoading) {
    if (refresh) profileRefreshQueued = true;
    return;
  }
  const generation = commandGeneration;
  const epoch = accountEpoch;
  useCEERankedStore.setState({ profileLoading: true });
  try {
    const profile = await ws.send("cee.ranked.profile", {});
    if (ownsQuery(generation, epoch)) useCEERankedStore.setState({ profile, profileFailed: false });
  } catch (error) {
    if (ownsQuery(generation, epoch)) {
      useCEERankedStore.setState({ profileFailed: true });
      reportFailure(error);
    }
  } finally {
    if (ownsQuery(generation, epoch)) {
      useCEERankedStore.setState({ profileLoading: false });
      if (profileRefreshQueued) {
        profileRefreshQueued = false;
        void fetchProfile(false);
      }
    }
  }
}

const attached = (generation: number): boolean =>
  generation === commandGeneration && attachCount > 0;

/**
 * 回包归属只看代次：释放后重进页面会让旧代次的在途请求作废。
 * 命令本身可能是玩家在没有 attach 的入口上按下的，失败照样要说给他听。
 */
const ownsGeneration = (generation: number): boolean => generation === commandGeneration;

/** 档案与榜单类查询：页面释放（代次）与账号变化（纪元）都会让在途回包作废。 */
const ownsQuery = (generation: number, epoch: number): boolean =>
  ownsGeneration(generation) && epoch === accountEpoch;

/**
 * 全量同步：回包本身就是一份完整状态。
 *
 * 服务端先推一帧带修订号的全量、再回 ACK，所以事件通常先到。此时回包与那帧是同一份状态，
 * 再装一次只会把修订号清成 undefined，之后每个差量都对不上基线、白白再拉一次全量。
 * 事件流在请求途中装过状态就以它为准，回包只在事件丢失（例如积压丢帧）时兜底。
 */
async function requestStatus(origin: "auto" | "retry" | "recover" = "auto"): Promise<void> {
  if (syncPending) return;
  cancelStatusRecovery();
  syncPending = true;
  const generation = commandGeneration;
  const epoch = accountEpoch;
  const installsBefore = streamInstalls;
  const disconnectsBefore = disconnects;
  const current = () =>
    attached(generation) &&
    epoch === accountEpoch &&
    streamInstalls === installsBefore &&
    rankedConnected;
  // 新请求一发出就撤下上一次的失败：这次再失败会重新记上。
  useCEERankedStore.setState({ syncFailed: false, syncRetrying: origin === "retry" });
  try {
    const state = await ws.send("cee.ranked.status", {});
    if (!current()) return;
    if (disconnects !== disconnectsBefore) {
      // 旧连接的 ACK 不能作为新连接的基线。连接状态回调已在请求锁内触发过。
      if (origin !== "recover") scheduleStatusRecovery(0);
      else markSyncFailed();
      return;
    }
    installState(state, undefined);
  } catch (error) {
    if (!current()) return;
    const waitingForChannel = isProtocolError(error) && error.code === "CLIENT_CHANNEL_NOT_READY";
    if (origin === "auto" && (waitingForChannel || disconnectsBefore !== disconnects)) {
      scheduleStatusRecovery(waitingForChannel ? 1_000 : 0);
      return;
    }
    reportFailure(error);
    markSyncFailed();
  } finally {
    // 释放已把重试标记清掉并让代次作废；旧请求的收尾不能再动新一页的标记。
    if (ownsGeneration(generation)) {
      syncPending = false;
      useCEERankedStore.setState({ syncRetrying: false });
    }
  }
}

function markSyncFailed() {
  if (!useCEERankedStore.getState().ready) useCEERankedStore.setState({ syncFailed: true });
}

/** 仅补查只读状态，不重放排队或开局。推送、离页、断线或手动重试都会撤销补查。 */
function scheduleStatusRecovery(delay: number) {
  cancelStatusRecovery();
  recoveryTimer = setTimeout(() => void requestStatus("recover"), delay);
}

function handleRankedMessage(generation: number, message: ServerMessage): void {
  if (!attached(generation)) return;
  if (message.type !== "event" || message.event !== RANKED_STATE_EVENT) return;
  const result = consumeStateSync<CEERankedState>(rawState, stateRevision, message.payload);
  if (result.needsFullSync || !result.state) {
    void requestStatus();
    return;
  }
  streamInstalls += 1;
  installState(result.state, result.revision);
}

/** 只读查看：没有排位状态可同步，连上一次就让页面就绪；断线只由顶栏提示，不撤回就绪。 */
function handleViewStatus(generation: number, connected: boolean): void {
  if (!attached(generation) || !connected) return;
  useCEERankedStore.setState({ ready: true });
}

function handleRankedStatus(generation: number, connected: boolean): void {
  if (!attached(generation)) return;
  rankedConnected = connected;
  if (!connected) {
    cancelStatusRecovery();
    // 断线即基线作废，但上一份状态留着只读展示（页面给断线提示），不换回连接中占位；
    // 修订号一并清掉，重连后的差量都对不上，只等新连接的第一份全量整体替换。
    rawState = null;
    stateRevision = undefined;
    disconnects += 1;
    useCEERankedStore.setState({ syncFailed: false });
    return;
  }
  void requestStatus();
}

/** 失败上报：排位有专用措辞的错误码自己出文案，其余走 CEE store（它会拉起登录弹窗）。 */
function reportFailure(error: unknown): void {
  const cee = useCEEStore.getState();
  const rankedText = isProtocolError(error) ? rankedAntiCheatMessage(error.code) : undefined;
  if (rankedText === undefined) {
    cee.reportError(error);
    return;
  }
  cee.showToast(rankedText, "error");
}

export const useCEERankedStore = create<CEERankedStore>((set, get) => {
  /** 动作命令的公共骨架：进行中锁、失败上报、释放后忽略回包。 */
  const runAction = async <T extends CEERankedCommand>(
    action: CEERankedAction,
    command: T,
    payload: CEERankedPayload<T>
  ): Promise<boolean> => {
    const generation = commandGeneration;
    set({ pending: { ...get().pending, [action]: true } });
    try {
      await ws.send(command, payload);
      return ownsGeneration(generation);
    } catch (error) {
      if (ownsGeneration(generation)) reportFailure(error);
      return false;
    } finally {
      // 释放已经把 pending 清空并让代次作废；旧请求的收尾不能再动新一页的锁。
      if (ownsGeneration(generation)) {
        const rest = { ...get().pending };
        delete rest[action];
        set({ pending: rest });
      }
    }
  };

  /**
   * 只读查询的共用壳：复用窗口 + 取 results。
   * 排位按账号而非房间身份鉴权，命令直接走 ws，不套多人房那份注入房号与会话凭据的 sendCommand。
   */
  const query = <TResult>(
    cache: QueryReuseCache<TResult>,
    key: string,
    load: () => Promise<{ results: TResult }>
  ) => cache.run(key, async () => (await load()).results);

  return {
    ready: false,
    syncFailed: false,
    syncRetrying: false,
    state: null,
    profile: null,
    profileLoading: false,
    profileFailed: false,
    historyLoading: false,
    leaderboard: null,
    leaderboardLoading: false,
    pending: {},
    attach: (mode = "play") => {
      const generation = commandGeneration;
      attachCount += 1;
      // 只读查看的连接不是排位连接，服务端不会推排位状态，也不能发状态请求（它要过客户端准入）。
      if (mode === "view") {
        if (!unsubscribeStatus)
          unsubscribeStatus = ws.onStatus((connected) => handleViewStatus(generation, connected));
      } else {
        if (!unsubscribeMessage)
          unsubscribeMessage = ws.onMessage((message) => handleRankedMessage(generation, message));
        // 已连接时 onStatus 注册即回调「已连上」并取状态；没连上就等真正连上再取，
        // 不发一条注定以「未连接」失败的请求，免得页面先闪一次失败说明。
        if (!unsubscribeStatus)
          unsubscribeStatus = ws.onStatus((connected) => handleRankedStatus(generation, connected));
      }
      return () => {
        attachCount = Math.max(0, attachCount - 1);
        if (attachCount > 0) return;
        commandGeneration += 1;
        unsubscribeMessage?.();
        unsubscribeStatus?.();
        unsubscribeMessage = null;
        unsubscribeStatus = null;
        rawState = null;
        stateRevision = undefined;
        profileRefreshQueued = false;
        // 释放把节流放开：下一次进入页面必须能重新发一条状态请求。
        cancelStatusRecovery();
        rankedConnected = false;
        syncPending = false;
        set({
          ready: false,
          syncFailed: false,
          syncRetrying: false,
          state: null,
          // 换号后再进页面不能短暂显示上一个账号的战绩与榜单。
          profile: null,
          profileLoading: false,
          profileFailed: false,
          leaderboard: null,
          pending: {},
          historyLoading: false,
          leaderboardLoading: false,
        });
      };
    },
    retryStatus: () => requestStatus("retry"),
    queue: async () => {
      await runAction("queue", "cee.ranked.queue", {});
    },
    cancel: async () => {
      await runAction("cancel", "cee.ranked.cancel", {});
    },
    playBot: async () => {
      await runAction("playBot", "cee.ranked.playBot", {});
    },
    guess: (characterId) => runAction("guess", "cee.ranked.guess", { characterId }),
    surrender: async () => {
      await runAction("surrender", "cee.ranked.surrender", {});
    },
    exit: async () => {
      await runAction("exit", "cee.ranked.exit", {});
    },
    leave: async () => {
      await runAction("leave", "cee.ranked.leave", {});
    },
    loadProfile: () => fetchProfile(false),
    loadMoreHistory: async () => {
      const { profile, historyLoading } = get();
      const last = profile?.recent.at(-1);
      if (historyLoading || !profile?.recentHasMore || !last) return;
      const generation = commandGeneration;
      const epoch = accountEpoch;
      set({ historyLoading: true });
      try {
        const page = await ws.send("cee.ranked.history", { before: last.endedAt });
        const current = get().profile;
        // 翻页途中资料被刷新（刚结算完一场）：新资料已从第一页重来，旧游标的这一页丢掉。
        if (!ownsQuery(generation, epoch) || current?.recent.at(-1)?.seriesId !== last.seriesId)
          return;
        const seen = new Set(current.recent.map((entry) => entry.seriesId));
        set({
          profile: {
            ...current,
            recent: [
              ...current.recent,
              ...page.entries.filter((entry) => !seen.has(entry.seriesId)),
            ],
            recentHasMore: page.hasMore,
          },
        });
      } catch (error) {
        if (ownsQuery(generation, epoch)) reportFailure(error);
      } finally {
        if (ownsQuery(generation, epoch)) set({ historyLoading: false });
      }
    },
    loadLeaderboard: async () => {
      if (get().leaderboardLoading) return;
      const generation = commandGeneration;
      const epoch = accountEpoch;
      set({ leaderboardLoading: true });
      try {
        const leaderboard = await ws.send("cee.ranked.leaderboard", {});
        if (ownsQuery(generation, epoch)) set({ leaderboard });
      } catch (error) {
        if (ownsQuery(generation, epoch)) reportFailure(error);
      } finally {
        if (ownsQuery(generation, epoch)) set({ leaderboardLoading: false });
      }
    },
    searchCharacters: (keyword) =>
      query(rankedCharacterSearchCache, keyword, () =>
        ws.send("cee.ranked.characterSearch", { keyword })
      ),
    searchSubjects: (keyword) =>
      query(rankedSubjectSearchCache, keyword, () =>
        ws.send("cee.ranked.subjectSearch", { keyword })
      ),
    loadSubjectCharacters: (subjectId) =>
      query(rankedSubjectCharactersCache, String(subjectId), () =>
        ws.send("cee.ranked.subjectCharacters", { subjectId })
      ),
    // 取图要回源上游，耗时由服务端决定：不设客户端超时，与多人房的图片命令同一口径。
    characterImage: async (characterId, size) => {
      const { imageUrl } = await ws.send(
        "cee.ranked.characterImage",
        { characterId, size },
        { timeout: 0 }
      );
      return imageUrl;
    },
  };
});

// 账号变化（退出、换号登录）时清掉依赖账号的数据；排位页即使没有挂着也要清，下次进入才不会先闪出旧账号的战绩。
useAccountStore.subscribe((state, previous) => {
  if (state.profile?.id === previous.profile?.id) return;
  accountEpoch += 1;
  cancelStatusRecovery();
  profileRefreshQueued = false;
  useCEERankedStore.setState({
    profile: null,
    profileLoading: false,
    profileFailed: false,
    leaderboard: null,
    leaderboardLoading: false,
    historyLoading: false,
  });
});
