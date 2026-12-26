import { AsyncLocalStorage } from "node:async_hooks";
import { isIP } from "node:net";
import { LRUCache } from "lru-cache";
import type { EventLogger } from "../EventLogger";
import { countServerMetric } from "../Sentry";
import { stableStringify } from "../JsonReaders";
import { randomChineseIp, type ChinaIpRange } from "./ChinaIpRanges";
import { fingerprintCookie } from "./MusicCredential";
import { resolvePlatformCookie } from "./MusicCookieResolver";
import type { MusicPlatform } from "./MusicProvider";

/** 把凭据窄化成组合包形态；裸字符串与非对象凭据都走 `false` 分支。 */
const isCookieRecord = (cookie: unknown): cookie is Record<string, unknown> =>
  typeof cookie === "object" && cookie !== null;

/**
 * 玩家级 IP 归属。
 *
 * 匿名请求没有 cookie 可区分身份，必须按玩家分桶：全部落在同一个 `"anonymous"` scope 上
 * 就会共享伪装 IP 与限流配额，一个人打满、全服跟着 405。应用层在处理每条 WS 命令时把
 * 连接标识放进这里。用 `AsyncLocalStorage` 而不是给每个 provider 方法加参数：调用链很深，
 * 逐个透传签名会把「玩家身份」这一件事扩散到每一层。
 */
export const musicIpScope = new AsyncLocalStorage<string>();

/**
 * 账号所属访问与发起操作的玩家可能不同。真实地址只沿当前账号的异步调用传播，
 * 不拼进作用域、缓存键或日志；每次租约、每次换号都重新建立归属。
 */
const neteaseOwnerIp = new AsyncLocalStorage<string | undefined>();
export const currentNeteaseOwnerIp = () => neteaseOwnerIp.getStore();

export const withNeteaseOwnerIp = <T>(clientIp: string | undefined, task: () => T): T => {
  const ip = clientIp?.trim();
  return neteaseOwnerIp.run(ip && isIP(ip) ? ip : undefined, task);
};

/** 匿名（无 cookie、且不在玩家作用域内）请求的 IP 归属，主要覆盖预热与后台任务。 */
export const IP_SCOPE_ANONYMOUS = "anonymous";

export const isAnonymousMusicScope = (scope: string) =>
  scope === IP_SCOPE_ANONYMOUS || scope.startsWith("player:");

/**
 * 显式声明「本次调用属于后台任务，按共享匿名出口工作」。
 *
 * 与「忘记包作用域」区分开是有意为之：后者是一条新调用链的配置错误，要靠告警暴露；
 * 前者是设计如此（预热、缓存维护没有玩家上下文），不该占用同一条告警的额度。
 */
export const runWithAnonymousMusicIpScope = <T>(task: () => Promise<T>): Promise<T> =>
  withNeteaseOwnerIp(undefined, () => musicIpScope.run(IP_SCOPE_ANONYMOUS, task));

/**
 * 伪装出口 IP 的缓存上限。
 *
 * 只有匿名连接的地址会进入这张表，账号主人的地址不在这里缓存。
 */
const IP_SCOPE_MAX_ENTRIES = 4096;

/**
 * 「缺少玩家作用域」这条降级的告警最小间隔。
 *
 * 满载时每条匿名请求都会命中它，逐条 warn 会把日志刷成噪声、反而盖掉真正的故障；
 * 口径与服务端采集链路的故障上报一致：每一次都计数，聚合告警按间隔限频。
 */
const IP_SCOPE_FALLBACK_WARN_INTERVAL_MS = 60_000;
/** 无域调用次数指标：告警限频之后仍然能看出「这条链路一直在降级」。 */
const IP_SCOPE_FALLBACK_METRIC = "bakagame.music.ip_scope_fallback";

/** 二维码会话的有效期：开完不扫的会话超过这个时长就丢弃，避免分桶无限堆积。 */
const QR_LOGIN_SCOPE_TTL_MS = 10 * 60_000;

interface MusicIpScopeRegistryOptions {
  now: () => number;
  /** 随机源；`nextFloat` 缺省时回落 `Math.random`。 */
  random: { nextFloat?: () => number };
  /** CN IP 段数据，由调用方读出后注入。 */
  chinaIpRanges: readonly ChinaIpRange[];
  /** 组合凭据（`{ netease, qq }` 形态）里属于本平台的键名。 */
  platformKey: MusicPlatform;
  /** 作用域缺失降级的告警出口。 */
  logger?: EventLogger;
}

/** 凭据和扫码会话各自限流。随机地址仅保留给匿名访问。 */
export class MusicIpScopeRegistry {
  private readonly ipByScope = new LRUCache<string, string>({ max: IP_SCOPE_MAX_ENTRIES });
  private readonly chinaIpRanges: readonly ChinaIpRange[];
  // 按二维码分开保存握手地址，避免同时扫码的玩家互相覆盖。
  private readonly qrLoginScopes = new Map<
    string,
    { scope: string; ownerIp?: string; createdAt: number }
  >();
  private readonly now: () => number;
  private readonly random: { nextFloat?: () => number };
  private readonly platformKey: MusicPlatform;
  private readonly logger?: EventLogger;
  // 首条「缺少玩家作用域」告警必须在第一次降级时就发出，所以初值设为「早就过期的间隔之前」。
  private lastIpScopeFallbackWarnAt = Number.NEGATIVE_INFINITY;

  constructor(options: MusicIpScopeRegistryOptions) {
    this.now = options.now;
    this.random = options.random;
    this.chinaIpRanges = options.chinaIpRanges;
    this.platformKey = options.platformKey;
    this.logger = options.logger;
  }

