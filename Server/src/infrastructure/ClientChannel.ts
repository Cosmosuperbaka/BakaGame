import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import {
  CLIENT_DEVICE_IDLE_RETENTION_MS,
  CLIENT_DEVICE_PURGE_INTERVAL_MS,
  CLIENT_INTEGRITY_LOG_INTERVAL_MS,
} from "../config/Constants";
import { AppError } from "../domain/Errors";
import { describeError } from "./EventLogger";
import { SlidingWindowRateLimiter } from "./RateLimiter";
import { compareDottedVersion } from "../shared/ModelValues";
import type { ClientChannelProof } from "../shared/Model";
import type { AndroidAttestationChecker } from "./AndroidAttestation";

/**
 * 客户端通道证明：壳（桌面 / 移动）用设备私钥签服务端发的挑战，服务端验签后发一次性 ticket，
 * ws 握手凭票写入 `ConnectionRecord.clientChannel`。
 * 约束写在 `Server/docs/ClientChannel.md`，字段与权重以本文件为准；改契约必须同步壳与文档。
 */
export const CLIENT_CHALLENGE_TTL_MS = 60_000;
export const CLIENT_TICKET_TTL_MS = 30_000;
/** 挑战与票都是短时内存态，必须有基数上限：伪造 clientId 不该让服务端按需扩张内存。 */
export const CLIENT_CHANNEL_PENDING_MAX = 10_000;

export type ClientKeyAlgorithm = "ed25519" | "ec-p256";
export type ClientAttestationLevel = "trusted" | "degraded" | "rejected";

/** 移动端注册时附带的一次性平台证明（桌面端没有平台级证明，不带该字段）。 */
export interface ClientAttestationReport {
  /** PEM 数组，叶子在前；Keystore 原样给出的链含根，接受裁掉根的写法。 */
  chain: string[];
  /** 设备生成密钥时喂给 `setAttestationChallenge` 的原始字节（base64）。 */
  attestationChallenge: string;
}

/** 校验器输入：额外带上本次注册的公钥，链必须能对得上它。 */
export interface ClientAttestationCheckInput extends ClientAttestationReport {
  publicKey: string;
}

export interface ClientSelfCheckReport {
  hardFail: string[];
  softFail: string[];
  keyProtection?: "hardware" | "software";
  attestationLevel?: ClientAttestationLevel;
}

export interface ClientRegisterInput {
  clientId?: string;
  clientType: ClientChannelProof["clientType"];
  platform: string;
  clientVersion: string;
  keyAlgorithm: ClientKeyAlgorithm;
  publicKey: string;
  selfCheck: ClientSelfCheckReport;
  attestation?: ClientAttestationReport;
}

export interface ClientAttestInput {
  clientId: string;
  challenge: string;
  signature: string;
  clientType: ClientChannelProof["clientType"];
  clientVersion: string;
  selfCheck: ClientSelfCheckReport;
}

export interface StoredClientDevice {
  clientId: string;
  clientType: ClientChannelProof["clientType"];
  platform: string;
  keyAlgorithm: ClientKeyAlgorithm;
  publicKey: string;
  keyProtection: "hardware" | "software";
  /** 服务端在注册时验出来的平台证明档位；缺省 = 没有平台证明（桌面端、未带链的移动端）。 */
  attestationLevel?: ClientAttestationLevel;
  registeredAt: number;
  lastSeenAt: number;
}

/** 只暴露四个动作：设备表在 MySQL，测试与本地用内存实现，判定逻辑不关心差异。 */
export interface ClientChannelStore {
  save(device: StoredClientDevice): Promise<void>;
  find(clientId: string): Promise<StoredClientDevice | undefined>;
  touch(clientId: string, at: number): Promise<void>;
  /** 删除最近活跃时间早于 `before` 的登记，返回删除条数。 */
  purgeIdle(before: number): Promise<number>;
}

export class InMemoryClientChannelStore implements ClientChannelStore {
  private readonly devices = new Map<string, StoredClientDevice>();
  async save(device: StoredClientDevice): Promise<void> {
    this.devices.set(device.clientId, device);
  }
  async find(clientId: string): Promise<StoredClientDevice | undefined> {
    return this.devices.get(clientId);
  }
  async touch(clientId: string, at: number): Promise<void> {
    const found = this.devices.get(clientId);
    if (found) this.devices.set(clientId, { ...found, lastSeenAt: at });
  }
  async purgeIdle(before: number): Promise<number> {
    let removed = 0;
    for (const [clientId, device] of this.devices) {
      if (device.lastSeenAt >= before) continue;
      this.devices.delete(clientId);
      removed += 1;
    }
    return removed;
  }
}

