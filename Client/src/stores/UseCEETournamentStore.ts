import { create } from "zustand";
import type {
  CEETournamentArchivePage,
  CEETournamentListEntry,
  CEETournamentLobbyView,
  CEETournamentMatchView,
  CEETournamentPredictionsView,
  CEETournamentSelfView,
  CEETournamentStatsView,
  CEETournamentView,
  CEETournamentWalletView,
  ServerMessage,
} from "@bakagame/shared";
import { consumeStateSync } from "@bakagame/shared/values";
import * as ws from "@/lib/CEEWs";
import { createStateWatch, type StateWatchView } from "@/lib/StateWatch";
import { isProtocolError, type ProtocolError } from "@/lib/WebsocketClient";
import { useAccountStore } from "./UseAccountStore";

export interface CEETournamentMatchTarget {
  tournamentId: string;
  matchId: string;
}
/** 赛事页里点开才要数据的两页。 */
export type CEETournamentPanel = "stats" | "predictions";
/** 已结束赛事分两份翻：全部的，与只看官方的。 */
export type CEETournamentArchiveKind = "all" | "official";
export interface CEETournamentArchive {
  tournaments: CEETournamentListEntry[];
  next: CEETournamentArchivePage["next"];
  status: "idle" | "loading" | "ready" | "failed";
}

/** 跟着赛事页一起推来的几份：没有自己的打开命令，对不上时重新要所属的那一份。 */
interface Followed {
  /** 本人在这个赛事里的身份与名单上的一行。 */
  self: CEETournamentSelfView | null;
  stats: CEETournamentStatsView | null;
  predictions: CEETournamentPredictionsView | null;
  /** 本人的钱包；没登录为 null。 */
  wallet: CEETournamentWalletView | null;
}

export interface CEETournamentStore extends Followed {
  lobby: StateWatchView<CEETournamentLobbyView>;
  archive: Record<CEETournamentArchiveKind, CEETournamentArchive>;
  /** 正开着的赛事页。 */
  tournament: StateWatchView<CEETournamentView>;
  /** 「数据」或「立刻捡钱」没要到的原因。 */
  panelError: ProtocolError | null;
  /** 正开着的对局：观战页签、对局页与直播画面共用，同一条连接同时只进一场。 */
  match: StateWatchView<CEETournamentMatchView>;
  /** 以下几个 watch 都返回停止函数；断线不必停止，重连自动重新打开。 */
  watchLobby: () => () => void;
  watchTournament: (tournamentId: string) => () => void;
  /** 只在开着赛事页时有用；赛事重新打开后自动再要一次。 */
  watchPanel: (panel: CEETournamentPanel) => () => void;
  watchMatch: (target: CEETournamentMatchTarget) => () => void;
  retryLobby: () => void;
  retryTournament: () => void;
  retryPanel: () => void;
  retryMatch: () => void;
  /** 取已结束赛事的第一页，或接着往前翻。 */
  loadArchive: (kind: CEETournamentArchiveKind, more?: boolean) => Promise<void>;
}

const EMPTY = { view: null, live: false, lostAt: null, error: null, gone: false } as const;
const NOT_FOLLOWED: Followed = { self: null, stats: null, predictions: null, wallet: null };
const EMPTY_ARCHIVE: CEETournamentArchive = { tournaments: [], next: null, status: "idle" };
const NO_ARCHIVE = { all: EMPTY_ARCHIVE, official: EMPTY_ARCHIVE };

/** 赛事或对局不在了；服务端对没有观看权限的人也回这两个。 */
const MISSING_CODES: ReadonlySet<string> = new Set(["TOURNAMENT_NOT_FOUND", "MATCH_NOT_FOUND"]);
const missing = ({ code }: ProtocolError) => MISSING_CODES.has(code);

/** 账号换了：上一个账号看到的都作废，在途的翻页回包也不再收。 */
let accountEpoch = 0;

// ---------- 大厅 ----------

