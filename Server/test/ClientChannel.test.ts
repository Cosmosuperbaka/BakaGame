import { describe, expect, test } from "bun:test";
import { createPublicKey, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import {
  ClientChannel,
  clientNetworkOf,
  ipFamilyOf,
  InMemoryClientChannelStore,
  CLIENT_CHALLENGE_TTL_MS,
  CLIENT_TICKET_TTL_MS,
  clientIdOfPublicKey,
  judgeSelfCheck,
  verifyClientSignature,
  type ClientAttestationLevel,
  type ClientRegisterInput,
  type ClientSelfCheckReport,
  type StoredClientDevice,
} from "../src/infrastructure/ClientChannel";
import {
  CLIENT_DEVICE_IDLE_RETENTION_MS,
  CLIENT_DEVICE_PURGE_INTERVAL_MS,
  CLIENT_INTEGRITY_LOG_INTERVAL_MS,
} from "../src/config/Constants";
import { compareDottedVersion } from "../src/shared/ModelValues";
import type { AndroidAttestationChecker } from "../src/infrastructure/AndroidAttestation";

const clean: ClientSelfCheckReport = { hardFail: [], softFail: [], keyProtection: "hardware" };

/** 移动端注册要过公钥解析：夹具用真的 P-256 公钥，不再拿任意字符串充数。 */
const ANDROID_SPKI = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  .publicKey.export({ format: "der", type: "spki" })
  .toString("base64");

/** 真密钥对：验签走的是与生产完全相同的路径，不用假签名糊弄自己。 */
function desktopDevice() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
  const device: StoredClientDevice = {
    clientId: clientIdOfPublicKey(raw),
    clientType: "desktop",
    platform: "windows",
    keyAlgorithm: "ed25519",
    publicKey: raw,
    keyProtection: "hardware",
    registeredAt: 0,
    lastSeenAt: 0,
  };
  return {
    device,
    sign: (challenge: string) =>
      nodeSign(null, Buffer.from(challenge, "ascii"), privateKey).toString("base64"),
  };
}

function harness(
  options: {
    clock?: { value: number };
    minimum?: string;
    attestation?: AndroidAttestationChecker;
  } = {}
) {
  const clock = options.clock ?? { value: 1_000_000 };
  const warnings: string[] = [];
  const warnDetails: Array<Record<string, unknown> | undefined> = [];
  const infos: Array<{ message: string; context?: Record<string, unknown> }> = [];
  const store = new InMemoryClientChannelStore();
  const channel = new ClientChannel({
    store,
    now: () => clock.value,
    minimumVersion: () => options.minimum ?? "",
    onWarn: (message, context) => {
      warnings.push(message);
      warnDetails.push(context);
    },
    onInfo: (message, context) => infos.push({ message, context }),
    attestation: options.attestation,
  });
  return { channel, clock, store, warnings, warnDetails, infos };
}

/** 移动端注册必带证明链；通道这层不解析 DER，链只是透传，结构正确性由 `AndroidAttestation` 自己的用例覆盖。 */
const MOBILE_ATTESTATION = {
  chain: ["-----BEGIN CERTIFICATE-----\nMA==\n-----END CERTIFICATE-----\n"],
  attestationChallenge: "AQIDBAU=",
};