/**
 * 硬失败：完整性已被破坏，或有证据表明检测本身被动过手脚（检测跑不动 = 有人让它在跑不动）。
 * 软失败：可疑但不构成结论（父进程异常、devtools 打开、未知无障碍服务、分身工作资料）。
 * `mark`：既不是作弊证据也不能当成「检测跑过且干净」，放行但标 `suspect`；不与软失败累加。
 * `keyProtection = "software"`（DPAPI 不可用）不在这里，它是环境探测、不进清单。
 *
 * 词表必须两边都收：移动端报的 id 在服务端查不到就会撞上面那条失败关闭，
 * 结果是**每一个开了读屏或分身的正常安卓用户都被拒进反作弊房**。
 * 移动端不少 id 带 `:<细节>` 后缀（命中的包名、su 的路径），判定只认冒号前的稳定前缀，
 * 后缀原样留在 reason 里供日志与人工复核。
 */
export type SelfCheckWeight = "hard" | "soft" | "mark";

export const SELF_CHECK_WEIGHTS: Record<string, SelfCheckWeight> = {
  // —— 桌面：Desktop/src-tauri/src/selfcheck.rs ——
  debugger_attached: "hard",
  debug_port: "hard",
  debug_object_handle: "hard",
  debug_query_unavailable: "hard",
  module_not_allowed: "hard",
  module_enumeration_failed: "hard",
  ldr_list_mismatch: "hard",
  ldr_enumeration_failed: "hard",
  parent_process: "soft",
  devtools: "soft",
  // 输入法、悬浮窗这类软件会把自己的 DLL 挂进每个窗口进程，签名有效就只标记；
  // 若算软失败，用着这类软件的玩家再碰上一条别的软失败就会被拒。
  module_third_party_signed: "mark",
  platform_unsupported: "mark",
  // —— 移动：Mobile/android/app/src/main/java/website/baka/game/channel/SelfCheck.kt ——
  accessibility_automation: "hard",
  root_su: "hard",
  root_test_keys: "hard",
  root_debuggable: "hard",
  root_magisk: "hard",
  root_magisk_mount: "hard",
  emulator_build: "hard",
  emulator_qemu: "hard",
  emulator_no_accelerometer: "hard",
  clone_source_path: "hard",
  clone_user_data: "hard",
  keystore_unavailable: "hard",
  accessibility_unknown: "soft",
  accessibility_check_failed: "soft",
  emulator_no_gyroscope: "soft",
  abi_x86: "soft",
  media_projection_active: "soft",
  media_projection_allowed: "soft",
  clone_user_id: "soft",
  clone_data_dir: "soft",
};

function weightOf(id: string): SelfCheckWeight | undefined {
  const colon = id.indexOf(":");
  return SELF_CHECK_WEIGHTS[colon === -1 ? id : id.slice(0, colon)];
}

export function judgeSelfCheck(report: ClientSelfCheckReport): {
  trusted: boolean;
  integrity: "clean" | "suspect";
  reason?: string;
} {
  const reported = [...report.hardFail, ...report.softFail];
  const known = reported.filter((id) => weightOf(id) !== undefined);
  // 按权重判，不按壳把它放进哪一格判：壳把硬失败塞进 softFail 一样是拒。
  const hard = known.filter((id) => weightOf(id) === "hard");
  if (hard.length > 0) return { trusted: false, integrity: "clean", reason: hard[0] };
  // 未登记的 id 不能当软失败放过：词表新增一项而服务端没跟上时，失败关闭比沉默放行安全。
  const unknown = reported.filter((id) => weightOf(id) === undefined);
  if (unknown.length > 0) return { trusted: false, integrity: "clean", reason: unknown[0] };
  if (report.attestationLevel === "rejected")
    return { trusted: false, integrity: "clean", reason: "attestation_rejected" };
  const soft = known.filter((id) => weightOf(id) === "soft");
  if (soft.length >= 2) return { trusted: false, integrity: "clean", reason: soft[1] };
  const marked = known.some((id) => weightOf(id) === "mark");
  return { trusted: true, integrity: soft.length === 1 || marked ? "suspect" : "clean" };
}

/** 日志里每次最多列出的命中项：清单由客户端自报，不限条数会被用来撑大日志。 */
const LOGGED_HITS_MAX = 8;