const LOBBY = "lobby";
const lobbyWatch = createStateWatch<CEETournamentLobbyView, typeof LOBBY>({
  event: "cee.tournament.lobby",
  open: () => ws.send("cee.tournament.lobbyOpen", {}),
  close: () => ws.send("cee.tournament.lobbyClose", {}),
  matches: () => true,
  missing: () => false,
  publish: (patch) => {
    const { lobby, archive, loadArchive } = useCEETournamentStore.getState();
    useCEETournamentStore.setState({ lobby: { ...lobby, ...patch } });
    if (!lobby.view || !patch.view) return;
    // 有赛事从大厅里消失，多半是打完了：翻开过的已结束列表跟着更新。
    const left = new Set(patch.view.tournaments.map(({ id }) => id));
    if (lobby.view.tournaments.every(({ id }) => left.has(id))) return;
    for (const kind of ["all", "official"] as const)
      if (archive[kind].status === "ready") void loadArchive(kind);
  },
  onMessage: ws.onMessage,
  onStatus: ws.onStatus,
});

// ---------- 赛事页 ----------

/** 用订阅本身区分前后两次打开同一页，旧页面的清理不能关掉新的一次。 */
let wantedPanel: { panel: CEETournamentPanel } | null = null;
let panelReady = false;
let panelRequest: symbol | null = null;
async function requestPanel(): Promise<void> {
  if (!panelReady) return;
  const panel = wantedPanel?.panel ?? null;
  const request = (panelRequest = Symbol("panel"));
  try {
    await ws.send("cee.tournament.panel", { panel });
    if (request === panelRequest) useCEETournamentStore.setState({ panelError: null });
  } catch (error) {
    if (!panel || request !== panelRequest) return;
    const panelError = isProtocolError(error)
      ? error
      : { code: "UNKNOWN", message: "打开失败，请稍后重试" };
    useCEETournamentStore.setState({ panelError });
  }
}

const tournamentWatch = createStateWatch<CEETournamentView, string>({
  event: "cee.tournament.state",
  open: (tournamentId) => ws.send("cee.tournament.open", { tournamentId }),
  onOpened: () => {
    // 每次打开都会收回旧面板。只等当前赛事成功，不等上一个赛事的回包。
    panelReady = true;
    if (wantedPanel) void requestPanel();
  },
  onRelatedMessage: follow,
  close: () => ws.send("cee.tournament.close", {}),
  matches: (view, tournamentId) => view.id === tournamentId,
  missing,
  publish: (patch) => {
    if (patch.live === false) {
      panelReady = false;
      panelRequest = null;
      baselines.clear();
    }
    useCEETournamentStore.setState(({ tournament }) => ({
      tournament: { ...tournament, ...patch },
    }));
  },
  onMessage: ws.onMessage,
  onStatus: ws.onStatus,
});

const FOLLOWED_EVENTS: Record<string, keyof Followed> = {
  "cee.tournament.self": "self",
  "cee.tournament.stats": "stats",
  "cee.tournament.predictions": "predictions",
  "cee.tournament.wallet": "wallet",
};
/** 各份差量的基线。 */
type FollowedView = NonNullable<Followed[keyof Followed]>;
const baselines = new Map<
  keyof Followed,
  { raw: FollowedView | null; revision: number | undefined }
>();
function follow(message: ServerMessage, tournamentId: string): void {
  if (message.type !== "event") return;
  const key = FOLLOWED_EVENTS[message.event];
  if (!key) return;
  const baseline = baselines.get(key);
  const { state, revision, needsFullSync } = consumeStateSync<FollowedView>(
    baseline?.raw ?? null,
    baseline?.revision,
    message.payload
  );
  if (needsFullSync) {
    baselines.delete(key);
    if (key === "self") tournamentWatch.retry();
    else if (wantedPanel) void requestPanel();
    return;
  }
  // 身份先于赛事主状态到达，按订阅目标核对，旧赛事的全量也不能接管差量基线。
  if (state && state.tournamentId !== tournamentId) return;
  baselines.set(key, { raw: state ?? null, revision });
  // 「数据」与「立刻捡钱」收起时服务端推来空的：手上的留着，填到一半的都还在，回来也不必从骨架开始。
  if (!state && key !== "self") return;
  // 事件与视图的对应由上面的表保证。
  useCEETournamentStore.setState({ [key]: state ?? null } as Partial<Followed>);
}

