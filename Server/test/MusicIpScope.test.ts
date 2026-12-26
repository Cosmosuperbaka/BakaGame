import { describe, expect, it } from "bun:test";
import { parseChinaIpRanges } from "../src/infrastructure/music/ChinaIpRanges";
import {
  currentNeteaseOwnerIp,
  MusicIpScopeRegistry,
  runWithAnonymousMusicIpScope,
  withNeteaseOwnerIp,
} from "../src/infrastructure/music/MusicIpScope";

const createRegistry = (now: () => number = () => 0) => {
  let seed = 0;
  return new MusicIpScopeRegistry({
    now,
    // 确定性但每次不同的随机源，保证不同 scope 拿到不同 IP。
    random: { nextFloat: () => ((seed += 1) * 0.6180339887) % 1 },
    chinaIpRanges: parseChinaIpRanges("1.0.0.0/8"),
    platformKey: "netease",
  });
};

describe("音乐请求 IP 归属", () => {
  it("持续被使用的匿名玩家地址不会被大量新连接挤掉而漂移", () => {
    const registry = createRegistry();
    const busyScope = "player:busy";
    const busyIp = registry.ensureScopeIp(busyScope);

    // 远超登记表容量的新连接涌入，房主期间持续有请求。
    for (let index = 0; index < 6_000; index += 1) {
      registry.ensureScopeIp(`player:conn-${index}`);
      if (index % 10 === 0) expect(registry.ensureScopeIp(busyScope)).toBe(busyIp);
    }
    expect(registry.ensureScopeIp(busyScope)).toBe(busyIp);
  });

  it("并发请求只继承自己的有效地址，匿名任务清空归属，退出后恢复", async () => {
    await Promise.all(
      ["192.0.2.5", "2001:db8::52"].map((ip) =>
        withNeteaseOwnerIp(` ${ip} `, async () => {
          await Promise.resolve();
          expect(currentNeteaseOwnerIp()).toBe(ip);
          await runWithAnonymousMusicIpScope(async () => {
            expect(currentNeteaseOwnerIp()).toBeUndefined();
          });
          expect(withNeteaseOwnerIp("192.0.2.5, 192.0.2.6", currentNeteaseOwnerIp)).toBeUndefined();
          expect(currentNeteaseOwnerIp()).toBe(ip);
        })
      )
    );
    expect(currentNeteaseOwnerIp()).toBeUndefined();
  });

  it("扫码会话的出口归属超过有效期后读不到，未过期时可读", () => {
    let now = 1_000_000;
    const registry = createRegistry(() => now);
    withNeteaseOwnerIp("192.0.2.55", () => registry.setLoginScope("unikey-1", "qr-login:one"));

    now += 9 * 60_000;
    expect(registry.getLoginScope("unikey-1")).toMatchObject({
      scope: "qr-login:one",
      ownerIp: "192.0.2.55",
    });
    now += 2 * 60_000;
    expect(registry.getLoginScope("unikey-1")).toBeUndefined();
  });
});