/**
 * 日志里描述「哪台设备的哪个版本」。登记号只留开头一段：够数清是几台、跟着一台看前后，
 * 又不把整串写进日志。
 */
const describeAttempt = (
  clientId: string,
  platform: string | undefined,
  input: Pick<ClientAttestInput, "clientType" | "clientVersion">
) => ({
  clientType: input.clientType,
  clientVersion: input.clientVersion,
  platform,
  device: clientId.slice(0, 12),
});

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function publicKeyOf(device: Pick<StoredClientDevice, "keyAlgorithm" | "publicKey">) {
  const raw = Buffer.from(device.publicKey, "base64");
  if (device.keyAlgorithm === "ed25519") {
    if (raw.length !== 32) throw new AppError("CLIENT_UNTRUSTED", "设备公钥长度不正确");
    return createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
      format: "der",
      type: "spki",
    });
  }
  return createPublicKey({ key: raw, format: "der", type: "spki" });
}

/** 桌面签 Ed25519 裸签名，移动签 DER(ECDSA-P256-SHA256)；两者都对挑战原样字节签名。 */
export function verifyClientSignature(
  device: StoredClientDevice,
  challenge: string,
  signature: string
): boolean {
  const payload = Buffer.from(challenge, "ascii");
  const signatureBytes = Buffer.from(signature, "base64");
  try {
    if (device.keyAlgorithm === "ed25519") {
      if (signatureBytes.length !== 64) return false;
      return verify(null, payload, publicKeyOf(device), signatureBytes);
    }
    return verify("sha256", payload, publicKeyOf(device), signatureBytes);
  } catch {
    return false;
  }
}

/** `clientId` 由公钥派生：同一把密钥重复注册得到同一个身份，不需要额外的「证明我拥有它」往返。 */
export function clientIdOfPublicKey(publicKey: string): string {
  return `ccd_${createHash("sha256").update(publicKey).digest("hex").slice(0, 24)}`;
}

/** 来源地址的地址族，供日志区分 IPv4/IPv6 各走一路；IPv4 映射的 IPv6 地址按 IPv4 计。 */
export function ipFamilyOf(address: string): "ipv4" | "ipv6" | "unknown" {
  const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(plain)) return "ipv4";
  return plain.includes(":") ? "ipv6" : "unknown";
}

/** 展开 IPv6 字面量为 8 组十六进制；格式不认识返回 `undefined`。 */
function ipv6Groups(address: string): string[] | undefined {
  const bare = address.split("%")[0]!.toLowerCase();
  const halves = bare.split("::");
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return undefined;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group)))
    return undefined;
  return groups.map((group) => group.padStart(4, "0"));
}

/**
 * 票据绑定的「来源网络」：IPv4 取 /24，IPv6 取 /64，其余（含无法解析的值）按原样整串比较。
 *
 * 不能按精确地址绑：运营商大 NAT 地址池与多拨/多线路由会让同一台设备的每条 TCP 连接
 * 换一个出口地址（线上实测同一客户端在一个 /24 内轮换多达十余个地址），换票的 HTTP 请求
 * 与之后的 WebSocket 握手几乎必然落在不同出口上，合法客户端会被一直拒。
 * 网段绑定仍挡得住「票据被转到另一张网络上使用」这条中继路径。
 */
export function clientNetworkOf(address: string): string {
  const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (ipFamilyOf(plain) === "ipv4") return `v4:${plain.split(".").slice(0, 3).join(".")}`;
  const groups = ipv6Groups(plain);
  return groups ? `v6:${groups.slice(0, 4).join(":")}` : `raw:${address}`;
}