describe("客户端通道判定", () => {
  test("硬失败任一即拒：调试器附着比二十条软失败都严重", () => {
    expect(judgeSelfCheck({ ...clean, hardFail: ["debugger_attached"] }).trusted).toBe(false);
    expect(judgeSelfCheck({ hardFail: ["debug_port"], softFail: ["devtools"] }).trusted).toBe(
      false
    );
  });
  test("检测跑不动算硬失败：有人让它在跑不动才是常见原因", () => {
    for (const id of [
      "module_enumeration_failed",
      "ldr_enumeration_failed",
      "debug_query_unavailable",
    ])
      expect(judgeSelfCheck({ ...clean, hardFail: [id] }).trusted).toBe(false);
  });
  test("词表外的 id 失败关闭，不让服务端漏跟一项检测就变成放行", () => {
    expect(judgeSelfCheck({ ...clean, softFail: ["brand_new_check"] }).trusted).toBe(false);
    expect(judgeSelfCheck({ ...clean, hardFail: ["root_new_probe"] }).trusted).toBe(false);
  });
  test("检测跑不动的平台：放行但标可疑，不当成「跑过且干净」", () => {
    expect(judgeSelfCheck({ ...clean, hardFail: ["platform_unsupported"] })).toEqual({
      trusted: true,
      integrity: "suspect",
    });
  });
  test("移动端硬失败认冒号前的前缀：带包名/路径后缀一样拒", () => {
    for (const id of [
      "accessibility_automation:org.autojs.autojs/ScriptService",
      "root_su:/sbin/su",
      "root_magisk:/data/adb/modules",
      "emulator_build",
      "emulator_no_accelerometer",
      "clone_source_path",
      "keystore_unavailable",
    ])
      expect(judgeSelfCheck({ ...clean, hardFail: [id] }).trusted).toBe(false);
  });
  test("读屏用户不该被误伤：未知无障碍服务只是一条软失败", () => {
    expect(
      judgeSelfCheck({
        ...clean,
        softFail: ["accessibility_unknown:com.vendor.accessibility/.VoiceService"],
      })
    ).toEqual({ trusted: true, integrity: "suspect" });
    // 两条软失败才拒：x86 架构 + 缺陀螺仪的低端真机还在放行范围内，第三条撞线。
    expect(
      judgeSelfCheck({ ...clean, softFail: ["accessibility_unknown:a/b", "abi_x86"] }).trusted
    ).toBe(false);
  });
  test("按权重判不按壳填的格子：硬失败塞进 softFail 一样拒", () => {
    expect(judgeSelfCheck({ ...clean, softFail: ["root_test_keys"] }).trusted).toBe(false);
  });
  test("软失败按数量分级：一条放行并标记可疑，两条拒", () => {
    expect(judgeSelfCheck({ ...clean, softFail: ["devtools"] })).toEqual({
      trusted: true,
      integrity: "suspect",
    });
    expect(judgeSelfCheck({ ...clean, softFail: ["devtools", "parent_process"] }).trusted).toBe(
      false
    );
  });
  test("带有效签名的外来模块只标可疑，不与软失败累加；没签名的照旧拒", () => {
    const signed = "module_third_party_signed:ime-core.dll";
    expect(judgeSelfCheck({ ...clean, softFail: [signed] })).toEqual({
      trusted: true,
      integrity: "suspect",
    });
    // 用输入法的玩家再碰上一条软失败仍在放行范围内，与没装输入法的玩家同一条线
    expect(judgeSelfCheck({ ...clean, softFail: [signed, "parent_process"] }).trusted).toBe(true);
    expect(
      judgeSelfCheck({ ...clean, softFail: [signed, "parent_process", "devtools"] }).trusted
    ).toBe(false);
    expect(
      judgeSelfCheck({ ...clean, hardFail: ["module_not_allowed:x.dll"], softFail: [signed] })
    ).toEqual({ trusted: false, integrity: "clean", reason: "module_not_allowed:x.dll" });
  });
  test("仅密钥保护降级不影响准入：DPAPI 不可用与 attestation degraded 都放行", () => {
    expect(judgeSelfCheck({ hardFail: [], softFail: [], keyProtection: "software" })).toEqual({
      trusted: true,
      integrity: "clean",
    });
    expect(
      judgeSelfCheck({ hardFail: [], softFail: [], attestationLevel: "degraded" }).trusted
    ).toBe(true);
    expect(
      judgeSelfCheck({ hardFail: [], softFail: [], attestationLevel: "rejected" }).trusted
    ).toBe(false);
  });
  test("版本比较按段补零，不按字典序", () => {
    expect(compareDottedVersion("1.9.0", "1.10.0")).toBe(-1);
    expect(compareDottedVersion("1.10.0", "1.9.9")).toBe(1);
    expect(compareDottedVersion("1.2", "1.2.0")).toBe(0);
  });
});

