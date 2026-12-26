/**
 * 客户端通道探测：桌面/移动外壳（BakaGame 客户端）在页面加载前把一份只读身份挂到
 * `window.__BAKA_CHANNEL__` 上；网页里没有这个对象。
 *
 * 请勿逆向或篡改原生桥、注入脚本或伪造客户端身份。发现安全问题请联系项目维护者。
 *
 * 前端只做**存在性探测**——「有 = 原生客户端，无 = 网页」——绝不读取或调用其中的签名、
 * 自检等能力。凭据校验由服务端在握手里完成，客户端这边不反编译、不绕过完整性检查，
 * 也不代为生成签名（见 AGENTS.md 的客户端完整性边界）。握手时唯一读取的是壳已经自己
 * 签好的 `channelTicket`：票由壳生成、由服务端消费，前端只是把它拼进 URL。
 */

export type BakaClientType = "web" | "desktop" | "mobile";

/** 外壳注入的只读身份；`selfCheck` 属于原生成对能力，前端从不调用。签名能力不在页面可见的对象上。 */
export interface BakaChannelIdentity {
  clientType: BakaClientType;
  platform: string;
  clientVersion: string;
  /** 壳签好的一次性握手票据；无票时为空串或缺省。前端只读不用，读一次即作废。 */
  channelTicket?: string;
  selfCheck?: () => Promise<object>;
  /** 窗口级防截屏开关；旧版壳没有该方法，调用方需容忍缺省。 */
  setSecureScreen?: (enabled: boolean) => void;
}

declare global {
  interface Window {
    /** 原生外壳注入；网页里为 `undefined`。 */
    __BAKA_CHANNEL__?: BakaChannelIdentity;
  }
}

/** 只读地取外壳身份；没有注入即网页环境，返回 `undefined`。 */
export const bakaChannel = (): BakaChannelIdentity | undefined =>
  typeof window === "undefined" ? undefined : window.__BAKA_CHANNEL__;

/** 是否运行在原生客户端里（存在性探测，不看内容）。 */
export const isBakaClient = (): boolean => bakaChannel() !== undefined;

/** 展示用的客户端类型：无外壳即网页。 */
export const bakaClientType = (): BakaClientType => bakaChannel()?.clientType ?? "web";

/**
 * 把客户端类型写到 `<html data-surface>`，供样式按壳区分（如移动壳关掉游戏界面的长按选字，见 index.css）。
 * 壳身份在页面脚本之前就已注入，入口调用一次即可。
 */
export const applySurfaceAttribute = (): void => {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.surface = bakaClientType();
};

/**
 * 切换原生壳的窗口级防截屏。
 *
 * 仅在已经开始的反作弊对局中启用，准备、结算和其他页面必须允许正常截图分享。
 * 网页端没有壳对象，静默无操作；旧版壳没有该方法时同样跳过。
 */
export const setSecureScreen = (enabled: boolean): void => {
  try {
    bakaChannel()?.setSecureScreen?.(enabled);
  } catch {
    // 旧壳或平台没有可用的窗口保护时，仍须允许玩家进房、结算与离开。
  }
};

/**
 * 等票时轮询壳的间隔：壳的票是同步 getter，读一次有票就又快又省，没有票也不该空转。
 */
const TICKET_WAIT_POLL_MS = 50;
/** 壳交出票时可能只剩到期余量。交接要短于该余量，慢重连改读壳已补好的下一张。 */
const TICKET_HANDOFF_MAX_AGE_MS = 4_000;

const stamp = () => ({ wall: Date.now(), mono: performance.now() });
// 单调时钟防回拨，墙钟差值覆盖系统休眠期间暂停的单调时钟。
const elapsed = (start: ReturnType<typeof stamp>) =>
  Math.max(Date.now() - start.wall, performance.now() - start.mono, 0);

let handoff:
  { shell: BakaChannelIdentity; ticket: string; received: ReturnType<typeof stamp> } | undefined;
const pendingTicket = (shell: BakaChannelIdentity) =>
  handoff?.shell === shell && elapsed(handoff.received) < TICKET_HANDOFF_MAX_AGE_MS
    ? handoff.ticket
    : undefined;
let handshakeTicketAttached = false;

/** 最近一次握手是否真的带上了票——服务端只认「本连接验过票」，这是客户端唯一能自查的部分。 */
export const lastHandshakeHadTicket = (): boolean => handshakeTicketAttached;

const takeChannelTicket = (): string => {
  const shell = bakaChannel();
  const held = shell && pendingTicket(shell);
  handoff = undefined;
  return held ?? shell?.channelTicket ?? "";
};

/**
 * 有界地等壳签出一张票（移动端首次要先用设备密钥注册，可能比页面建连慢）。
 *
 * 等到的票只交给下一次 `bakaChannelQuery()`，读走即清：它不是缓存，也不跨连接复用。
 * 超过时限仍没有票就返回 `false`，由调用方决定是延后建连还是给出可重试的错误。
 */
export const waitForChannelTicket = async (timeoutMs: number): Promise<boolean> => {
  const shell = bakaChannel();
  if (!shell) return false;
  if (pendingTicket(shell)) return true;
  handoff = undefined;
  const started = stamp();
  for (;;) {
    if (bakaChannel() !== shell) return false;
    const ticket = shell.channelTicket;
    if (ticket) {
      handoff = { shell, ticket, received: stamp() };
      return true;
    }
    if (elapsed(started) >= timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, TICKET_WAIT_POLL_MS));
  }
};

/**
 * 追加到 `/api/ws` 上的握手查询串。
 *
 * 只在原生客户端里带上：`CEEPlayerSchemas` 是 strict 的，进房载荷塞不下这些字段，
 * 而共享的 `WebSocketClient` 只是把 `path` 原样拼进 URL、没有首帧注册机制——所以握手
 * 查询串是不改动公共客户端的最小通道。网页环境返回空串，服务端据此判定「无通道证明」。
 *
 * **必须在每次建连时调用**，不能把结果缓存成字符串：`ticket` 是一次性的（服务端 30 秒
 * TTL、用过即焚），壳那边读一次就作废并补签下一张。构造时读一次会让所有重连带上废票，
 * 反作弊房里的断线重连因此全部进不来。握手 URL 只携带 `ticket`：客户端类型与版本由
 * 服务端验票后从设备表得出（项目约定版本/客户端类型判定归服务端权威），自报明文放进
 * URL 没有任何消费方，留着只会被后来者误当身份。
 */
export const bakaChannelQuery = (): string => {
  const ticket = takeChannelTicket();
  handshakeTicketAttached = ticket.length > 0;
  if (!ticket) return "";
  return `?ticket=${encodeURIComponent(ticket)}`;
};