  /**
   * 解析一次请求应当使用的 IP 归属，优先级从高到低：
   *
   * 1. `loginScope` —— 扫码登录会话。整条链路（创建二维码 → 轮询 → 设备上报 → 状态校验）
   *    必须共用同一个 IP，否则登录态一建立就漂移。只有**显式属于某个扫码会话**的请求才走它：
   *    若无条件优先，任意一人处于扫码等待期时，全进程所有房间、所有凭证的请求都会被带上
   *    那个会话的 IP，凭证与出口 IP 的绑定被整体破坏。
   * 2. `host:<cookie 摘要>` —— 带凭据的请求单独计限流，访问地址由当前号主决定。
   * 3. `player:<连接标识>` —— 匿名请求按玩家分桶，互不占用对方的限流配额。
   * 4. `anonymous` —— 没有玩家上下文的兜底。走到这一层说明整条调用链没被 `musicIpScope.run`
   *    包住，按降级上报（见 `reportMissingIpScope`），不再静默。
   */
  resolveIpScope(
    cookie?: string | Record<string, unknown>,
    loginScope?: string,
    endpoints?: readonly string[]
  ) {
    if (loginScope) return loginScope;
    const credential = this.cookieScope(cookie);
    if (credential !== IP_SCOPE_ANONYMOUS) return credential;
    const scope = musicIpScope.getStore();
    if (scope) return scope;
    this.reportMissingIpScope(endpoints);
    return IP_SCOPE_ANONYMOUS;
  }

  /**
   * 「作用域外调用」必须看得见：它和后台预热的显式共享出口不同，漏包作用域是配置错误，
   * 现场只会看到全服 405，看不到「匿名请求又挤回同一个出口」这层原因。
   * 每次降级都计数，聚合告警按固定间隔最多一条；上下文只带接口名这类无凭据字段。
   */
  private reportMissingIpScope(endpoints?: readonly string[]) {
    countServerMetric(IP_SCOPE_FALLBACK_METRIC, 1);
    const at = this.now();
    if (at - this.lastIpScopeFallbackWarnAt < IP_SCOPE_FALLBACK_WARN_INTERVAL_MS) return;
    this.lastIpScopeFallbackWarnAt = at;
    this.logger?.warn("音乐请求缺少玩家 IP 作用域，已回落共享匿名出口", {
      fallbackScope: IP_SCOPE_ANONYMOUS,
      ...(endpoints?.length ? { endpoints: [...endpoints] } : {}),
    });
  }

  /** 发送、限流和缓存按同一份凭据判断。保留扫码时的设备信息对象，只有另一平台的组合包按匿名处理。 */
  platformCookie(cookie: unknown) {
    if (typeof cookie === "string")
      return resolvePlatformCookie(cookie, this.platformKey)?.trim() || undefined;
    if (!isCookieRecord(cookie) || !Object.keys(cookie).length) return undefined;
    if (!("netease" in cookie || "qq" in cookie)) return cookie;
    const value = cookie[this.platformKey];
    return typeof value === "string" ? value.trim() || undefined : undefined;
  }

  /** 只有匿名作用域有随机地址。账号与扫码会话遇限流只退避。 */
  rotateScopeIp(scope?: string) {
    if (!scope || !isAnonymousMusicScope(scope)) return;
    this.ipByScope.delete(scope);
  }

  // 凭据只决定配额归属。对象做稳定序列化，不把真实 IP 放入可记录的作用域。
  cookieScope(cookie?: string | Record<string, unknown>) {
    const fingerprint = this.cookieFingerprint(cookie);
    return fingerprint ? `host:${fingerprint}` : IP_SCOPE_ANONYMOUS;
  }

  /** 凭据原文的稳定指纹（sha256 前 16 位）；无凭据时返回空串，供缓存键等场景复用。 */
  cookieFingerprint(cookie: unknown): string {
    const value = this.platformCookie(cookie);
    if (!value) return "";
    return fingerprintCookie(typeof value === "string" ? value : stableStringify(value));
  }

  // 每个 scope 只分配一次 IP、之后持续复用；命中即刷新最近使用，超限淘汰最久没用的。
  // IP 被替换的唯一入口是 `rotateScopeIp`（限流兜底），正常路径下同一 scope 不会漂移。
  ensureScopeIp(scope: string) {
    const existing = this.ipByScope.get(scope);
    if (existing) return existing;
    const ip = randomChineseIp(this.chinaIpRanges, this.random);
    this.ipByScope.set(scope, ip);
    return ip;
  }

  /** 登记一个扫码登录会话的出口归属（先清理过期会话，避免分桶无限堆积）。 */
  setLoginScope(key: string, scope: string) {
    this.pruneLoginScopes();
    this.qrLoginScopes.set(key, { scope, ownerIp: currentNeteaseOwnerIp(), createdAt: this.now() });
  }

  /** 读取二维码会话对应的出口归属；会话不存在或已过期返回 undefined。 */
  getLoginScope(key: string) {
    const entry = this.qrLoginScopes.get(key);
    if (!entry) return undefined;
    if (entry.createdAt < this.now() - QR_LOGIN_SCOPE_TTL_MS) {
      this.qrLoginScopes.delete(key);
      return undefined;
    }
    return entry;
  }

  /** 会话结束（授权成功或失败）后丢弃对应分桶。 */
  deleteLoginScope(key: string) {
    this.qrLoginScopes.delete(key);
  }

  /** 丢弃开完二维码却长时间不扫的会话，避免条目无限堆积。 */
  pruneLoginScopes() {
    const deadline = this.now() - QR_LOGIN_SCOPE_TTL_MS;
    for (const [key, entry] of this.qrLoginScopes) {
      if (entry.createdAt < deadline) this.qrLoginScopes.delete(key);
    }
  }
}