describe("客户端通道换票", () => {
  test("注册幂等：同一把公钥重复注册得到同一个 clientId", async () => {
    const { channel } = harness();
    const { device } = desktopDevice();
    const first = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const again = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    expect(first.clientId).toBe(device.clientId);
    expect(again.clientId).toBe(first.clientId);
  });
  test("公钥解析不了的注册直接拒绝，不落库", async () => {
    const { channel, store } = harness();
    const base = {
      clientType: "desktop" as const,
      platform: "windows",
      clientVersion: "1.0.0",
      selfCheck: clean,
    };
    const garbage = Buffer.alloc(40, 7).toString("base64");
    for (const keyAlgorithm of ["ed25519", "ec-p256"] as const) {
      await expect(
        channel.register({ ...base, keyAlgorithm, publicKey: garbage })
      ).rejects.toMatchObject({ code: "INVALID_PUBLIC_KEY" });
    }
    expect(await store.find(clientIdOfPublicKey(garbage))).toBeUndefined();
  });
  test("完整链路：注册 → 领挑战 → 签名换票 → 握手凭票拿到通道证明", async () => {
    const { channel } = harness();
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    const { ticket } = await channel.attest(
      {
        clientId,
        challenge,
        signature: sign(challenge),
        clientType: "desktop",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    expect(channel.consume(ticket, "203.0.113.7")).toMatchObject({
      clientId,
      clientType: "desktop",
      keyProtection: "hardware",
      integrity: "clean",
      outdated: false,
    });
  });
  test("票是一次性的，且绑定签发时的来源地址", async () => {
    const { channel } = harness();
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    const { ticket } = await channel.attest(
      {
        clientId,
        challenge,
        signature: sign(challenge),
        clientType: "desktop",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    expect(channel.consume(ticket, "198.51.100.9")).toBeUndefined();
    expect(channel.consume(ticket, "203.0.113.7")?.clientId).toBe(clientId);
    expect(channel.consume(ticket, "203.0.113.7")).toBeUndefined();
  });
  test("换票响应追加相对有效期 ttlMs，旧字段 expiresAt 与 outdated 原样保留", async () => {
    const clock = { value: 1_000_000 };
    const { channel } = harness({ clock });
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    const attested = await channel.attest(
      {
        clientId,
        challenge,
        signature: sign(challenge),
        clientType: "desktop",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    // 壳不再拿本地墙上时钟去比服务端时钟：相对量与服务端判过期用的是同一个 TTL。
    expect(attested.ttlMs).toBe(CLIENT_TICKET_TTL_MS);
    // 旧壳只读这三个字段：取值与改动前一致，绝对时刻仍是服务端时钟。
    expect(attested.expiresAt).toBe(clock.value + CLIENT_TICKET_TTL_MS);
    expect(attested.outdated).toBe(false);
    expect(typeof attested.ticket).toBe("string");
    // 服务端判票过期只看 expiresAt（与相对量无关）：恰好到点仍可换，过了 1 毫秒不行。
    clock.value += CLIENT_TICKET_TTL_MS;
    expect(channel.consume(attested.ticket, "203.0.113.7")?.clientId).toBe(clientId);
    const second = await (async () => {
      const issued = channel.issue(clientId);
      return channel.attest(
        {
          clientId,
          challenge: issued.challenge,
          signature: sign(issued.challenge),
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: clean,
        },
        "203.0.113.7"
      );
    })();
    clock.value += CLIENT_TICKET_TTL_MS + 1;
    expect(channel.consume(second.ticket, "203.0.113.7")).toBeUndefined();
  });
  test("被拒的票留下可归因日志：地址不符、未知与过期分开记", async () => {
    const clock = { value: 1_000_000 };
    const { channel, warnings } = harness({ clock });
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const attest = async () => {
      const { challenge } = channel.issue(clientId);
      return (
        await channel.attest(
          {
            clientId,
            challenge,
            signature: sign(challenge),
            clientType: "desktop",
            clientVersion: "1.0.0",
            selfCheck: clean,
          },
          "203.0.113.7"
        )
      ).ticket;
    };
    const wrongIp = await attest();
    expect(channel.consume(wrongIp, "198.51.100.9")).toBeUndefined();
    expect(warnings).toContain("客户端通道票据来源地址不符");
    // 地址不符不销毁票：口径一致后再来一次仍能换到证明。
    expect(channel.consume(wrongIp, "203.0.113.7")?.clientId).toBe(clientId);
    expect(channel.consume("not-a-ticket", "203.0.113.7")).toBeUndefined();
    expect(warnings).toContain("客户端通道票据无效或已被使用");
    const expired = await attest();
    clock.value += CLIENT_TICKET_TTL_MS + 1;
    expect(channel.consume(expired, "203.0.113.7")).toBeUndefined();
    expect(warnings).toContain("客户端通道票据已过期");
  });
  test("换票被拒与地址不符都记下原因与地址族，便于分清手机卡在哪一步", async () => {
    const logged: Array<{ message: string; context?: Record<string, unknown> }> = [];
    const channel = new ClientChannel({
      store: new InMemoryClientChannelStore(),
      now: () => 1_000_000,
      minimumVersion: () => "",
      onWarn: (message, context) => logged.push({ message, context }),
    });
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const attest = (challenge: string, signature: string) =>
      channel.attest(
        {
          clientId,
          challenge,
          signature,
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: clean,
        },
        "203.0.113.7"
      );
    const first = channel.issue(clientId).challenge;
    await expect(attest(first, sign("别的内容"))).rejects.toMatchObject({
      code: "CLIENT_UNTRUSTED",
    });
    await expect(attest(first, sign(first))).rejects.toMatchObject({ code: "CHALLENGE_EXPIRED" });
    expect(logged.map((entry) => entry.context?.reason)).toEqual([
      "bad_signature",
      "unknown_challenge",
    ]);
    expect(logged[0]).toMatchObject({
      message: "客户端换票被拒",
      context: {
        clientType: "desktop",
        clientVersion: "1.0.0",
        platform: "windows",
        device: clientId.slice(0, 12),
      },
    });

    const second = channel.issue(clientId).challenge;
    const { ticket } = await attest(second, sign(second));
    expect(channel.consume(ticket, "2001:db8::1")).toBeUndefined();
    expect(logged.at(-1)).toMatchObject({
      message: "客户端通道票据来源地址不符",
      context: { clientType: "desktop", ticketIpFamily: "ipv4", handshakeIpFamily: "ipv6" },
    });
    // 日志里只有地址族，没有地址本身
    expect(JSON.stringify(logged)).not.toContain("203.0.113.7");
    expect(JSON.stringify(logged)).not.toContain("2001:db8");
  });
  test("票按来源网段绑定：出口在同一 /24（IPv6 同 /64）内轮换照常换到证明，换网就拒", async () => {
    const { channel } = harness();
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const ticketFrom = async (ip: string) => {
      const { challenge } = channel.issue(clientId);
      return (
        await channel.attest(
          {
            clientId,
            challenge,
            signature: sign(challenge),
            clientType: "desktop",
            clientVersion: "1.0.0",
            selfCheck: clean,
          },
          ip
        )
      ).ticket;
    };
    // 运营商地址池：换票与握手各走一个出口，但同在一个 /24
    expect(channel.consume(await ticketFrom("203.0.113.25"), "203.0.113.30")?.clientId).toBe(
      clientId
    );
    expect(
      channel.consume(await ticketFrom("::ffff:203.0.113.25"), "203.0.113.200")?.clientId
    ).toBe(clientId);
    expect(
      channel.consume(await ticketFrom("2001:db8:1:2::1"), "2001:db8:1:2:aaaa::9")?.clientId
    ).toBe(clientId);
    // 不同网段一律拒：票被转到另一张网络上用不掉
    expect(channel.consume(await ticketFrom("203.0.113.25"), "203.0.114.25")).toBeUndefined();
    expect(channel.consume(await ticketFrom("2001:db8:1:2::1"), "2001:db8:1:3::1")).toBeUndefined();
  });
  test("来源网段：IPv4 取 /24、IPv6 展开后取 /64，无法解析的按原样比较", () => {
    expect(clientNetworkOf("203.0.113.7")).toBe("v4:203.0.113");
    expect(clientNetworkOf("::ffff:203.0.113.7")).toBe("v4:203.0.113");
    expect(clientNetworkOf("2001:db8::1")).toBe("v6:2001:0db8:0000:0000");
    expect(clientNetworkOf("2001:DB8:0:0:ffff::1")).toBe("v6:2001:0db8:0000:0000");
    expect(clientNetworkOf("unknown")).toBe("raw:unknown");
  });
  test("地址族判定：IPv4 映射的 IPv6 按 IPv4 计", () => {
    expect(ipFamilyOf("203.0.113.7")).toBe("ipv4");
    expect(ipFamilyOf("::ffff:203.0.113.7")).toBe("ipv4");
    expect(ipFamilyOf("2001:db8::1")).toBe("ipv6");
    expect(ipFamilyOf("")).toBe("unknown");
  });
  test("挑战只能用一次且有过期：重放与超窗都拒", async () => {
    const clock = { value: 1_000_000 };
    const { channel } = harness({ clock });
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const attest = (challenge: string) =>
      channel.attest(
        {
          clientId,
          challenge,
          signature: sign(challenge),
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: clean,
        },
        "203.0.113.7"
      );
    const { challenge } = channel.issue(clientId);
    await attest(challenge);
    await expect(attest(challenge)).rejects.toMatchObject({ code: "CHALLENGE_EXPIRED" });
    const stale = channel.issue(clientId);
    clock.value += CLIENT_CHALLENGE_TTL_MS + 1;
    await expect(attest(stale.challenge)).rejects.toMatchObject({ code: "CHALLENGE_EXPIRED" });
  });
  test("签名不符即拒：拿别人的 clientId 换不了票", async () => {
    const { channel } = harness();
    const { device } = desktopDevice();
    const other = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    await expect(
      channel.attest(
        {
          clientId,
          challenge,
          signature: other.sign(challenge),
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: clean,
        },
        "203.0.113.7"
      )
    ).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
  });
  test("注册阶段自检不过即拒：不把作弊设备先记进设备表再拦", async () => {
    const { channel, store, warnings } = harness();
    const { device } = desktopDevice();
    await expect(
      channel.register({
        clientType: "desktop",
        platform: "windows",
        clientVersion: "1.0.0",
        keyAlgorithm: "ed25519",
        publicKey: device.publicKey,
        selfCheck: { ...clean, hardFail: ["ldr_list_mismatch"] },
      })
    ).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
    expect(await store.find(device.clientId)).toBeUndefined();
    expect(warnings).toEqual(["客户端完整性校验未通过"]);
  });
  test("同一设备反复自检不过：窗口内只留一条告警，其余降为信息级，拒绝照旧", async () => {
    const { channel, clock, warnings, infos } = harness();
    const { device } = desktopDevice();
    const other = desktopDevice().device;
    const attempt = (publicKey: string) =>
      channel.register({
        clientType: "desktop",
        platform: "windows",
        clientVersion: "1.0.0",
        keyAlgorithm: "ed25519",
        publicKey,
        selfCheck: { ...clean, hardFail: ["ldr_list_mismatch"] },
      });
    for (let i = 0; i < 3; i += 1)
      await expect(attempt(device.publicKey)).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
    expect(warnings).toEqual(["客户端完整性校验未通过"]);
    expect(infos.map((entry) => entry.message)).toEqual([
      "客户端完整性校验未通过",
      "客户端完整性校验未通过",
    ]);
    // 换一台设备是新的安全信号，仍然告警。
    await expect(attempt(other.publicKey)).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
    expect(warnings).toHaveLength(2);
    // 窗口过去后同一设备再次告警。
    clock.value += CLIENT_INTEGRITY_LOG_INTERVAL_MS + 1;
    await expect(attempt(device.publicKey)).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
    expect(warnings).toHaveLength(3);
  });
  test("换票阶段自检不过不给票，日志写清哪台设备、哪个版本、命中了什么", async () => {
    const { channel, warnings, warnDetails } = harness();
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    await expect(
      channel.attest(
        {
          clientId,
          challenge,
          signature: sign(challenge),
          clientType: "desktop",
          clientVersion: "1.0.1",
          selfCheck: {
            ...clean,
            hardFail: ["module_not_allowed:x.dll"],
            softFail: ["parent_process"],
          },
        },
        "203.0.113.7"
      )
    ).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
    expect(warnings).toEqual(["客户端完整性校验未通过"]);
    expect(warnDetails[0]).toEqual({
      stage: "attest",
      clientType: "desktop",
      // 换票时自报的版本，不是注册时的：壳升级后不会重新注册
      clientVersion: "1.0.1",
      platform: "windows",
      device: clientId.slice(0, 12),
      reason: "module_not_allowed:x.dll",
      hits: ["module_not_allowed:x.dll", "parent_process"],
    });
    // 登记号与来源地址都不整串落日志
    expect(JSON.stringify(warnDetails)).not.toContain(clientId);
    expect(JSON.stringify(warnDetails)).not.toContain("203.0.113.7");
  });
  test("可疑但放行的设备每个窗口只留一条信息，不占告警", async () => {
    const { channel, clock, warnings, infos } = harness();
    const { device, sign } = desktopDevice();
    const softFail = ["module_third_party_signed:ime-core.dll"];
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const attest = () => {
      const { challenge } = channel.issue(clientId);
      return channel.attest(
        {
          clientId,
          challenge,
          signature: sign(challenge),
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: { ...clean, softFail },
        },
        "203.0.113.7"
      );
    };
    for (let i = 0; i < 3; i += 1)
      expect(channel.consume((await attest()).ticket, "203.0.113.7")?.integrity).toBe("suspect");
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({
      message: "客户端以可疑状态放行",
      context: { stage: "attest", hits: softFail },
    });
    clock.value += CLIENT_INTEGRITY_LOG_INTERVAL_MS + 1;
    await attest();
    expect(infos).toHaveLength(2);
    expect(warnings).toEqual([]);
  });
  test("命中项再多，日志里也只列有限几条", async () => {
    const { channel, warnDetails } = harness();
    const { device } = desktopDevice();
    await expect(
      channel.register({
        clientType: "desktop",
        platform: "windows",
        clientVersion: "1.0.0",
        keyAlgorithm: "ed25519",
        publicKey: device.publicKey,
        selfCheck: { ...clean, hardFail: Array<string>(500).fill("debug_port") },
      })
    ).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
    const hits = warnDetails[0]?.hits;
    expect(hits).toBeArray();
    expect((hits as string[]).length).toBeLessThan(20);
  });
  test("低于最低版本只标记不拦普通接入：拦不拦由反作弊房准入决定", async () => {
    const { channel } = harness({ minimum: "2.0.0" });
    const { device, sign } = desktopDevice();
    const registered = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.5.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    expect(registered).toMatchObject({ outdated: true, minimumVersion: "2.0.0" });
    const { challenge } = channel.issue(registered.clientId);
    const attested = await channel.attest(
      {
        clientId: registered.clientId,
        challenge,
        signature: sign(challenge),
        clientType: "desktop",
        clientVersion: "1.5.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    expect(attested.outdated).toBe(true);
    expect(channel.consume(attested.ticket, "203.0.113.7")?.outdated).toBe(true);
  });
  test("未注册与过期的 clientId 都拿不到票", async () => {
    const { channel } = harness();
    const { challenge } = channel.issue("ccd_000000000000000000000000");
    await expect(
      channel.attest(
        {
          clientId: "ccd_000000000000000000000000",
          challenge,
          signature: "AAAAAAAA",
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: clean,
        },
        "203.0.113.7"
      )
    ).rejects.toMatchObject({ code: "CLIENT_UNKNOWN" });
  });
  test("票过期即失效", async () => {
    const clock = { value: 1_000_000 };
    const { channel } = harness({ clock });
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    const { ticket } = await channel.attest(
      {
        clientId,
        challenge,
        signature: sign(challenge),
        clientType: "desktop",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    clock.value += CLIENT_TICKET_TTL_MS + 1;
    expect(channel.consume(ticket, "203.0.113.7")).toBeUndefined();
  });
  test("无 ticket 的握手拿不到通道证明：网页接入就是这条路径", () => {
    const { channel } = harness();
    expect(channel.consume(undefined, "203.0.113.7")).toBeUndefined();
    expect(channel.consume("not-a-ticket", "203.0.113.7")).toBeUndefined();
  });
  test("待处理条目有基数上限：伪造 clientId 不能按需撑爆内存", async () => {
    const { channel } = harness();
    for (let i = 0; i < 20_000; i++) channel.issue(`ccd_${String(i).padStart(24, "0")}`);
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    const { challenge } = channel.issue(clientId);
    // 早先的挑战已被挤出，最后这条仍在：上限生效但不能把刚发的票也一起挤掉。
    const { ticket } = await channel.attest(
      {
        clientId,
        challenge,
        signature: sign(challenge),
        clientType: "desktop",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    expect(channel.consume(ticket, "203.0.113.7")?.clientId).toBe(clientId);
  });
  test("验签对损坏的公钥与畸形签名失败关闭，不抛穿到握手", () => {
    const device: StoredClientDevice = {
      clientId: "ccd_broken",
      clientType: "desktop",
      platform: "windows",
      keyAlgorithm: "ed25519",
      publicKey: Buffer.from("too short").toString("base64"),
      keyProtection: "hardware",
      registeredAt: 0,
      lastSeenAt: 0,
    };
    expect(verifyClientSignature(device, "challenge", "AAAA")).toBe(false);
  });
});

describe("密钥口径", () => {
  test("桌面按裸 32 字节上报公钥，与壳的 Ed25519 SPKI 尾段一致", () => {
    const { device } = desktopDevice();
    const raw = Buffer.from(device.publicKey, "base64");
    expect(raw).toHaveLength(32);
    const rebuilt = createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]),
      format: "der",
      type: "spki",
    });
    expect(rebuilt.export({ format: "der", type: "spki" }).subarray(-32)).toEqual(raw);
  });
  test("移动按 SPKI 全文上报，验签走 DER 编码的 ECDSA-P256-SHA256", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const context = harness();
    const mobile = {
      clientType: "mobile" as const,
      platform: "android",
      clientVersion: "1.0.0",
      keyAlgorithm: "ec-p256" as const,
      publicKey: spki,
      selfCheck: { ...clean, keyProtection: "hardware" as const },
      attestation: MOBILE_ATTESTATION,
    };
    const { clientId } = await context.channel.register(mobile);
    const { challenge } = context.channel.issue(clientId);
    const signature = nodeSign("sha256", Buffer.from(challenge, "ascii"), privateKey).toString(
      "base64"
    );
    const { ticket } = await context.channel.attest(
      {
        clientId,
        challenge,
        signature,
        clientType: "mobile",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );
    expect(context.channel.consume(ticket, "203.0.113.7")).toMatchObject({
      clientId,
      clientType: "mobile",
      keyProtection: "hardware",
    });
  });
});

describe("移动端自检词表接入", () => {
  const mobileRegister = (selfCheck: ClientSelfCheckReport): ClientRegisterInput => ({
    clientType: "mobile",
    platform: "android",
    clientVersion: "1.0.0",
    keyAlgorithm: "ec-p256",
    publicKey: ANDROID_SPKI,
    selfCheck,
    attestation: MOBILE_ATTESTATION,
  });

  test("开了读屏的真机注册得进来：未知无障碍服务不算是作弊证据", async () => {
    const { channel, warnings, infos } = harness();
    const { clientId } = await channel.register(
      mobileRegister({
        ...clean,
        softFail: ["accessibility_unknown:com.vendor.voiceread/.Service"],
      })
    );
    expect(clientId).toMatch(/^ccd_/);
    // 放行的正常玩家不占告警，但留一条能看出是哪个软件的信息
    expect(warnings).not.toContain("客户端以可疑状态放行");
    expect(infos).toEqual([
      {
        message: "客户端以可疑状态放行",
        context: {
          stage: "register",
          clientType: "mobile",
          clientVersion: "1.0.0",
          platform: "android",
          device: clientId.slice(0, 12),
          hits: ["accessibility_unknown:com.vendor.voiceread/.Service"],
        },
      },
    ]);
  });
  test("自动化外挂与模拟器在注册这一关就拒：不等到握手才发现", async () => {
    for (const id of [
      "accessibility_automation:org.autojs.autojspro/ScriptService",
      "emulator_build",
      "root_magisk:/data/adb/magisk",
    ]) {
      const { channel, store, warnings } = harness();
      const input = mobileRegister({ ...clean, hardFail: [id] });
      await expect(channel.register(input)).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
      await expect(store.find(clientIdOfPublicKey(input.publicKey))).resolves.toBeUndefined();
      expect(warnings).toContain("客户端完整性校验未通过");
    }
  });
});

describe("Android 平台证明接入", () => {
  const report = MOBILE_ATTESTATION;
  const mobileRegister = (over: Partial<ClientRegisterInput> = {}): ClientRegisterInput => ({
    clientType: "mobile",
    platform: "android",
    clientVersion: "1.0.0",
    keyAlgorithm: "ec-p256",
    publicKey: ANDROID_SPKI,
    selfCheck: { ...clean, keyProtection: "hardware" },
    ...over,
  });
  const checker =
    (level: ClientAttestationLevel, reasons: string[] = []): AndroidAttestationChecker =>
    async () => ({ level, reasons });

  test("链判 rejected → 注册即拒，不给「解锁刷机的设备」留档", async () => {
    const { channel, store } = harness({
      attestation: checker("rejected", ["boot_state_unverified"]),
    });
    const input = mobileRegister({ attestation: report });
    await expect(channel.register(input)).rejects.toMatchObject({ code: "ATTESTATION_REJECTED" });
    await expect(store.find(clientIdOfPublicKey(input.publicKey))).resolves.toBeUndefined();
  });
  test("链判 trusted → 档位记进设备表，握手不重跑链验证", async () => {
    const { channel, store } = harness({ attestation: checker("trusted") });
    const input = mobileRegister({ attestation: report });
    const { clientId } = await channel.register(input);
    expect((await store.find(clientId))?.attestationLevel).toBe("trusted");
  });
  test("未配置校验器：链收下只记 degraded，并留一条警告", async () => {
    const { channel, store, warnings } = harness();
    const input = mobileRegister({ attestation: report });
    const { clientId } = await channel.register(input);
    expect((await store.find(clientId))?.attestationLevel).toBe("degraded");
    expect(warnings).toContain("收到 Android 证明链但服务端未配置校验");
  });
  test("校验器拿到的是本次注册的公钥：链必须绑得住这把密钥", async () => {
    const seen: string[] = [];
    const { channel } = harness({
      attestation: async (input) => {
        seen.push(`${input.publicKey}|${input.attestationChallenge}|${input.chain.length}`);
        return { level: "trusted", reasons: [] };
      },
    });
    const input = mobileRegister({ attestation: report });
    await channel.register(input);
    expect(seen).toEqual([`${input.publicKey}|${report.attestationChallenge}|1`]);
  });
  test("移动端不带证明链 → 注册即拒：合法壳必带链，不带只可能是自写客户端", async () => {
    // 有无校验器都一样：没配校验器只放宽「带链」的结论（记降级），不放宽「不带链」。
    for (const attestation of [undefined, checker("trusted")]) {
      const { channel, store, infos } = harness({ attestation });
      const input = mobileRegister();
      await expect(channel.register(input)).rejects.toMatchObject({
        code: "ATTESTATION_REQUIRED",
      });
      await expect(store.find(clientIdOfPublicKey(input.publicKey))).resolves.toBeUndefined();
      expect(infos.map((entry) => entry.message)).toContain("移动端注册缺少证明链");
    }
  });
  test("移动端证明链为空数组 → 同样拒，不调用校验器", async () => {
    let called = 0;
    const { channel, store } = harness({
      attestation: async () => {
        called += 1;
        return { level: "trusted", reasons: [] };
      },
    });
    const input = mobileRegister({ attestation: { ...report, chain: [] } });
    await expect(channel.register(input)).rejects.toMatchObject({ code: "ATTESTATION_REQUIRED" });
    expect(called).toBe(0);
    await expect(store.find(clientIdOfPublicKey(input.publicKey))).resolves.toBeUndefined();
  });
  test("链判 rejected 与缺链是两个独立错误码：客户端据此给不同提示", async () => {
    const { channel } = harness({
      attestation: checker("rejected", ["software_attestation_root"]),
    });
    await expect(channel.register(mobileRegister({ attestation: report }))).rejects.toMatchObject({
      code: "ATTESTATION_REJECTED",
    });
  });
  test("桌面端注册不受影响：没有平台证明也照常放行", async () => {
    const { channel, store } = harness({ attestation: checker("rejected") });
    const input = mobileRegister({ clientType: "desktop", platform: "windows" });
    const { clientId } = await channel.register(input);
    expect((await store.find(clientId))?.attestationLevel).toBeUndefined();
  });
  test("桌面端没有平台证明：混进链也不调用校验器，档位保持未验", async () => {
    let called = 0;
    const { channel, store } = harness({
      attestation: async (input) => {
        called += 1;
        return { level: input.publicKey ? "trusted" : "rejected", reasons: [] };
      },
    });
    const input = mobileRegister({ clientType: "desktop", attestation: report });
    const { clientId } = await channel.register(input);
    expect(called).toBe(0);
    expect((await store.find(clientId))?.attestationLevel).toBeUndefined();
  });
  test("档位以服务端验过的为准：壳自报 trusted 换不回一次被拒的证明", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const raw = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const clientId = clientIdOfPublicKey(raw);
    const store = new InMemoryClientChannelStore();
    await store.save({
      clientId,
      clientType: "mobile",
      platform: "android",
      keyAlgorithm: "ec-p256",
      publicKey: raw,
      keyProtection: "hardware",
      attestationLevel: "rejected",
      registeredAt: 0,
      lastSeenAt: 0,
    });
    const channel = new ClientChannel({ store, minimumVersion: () => "" });
    const { challenge } = channel.issue(clientId);
    const signature = nodeSign("sha256", Buffer.from(challenge, "ascii"), privateKey).toString(
      "base64"
    );
    await expect(
      channel.attest(
        {
          clientId,
          challenge,
          signature,
          clientType: "mobile",
          clientVersion: "1.0.0",
          selfCheck: { ...clean, attestationLevel: "trusted" },
        },
        "203.0.113.7"
      )
    ).rejects.toMatchObject({ code: "CLIENT_UNTRUSTED" });
  });
  test("存量移动设备档位为空 → 换票回 CLIENT_UNKNOWN，自报 trusted 也换不到票；带链重注册后自愈", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const raw = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const clientId = clientIdOfPublicKey(raw);
    const { channel, store, warnings } = harness();
    // 缺链放行年代留下的记录：档位为空。
    await store.save({
      clientId,
      clientType: "mobile",
      platform: "android",
      keyAlgorithm: "ec-p256",
      publicKey: raw,
      keyProtection: "hardware",
      registeredAt: 0,
      lastSeenAt: 0,
    });
    const attempt = () => {
      const { challenge } = channel.issue(clientId);
      const signature = nodeSign("sha256", Buffer.from(challenge, "ascii"), privateKey).toString(
        "base64"
      );
      return channel.attest(
        {
          clientId,
          challenge,
          signature,
          clientType: "mobile",
          clientVersion: "1.0.0",
          selfCheck: { ...clean, attestationLevel: "trusted" },
        },
        "203.0.113.7"
      );
    };
    await expect(attempt()).rejects.toMatchObject({ code: "CLIENT_UNKNOWN" });
    expect(warnings).toContain("客户端换票被拒");
    // 合法壳按 CLIENT_UNKNOWN 清本地 id 后带链重注册，档位被覆盖，之后正常换票。
    await channel.register(mobileRegister({ publicKey: raw, attestation: report }));
    expect((await store.find(clientId))?.attestationLevel).toBe("degraded");
    await expect(attempt()).resolves.toHaveProperty("ticket");
  });
  test("档位为空的桌面设备不受影响：平台证明只对移动端有意义", async () => {
    const { device, sign } = desktopDevice();
    const { channel, store } = harness();
    await store.save(device);
    const { challenge } = channel.issue(device.clientId);
    await expect(
      channel.attest(
        {
          clientId: device.clientId,
          challenge,
          signature: sign(challenge),
          clientType: "desktop",
          clientVersion: "1.0.0",
          selfCheck: clean,
        },
        "203.0.113.7"
      )
    ).resolves.toHaveProperty("ticket");
  });
});

describe("设备登记表清理", () => {
  const registerDevice = async (channel: ClientChannel) => {
    const { device, sign } = desktopDevice();
    const { clientId } = await channel.register({
      clientType: "desktop",
      platform: "windows",
      clientVersion: "1.0.0",
      keyAlgorithm: "ed25519",
      publicKey: device.publicKey,
      selfCheck: clean,
    });
    return { clientId, sign };
  };
  const attestWith = (
    channel: ClientChannel,
    device: { clientId: string; sign: (challenge: string) => string },
    challenge: string
  ) =>
    channel.attest(
      {
        clientId: device.clientId,
        challenge,
        signature: device.sign(challenge),
        clientType: "desktop",
        clientVersion: "1.0.0",
        selfCheck: clean,
      },
      "203.0.113.7"
    );

  test("闲置超过保留期的登记被清，期内活跃的保留", async () => {
    const { channel, clock, store } = harness();
    const idle = await registerDevice(channel);
    const active = await registerDevice(channel);
    clock.value += CLIENT_DEVICE_IDLE_RETENTION_MS - 1_000;
    await attestWith(channel, active, channel.issue(active.clientId).challenge);
    clock.value += 2_000;

    expect(await channel.purgeIdleDevices()).toBe(1);
    expect(await store.find(idle.clientId)).toBeUndefined();
    expect(await store.find(active.clientId)).toBeDefined();
  });

  test("清理不动在途挑战与已发的票", async () => {
    const { channel, clock, store } = harness();
    const idle = await registerDevice(channel);
    const active = await registerDevice(channel);
    clock.value += CLIENT_DEVICE_IDLE_RETENTION_MS - 1_000;
    const issued = await attestWith(channel, active, channel.issue(active.clientId).challenge);
    const { challenge } = channel.issue(active.clientId);

    clock.value += 2_000;
    await channel.purgeIdleDevices();
    expect(await store.find(idle.clientId)).toBeUndefined();
    // 清理发生在挑战签发之后：该挑战仍可换票，先前的票仍可消费。
    const next = await attestWith(channel, active, challenge);
    expect(channel.consume(next.ticket, "203.0.113.7")).toBeDefined();
    expect(channel.consume(issued.ticket, "203.0.113.7")).toBeDefined();
  });

  test("注册路径上到期自动清理，窗口内不重复触发", async () => {
    const { channel, clock, store } = harness();
    let purges = 0;
    const purge = store.purgeIdle.bind(store);
    store.purgeIdle = async (before) => {
      purges += 1;
      return purge(before);
    };
    const idle = await registerDevice(channel);
    await Bun.sleep(5);
    expect(purges).toBe(1);
    await registerDevice(channel);
    await Bun.sleep(5);
    expect(purges).toBe(1);

    clock.value += CLIENT_DEVICE_IDLE_RETENTION_MS + CLIENT_DEVICE_PURGE_INTERVAL_MS;
    const fresh = await registerDevice(channel);
    await Bun.sleep(5);
    expect(purges).toBe(2);
    expect(await store.find(idle.clientId)).toBeUndefined();
    expect(await store.find(fresh.clientId)).toBeDefined();
  });

  test("清理失败只告警，不拖垮注册", async () => {
    const { channel, store, warnings } = harness();
    store.purgeIdle = async () => {
      throw new Error("db down");
    };
    await expect(registerDevice(channel)).resolves.toBeDefined();
    await Bun.sleep(5);
    expect(warnings).toContain("设备登记表清理失败");
  });
});