function bounded<T>(map: Map<string, T>, cap: number): void {
  while (map.size >= cap) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export interface ClientChannelOptions {
  store: ClientChannelStore;
  now?: () => number;
  /** 最低支持版本按平台给：协议破坏性变更时抬这一档就能强制旧壳升级。 */
  minimumVersion: (clientType: ClientChannelProof["clientType"]) => string;
  onWarn?: (message: string, context?: Record<string, unknown>) => void;
  /** 被限频压下的重复告警、可疑但放行的记录走这里（信息级）；不注入则丢弃。 */
  onInfo?: (message: string, context?: Record<string, unknown>) => void;
  /**
   * Android Key Attestation 校验器。未注入时带链注册只记 `degraded`：
   * 服务端没配期望包名不该把真实设备挡在门外，但也不能当作「验过了」。
   */
  attestation?: AndroidAttestationChecker;
}

export class ClientChannel {
  private readonly store: ClientChannelStore;
  private readonly now: () => number;
  private readonly minimumVersion: ClientChannelOptions["minimumVersion"];
  private readonly onWarn: (message: string, context?: Record<string, unknown>) => void;
  private readonly onInfo: (message: string, context?: Record<string, unknown>) => void;
  /** 完整性日志按设备限频：同一设备反复命中只留一条，不淹没真正的新信号。 */
  private readonly integrityLogLimiter = new SlidingWindowRateLimiter({
    windowMs: CLIENT_INTEGRITY_LOG_INTERVAL_MS,
    maxRequests: 1,
  });
  private readonly attestation: AndroidAttestationChecker | undefined;
  private lastPurgeAt: number | undefined;
  private readonly challenges = new Map<string, { clientId: string; expiresAt: number }>();
  private readonly tickets = new Map<
    string,
    { proof: ClientChannelProof; clientIp: string; expiresAt: number }
  >();
  constructor(options: ClientChannelOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => Date.now());
    this.minimumVersion = options.minimumVersion;
    this.onWarn = options.onWarn ?? (() => {});
    this.onInfo = options.onInfo ?? (() => {});
    this.attestation = options.attestation;
  }
  isOutdated(clientType: ClientChannelProof["clientType"], clientVersion: string): boolean {
    const minimum = this.minimumVersion(clientType);
    return minimum.length > 0 && compareDottedVersion(clientVersion, minimum) < 0;
  }
  /** 该端的最低版本，未配置为空串。首页的更新提醒读这一处，拦人仍只在反作弊房。 */
  minimumVersionFor(clientType: ClientChannelProof["clientType"]): string {
    return this.minimumVersion(clientType);
  }
  private requireTrusted(
    selfCheck: ClientSelfCheckReport,
    stage: "register" | "attest",
    clientId: string,
    attempt: ReturnType<typeof describeAttempt>,
    attestationLevel?: ClientAttestationLevel
  ): "clean" | "suspect" {
    // 服务端验出来的档位覆盖壳自报的：自报只可能对自己不利，改一句代码就能声明 trusted。
    const verdict = judgeSelfCheck(
      attestationLevel === undefined ? selfCheck : { ...selfCheck, attestationLevel }
    );
    const firstInWindow = (outcome: "untrusted" | "suspect") =>
      this.integrityLogLimiter.consume(`${outcome}|${clientId}`, this.now()).allowed;
    const detail = {
      stage,
      ...attempt,
      hits: [...selfCheck.hardFail, ...selfCheck.softFail].slice(0, LOGGED_HITS_MAX),
    };
    if (!verdict.trusted) {
      const report = firstInWindow("untrusted") ? this.onWarn : this.onInfo;
      report("客户端完整性校验未通过", { ...detail, reason: verdict.reason });
      throw new AppError("CLIENT_UNTRUSTED", "客户端完整性校验未通过");
    }
    if (verdict.integrity === "suspect" && firstInWindow("suspect"))
      this.onInfo("客户端以可疑状态放行", detail);
    return verdict.integrity;
  }
  /**
   * 移动端注册时做一次完整证书链验证，结论随设备存下来；之后的握手只复用密钥签挑战。
   * 拒绝即拒：解锁刷机、改包、被吊销都是设备完整性被破坏，不是「证明强度不够」。
   * 没配校验器时只记 `degraded` 并留警告——链没被任何人看过，不该写成「验过但降级」。
   * 不带链的移动端注册一律拒（与有没有配校验器无关）：合法壳最低系统版本就支持密钥证明，
   * 拿不到会在自检里报硬失败，所以合法壳必带链，不带链只可能是自写客户端。
   */
  private async resolveAttestationLevel(
    input: ClientRegisterInput
  ): Promise<ClientAttestationLevel | undefined> {
    if (input.clientType !== "mobile") return undefined;
    const report = input.attestation;
    if (!report || report.chain.length === 0) {
      // 注册入口匿名可达，不带链的请求可以任意刷，所以只记信息级，不占告警额度。
      this.onInfo("移动端注册缺少证明链", { platform: input.platform });
      throw new AppError("ATTESTATION_REQUIRED", "移动端注册必须附带设备平台证明");
    }
    if (!this.attestation) {
      this.onWarn("收到 Android 证明链但服务端未配置校验", { platform: input.platform });
      return "degraded";
    }
    const verdict = await this.attestation({ ...report, publicKey: input.publicKey });
    if (verdict.reasons.length > 0)
      this.onWarn("Android 证明链判定", { level: verdict.level, reasons: verdict.reasons });
    if (verdict.level === "rejected")
      throw new AppError("ATTESTATION_REJECTED", "设备平台证明未通过");
    return verdict.level;
  }
  async register(input: ClientRegisterInput): Promise<{
    clientId: string;
    minimumVersion: string;
    outdated: boolean;
  }> {
    // 公钥解析不了的注册没有任何用处，只会往设备表里堆垃圾行：落库之前先拒。
    try {
      publicKeyOf(input);
    } catch {
      throw new AppError("INVALID_PUBLIC_KEY", "设备公钥无法解析");
    }
    const clientId = clientIdOfPublicKey(input.publicKey);
    this.requireTrusted(
      input.selfCheck,
      "register",
      clientId,
      describeAttempt(clientId, input.platform, input)
    );
    const attestationLevel = await this.resolveAttestationLevel(input);
    const at = this.now();
    await this.store.save({
      clientId,
      clientType: input.clientType,
      platform: input.platform,
      keyAlgorithm: input.keyAlgorithm,
      publicKey: input.publicKey,
      // DPAPI 不可用时私钥只有软件保护：放行并如实标记，不假装它是硬件密钥。
      keyProtection: input.selfCheck.keyProtection ?? "software",
      attestationLevel,
      registeredAt: at,
      lastSeenAt: at,
    });
    this.purgeWhenDue(at);
    return {
      clientId,
      minimumVersion: this.minimumVersion(input.clientType),
      outdated: this.isOutdated(input.clientType, input.clientVersion),
    };
  }
  /**
   * 登记表只会在注册路径上变大，回收也搭在这条路径上：到了间隔才清一次，
   * 失败只告警——清理是维护动作，不能拖垮注册。
   */
  private purgeWhenDue(at: number): void {
    if (this.lastPurgeAt !== undefined && at - this.lastPurgeAt < CLIENT_DEVICE_PURGE_INTERVAL_MS)
      return;
    this.lastPurgeAt = at;
    void this.purgeIdleDevices().catch((error: unknown) => {
      this.onWarn("设备登记表清理失败", describeError(error));
    });
  }

  /** 清掉闲置超过保留期的设备登记；只动设备表，不碰在途挑战与票据。 */
  async purgeIdleDevices(): Promise<number> {
    return this.store.purgeIdle(this.now() - CLIENT_DEVICE_IDLE_RETENTION_MS);
  }

  issue(clientId: string): { challenge: string; expiresAt: number } {
    const issuedAt = this.now();
    const challenge = `${clientId}.${randomBytes(24).toString("base64url")}.${issuedAt}`;
    bounded(this.challenges, CLIENT_CHANNEL_PENDING_MAX);
    this.challenges.set(challenge, { clientId, expiresAt: issuedAt + CLIENT_CHALLENGE_TTL_MS });
    return { challenge, expiresAt: issuedAt + CLIENT_CHALLENGE_TTL_MS };
  }
  async attest(
    input: ClientAttestInput,
    clientIp: string
  ): Promise<{
    ticket: string;
    expiresAt: number;
    /**
     * 票还剩多久有效（毫秒），追加给新壳用：壳按本地单调时钟加这个相对量算到期，
     * 不再拿本地墙上时钟去比 `expiresAt`（两端时钟偏差几十秒是常态）。
     * `expiresAt` 与 `outdated` 原样保留给已发出去的旧壳，判票是否过期仍只看 `expiresAt`。
     */
    ttlMs: number;
    outdated: boolean;
  }> {
    const pending = this.challenges.get(input.challenge);
    // 单次消费：验完即焚，否则一个被抓到的挑战可以在窗口内被反复换成票。
    this.challenges.delete(input.challenge);
    const at = this.now();
    // 换票被拒的每条原因都要落日志：壳拿不到票时页面只会报「通道校验未通过」，
    // 不记原因就分不清挑战过期、设备未登记、验签失败还是类型不符。不记挑战、签名与地址本身。
    // `platform` 只有查到设备记录之后才知道，之前的几种拒绝不带。
    const refuse = (reason: string, code: string, message: string, platform?: string): never => {
      this.onWarn("客户端换票被拒", {
        reason,
        ...describeAttempt(input.clientId, platform, input),
      });
      throw new AppError(code, message);
    };
    if (!pending) return refuse("unknown_challenge", "CHALLENGE_EXPIRED", "校验挑战已过期，请重试");
    if (pending.expiresAt < at)
      return refuse("expired_challenge", "CHALLENGE_EXPIRED", "校验挑战已过期，请重试");
    if (pending.clientId !== input.clientId)
      return refuse("challenge_client_mismatch", "CHALLENGE_EXPIRED", "校验挑战已过期，请重试");
    const device = await this.store.find(input.clientId);
    if (!device) return refuse("unknown_client", "CLIENT_UNKNOWN", "该客户端尚未注册");
    if (!verifyClientSignature(device, input.challenge, input.signature))
      return refuse("bad_signature", "CLIENT_UNTRUSTED", "客户端签名校验失败", device.platform);
    // 移动端设备记录必有服务端验过的档位（注册缺链即拒）。档位为空是缺链放行年代留下的存量记录：
    // 放过去会让 `requireTrusted` 退回采信壳自报的档位，等于自报「可信」就能换票。
    // 回 CLIENT_UNKNOWN 而不是直接拒：壳会清掉本地 id 重新注册，合法设备带链重注册后档位被覆盖、自愈；
    // 自写客户端重注册时会被 ATTESTATION_REQUIRED 拦下。
    if (device.clientType === "mobile" && device.attestationLevel === undefined)
      return refuse("attestation_missing", "CLIENT_UNKNOWN", "该客户端尚未注册", device.platform);
    const integrity = this.requireTrusted(
      input.selfCheck,
      "attest",
      device.clientId,
      describeAttempt(device.clientId, device.platform, input),
      device.attestationLevel
    );
    if (device.clientType !== input.clientType)
      return refuse(
        "client_type_mismatch",
        "CLIENT_UNTRUSTED",
        "客户端类型与注册记录不符",
        device.platform
      );
    const ticket = randomBytes(24).toString("base64url");
    bounded(this.tickets, CLIENT_CHANNEL_PENDING_MAX);
    this.tickets.set(ticket, {
      proof: {
        clientId: device.clientId,
        clientType: device.clientType,
        clientVersion: input.clientVersion,
        keyProtection: device.keyProtection,
        integrity,
        outdated: this.isOutdated(device.clientType, input.clientVersion),
      },
      clientIp,
      expiresAt: at + CLIENT_TICKET_TTL_MS,
    });
    await this.store.touch(device.clientId, at);
    return {
      ticket,
      expiresAt: at + CLIENT_TICKET_TTL_MS,
      ttlMs: CLIENT_TICKET_TTL_MS,
      outdated: this.isOutdated(device.clientType, input.clientVersion),
    };
  }
  /**
   * 握手换票：一次性、绑定来源网段（见 `clientNetworkOf`）。网段不符只是不认，不把票销毁。
   *
   * 拒绝原因必须落日志：握手层拿到 `undefined` 后只会把连接记成「无通道」，反作弊房
   * 报的又是同一个 CLIENT_REQUIRED，没有这一层就分不清「网页本来没票」「票过期」与
   * 「代理链导致来源地址不一致」。不记票值，只记原因。
   */
  consume(ticket: string | undefined, clientIp: string): ClientChannelProof | undefined {
    if (!ticket) return undefined;
    const held = this.tickets.get(ticket);
    if (!held) {
      this.onWarn("客户端通道票据无效或已被使用", { reason: "unknown_ticket" });
      return undefined;
    }
    if (held.expiresAt < this.now()) {
      this.tickets.delete(ticket);
      this.onWarn("客户端通道票据已过期", { reason: "expired_ticket" });
      return undefined;
    }
    // 销毁会让合法客户端永远换不到票：代理链与 requestIP 口径不一致时，第一次握手失败是常态而非攻击。
    if (clientNetworkOf(held.clientIp) !== clientNetworkOf(clientIp)) {
      // 只记地址族与客户端类型：区分「IPv4/IPv6 各走一路」与「两个网络出口」，不落地址本身。
      this.onWarn("客户端通道票据来源地址不符", {
        reason: "client_ip_mismatch",
        clientType: held.proof.clientType,
        ticketIpFamily: ipFamilyOf(held.clientIp),
        handshakeIpFamily: ipFamilyOf(clientIp),
      });
      return undefined;
    }
    this.tickets.delete(ticket);
    return held.proof;
  }
  reset(): void {
    this.challenges.clear();
    this.tickets.clear();
  }
}
