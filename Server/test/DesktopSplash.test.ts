import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("恢复联网后旧探测失败不会盖掉新结果或再启动倒计时", async () => {
  const html = readFileSync(new URL("../../Desktop/splash/index.html", import.meta.url), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/iu)![1]!;
  const probes: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  let online!: () => void;
  let countdowns = 0;
  let entries = 0;
  const window = {
    __BAKA_SPLASH__: { site: "https://example.com" },
    __BAKA_UA_READY__: true,
    location: { replace: () => entries++ },
    addEventListener: (_name: string, listener: () => void) => (online = listener),
    setInterval: () => ++countdowns,
    setTimeout: () => 1,
    clearInterval: () => {},
    clearTimeout: () => {},
  };
  runInNewContext(script, {
    window,
    document: { getElementById: () => ({ addEventListener: () => {} }) },
    AbortController,
    fetch: () => {
      const probe = Promise.withResolvers<void>();
      probes.push(probe);
      return probe.promise;
    },
  });
  online();
  expect(probes).toHaveLength(2);
  probes[1]!.resolve();
  await Promise.resolve();
  probes[0]!.reject(new Error("旧网络断开"));
  await Promise.resolve();
  expect(entries).toBe(1);
  expect(countdowns).toBe(0);
});
