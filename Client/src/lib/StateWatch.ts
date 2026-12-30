import type { ServerMessage } from "@bakagame/shared";
import { consumeStateSync } from "@bakagame/shared/values";
import { isProtocolError, type ProtocolError } from "@/lib/WebsocketClient";
import { serverNow } from "@/stores/UseServerClock";

/** 「打开后随改动推送」的一份服务端状态在本机的样子。 */
export interface StateWatchView<T> {
  /** 最近一份完整状态。断线后留着只读展示，重连取回全量再整份替换。 */
  view: T | null;
  /** 手上这份正跟着推送更新。断线、或重新打开还没成功时为假：看得见，但不能照着它操作。 */
  live: boolean;
  /** 手上这份从哪一刻起不再更新：断线、或重新打开失败。正跟着更新、或手上没有内容时为 null。 */
  lostAt: number | null;
  /** 打开失败的原因；重新打开或拿到状态时撤下。 */
  error: ProtocolError | null;
  /** 内容不在了，或本人不再能看，再试也没有结果。打开时就被拒的，原因在 `error` 里。 */
  gone: boolean;
}

export interface StateWatchOptions<T, Target> {
  event: string;
  /** 发出打开命令。服务端先推一份全量、再回包。 */
  open: (target: Target) => Promise<unknown>;
  /** 只在当前订阅拿到全量且打开成功后通知，供依赖它的订阅使用。 */
  onOpened?: () => void;
  /** 同一次订阅的其他推送，跟主状态一起换目标、断线与失效。 */
  onRelatedMessage?: (message: ServerMessage, target: Target) => void;
  close: () => Promise<unknown>;
  /** 推来的状态是不是要看的那一份：连着换看两份时，前一份晚到的帧要丢掉。 */
  matches: (view: T, target: Target) => boolean;
  /** 打开失败是因为内容不在了或没有权限：旧内容随之撤下。其余失败可以重试，旧内容先留着。 */
  missing: (error: ProtocolError) => boolean;
  publish: (patch: Partial<StateWatchView<T>>) => void;
  onMessage: (handler: (message: ServerMessage) => void) => () => void;
  onStatus: (handler: (connected: boolean) => void) => () => void;
}

export interface StateWatch<Target> {
  /** 开始看一份状态，返回停止函数。同时只看一份：后来的顶掉前面的，前面那次的停止随之失效。 */
  watch: (target: Target) => () => void;
  /** 打开失败后由玩家触发，再试一次。 */
  retry: () => void;
  /** 忘掉手上的内容：换了账号，上一个账号看到的不能再拿出来。正在看的由重连重新取回。 */
  reset: () => void;
}

const MISSING: ProtocolError = { code: "STATE_MISSING", message: "暂时读不到内容，请重试" };
const FAILED: ProtocolError = { code: "UNKNOWN", message: "打开失败，请稍后重试" };

/**
 * 打开、断线重开、差量基线与关闭的公共实现。
 * 旧连接的回包与差量都不能当作新连接的基线：每次打开先清空基线，只认之后到的全量。
 */
export function createStateWatch<T extends object, Target>(
  options: StateWatchOptions<T, Target>
): StateWatch<Target> {
  let current: symbol | null = null;
  let retryCurrent = () => {};
  let resetCurrent = () => {};
  /** 最近交出去的状态：同一份重新打开时留着先看，换看另一份就撤下。 */
  let shown: T | null = null;
  let lostAt: number | null = null;
  const show = (view: T | null, state: Partial<StateWatchView<T>> = {}) => {
    shown = view;
    if (!view || state.live) lostAt = null;
    options.publish({ view, live: false, lostAt, error: null, gone: false, ...state });
  };
  /** 不再更新了：记下最早的那一刻，反复重连不往后挪。 */
  const lose = (state: Partial<StateWatchView<T>> = {}) => {
    if (shown) lostAt ??= serverNow();
    options.publish({ live: false, lostAt, ...state });
  };

  const watch = (target: Target) => {
    const own = Symbol("watch");
    current = own;
    const active = () => current === own;
    // 上次留下的先拿出来看，多半一眨眼就换成新的；没连上、或没能重新打开时再说它停在哪一刻。
    show(shown && options.matches(shown, target) ? shown : null, { lostAt: null });
    let connected = false;
    let raw: T | null = null;
    let revision: number | undefined;
    /** 在途的打开请求；为空时才认差量对不上、状态被收回。 */
    let opening: symbol | null = null;
    const dropBaseline = () => {
      raw = null;
      revision = undefined;
    };
    resetCurrent = () => {
      connected = false;
      opening = null;
      dropBaseline();
    };

    const open = async () => {
      const attempt = Symbol("open");
      opening = attempt;
      // 差量断档或主动重开时，先把正在更新的旧画面转成只读。
      if (raw) lose({ error: null, gone: false });
      else options.publish({ error: null, gone: false });
      dropBaseline();
      let failure: ProtocolError | null = null;
      try {
        await options.open(target);
        if (!raw) failure = MISSING;
      } catch (error) {
        failure = isProtocolError(error) ? error : FAILED;
      }
      if (!active() || opening !== attempt) return;
      opening = null;
      if (!failure) return options.onOpened?.();
      if (options.missing(failure)) show(null, { error: failure, gone: true });
      else lose({ error: failure });
    };

    const stopMessages = options.onMessage((message) => {
      if (!active() || !connected || message.type !== "event") return;
      if (message.event !== options.event) return options.onRelatedMessage?.(message, target);
      const result = consumeStateSync<T>(raw, revision, message.payload);
      if (result.needsFullSync) {
        // 全量比打开回包先到。全量之后再断档，不能继续等已经发完数据的旧请求。
        if (!opening || raw) void open();
        return;
      }
      const next = result.state ?? null;
      if (!next) {
        // 换看另一份时，关掉前一份的空状态会晚到：打开请求还在途，不是这一份被收回。
        if (opening) return;
        raw = null;
        revision = result.revision;
        show(null, { gone: true });
        return;
      }
      if (!options.matches(next, target)) return;
      raw = next;
      revision = result.revision;
      show(next, { live: true });
    });
    // 已连接时注册即回调一次：没连上就等连上再打开，不发一条注定失败的请求。
    const stopStatus = options.onStatus((next) => {
      connected = next;
      opening = null;
      if (!active()) return;
      if (next) void open();
      else {
        dropBaseline();
        lose();
      }
    });
    // 没连上时注册不会回调：上次留下的从离开起就没再更新，和看着时断线一样说明。
    if (!connected) lose();
    retryCurrent = () => {
      if (active() && connected && !opening) void open();
    };

    return () => {
      stopMessages();
      stopStatus();
      if (!active()) return;
      current = null;
      // 不再收推送，手上的就停在这一刻。
      if (shown) lostAt ??= serverNow();
      // 失败与「不在了」只属于这一次：换看另一份时，第一帧不能从上一份的结论开始。
      options.publish({ live: false, error: null, gone: false });
      // 离开页面时顺手关掉；断线或已经失效都等同于关掉了。
      if (connected) options.close().catch(() => undefined);
    };
  };

  return {
    watch,
    retry: () => retryCurrent(),
    reset: () => {
      resetCurrent();
      show(null);
    },
  };
}