// ---------- 已结束的赛事 ----------

type ArchiveRange = Pick<CEETournamentArchive, "tournaments" | "next">;
const appendPage = (current: ArchiveRange, page: CEETournamentArchivePage): ArchiveRange => ({
  tournaments: [...current.tournaments, ...page.tournaments],
  next: page.next,
});
/** 重新取过的第一页接上已经往前翻出来的，正看着的位置不丢；中间断开了一截的，从头看起。 */
function renewPage(current: ArchiveRange, page: CEETournamentArchivePage): ArchiveRange {
  const last = page.tournaments.at(-1);
  const seam = current.tournaments.findIndex(({ id }) => id === last?.id);
  const earlier = seam < 0 ? [] : current.tournaments.slice(seam + 1);
  return earlier.length
    ? { tournaments: [...page.tournaments, ...earlier], next: current.next }
    : { tournaments: page.tournaments, next: page.next };
}

// ---------- 对局 ----------

const matchWatch = createStateWatch<CEETournamentMatchView, CEETournamentMatchTarget>({
  event: "cee.tournament.match",
  open: (target) => ws.send("cee.tournament.matchOpen", target),
  close: () => ws.send("cee.tournament.matchClose", {}),
  matches: (view, target) =>
    view.id === target.matchId && view.tournamentId === target.tournamentId,
  missing,
  publish: (patch) =>
    useCEETournamentStore.setState(({ match }) => ({ match: { ...match, ...patch } })),
  onMessage: ws.onMessage,
  onStatus: ws.onStatus,
});

export const useCEETournamentStore = create<CEETournamentStore>((set, get) => ({
  ...NOT_FOLLOWED,
  lobby: EMPTY,
  archive: NO_ARCHIVE,
  tournament: EMPTY,
  panelError: null,
  match: EMPTY,
  watchLobby: () => lobbyWatch.watch(LOBBY),
  watchTournament: (tournamentId) => {
    if (get().tournament.view?.id !== tournamentId) set(NOT_FOLLOWED);
    return tournamentWatch.watch(tournamentId);
  },
  watchPanel: (panel) => {
    const subscription = { panel };
    wantedPanel = subscription;
    set({ panelError: null });
    void requestPanel();
    return () => {
      if (wantedPanel !== subscription) return;
      wantedPanel = null;
      void requestPanel();
    };
  },
  watchMatch: matchWatch.watch,
  retryLobby: lobbyWatch.retry,
  retryTournament: tournamentWatch.retry,
  retryPanel: () => void requestPanel(),
  retryMatch: matchWatch.retry,
  loadArchive: async (kind, more = false) => {
    const current = get().archive[kind];
    if (current.status === "loading" || (more && !current.next)) return;
    const epoch = accountEpoch;
    const publish = (patch: Partial<CEETournamentArchive>) => {
      if (epoch !== accountEpoch) return;
      set(({ archive }) => ({ archive: { ...archive, [kind]: { ...archive[kind], ...patch } } }));
    };
    publish({ status: "loading" });
    try {
      const page = await ws.send("cee.tournament.archive", {
        official: kind === "official",
        before: more ? current.next : null,
      });
      publish({
        ...(more ? appendPage(current, page) : renewPage(current, page)),
        status: "ready",
      });
    } catch {
      // 失败由列表自己给说明与重试，已经翻出来的留着。
      publish({ status: "failed" });
    }
  },
}));

useAccountStore.subscribe((state, previous) => {
  // 首屏才读出是谁不算换账号：连接握手时已经带着这个身份，之后也不会重连，清掉就没人再去取。
  if (previous.status === "loading" || state.profile?.id === previous.profile?.id) return;
  accountEpoch += 1;
  lobbyWatch.reset();
  tournamentWatch.reset();
  matchWatch.reset();
  useCEETournamentStore.setState({ ...NOT_FOLLOWED, archive: NO_ARCHIVE, panelError: null });
});
