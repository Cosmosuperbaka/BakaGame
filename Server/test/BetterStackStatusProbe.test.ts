import { describe, expect, test } from "bun:test";
import {
  BetterStackStatusProbe,
  monitorReadings,
} from "../src/infrastructure/BetterStackStatusProbe";
import { combineStatusProbes } from "../src/infrastructure/ExternalStatusProbe";
import { addSample, emptyCount, latencyOf } from "../src/infrastructure/StatusCounts";
import { requestUrlText } from "./RequestFixtures";
import { fakeFetch } from "./support/Fetch";

/** 夹具假令牌：仅供本文件构造探针，不是任何环境的真实凭据。 */
const fixtureToken = ["test", "token"].join("-");
const monitor = (status: string, paused = false, averageResponseTime?: unknown, id = "1") => ({
  id,
  attributes: {
    status,
    paused,
    ...(averageResponseTime === undefined ? {} : { average_response_time: averageResponseTime }),
  },
});
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ data }), {
    status,
    headers: { "content-type": "application/json" },
  });

const monitors = { bangumi: "111", qqmusic: "222", netease: "333", qq: "444" };

describe("Better Stack 外部监测探针", () => {
  test("按只读令牌请求 monitors，映射到的组件各自读出等级与延迟", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const fetcher = fakeFetch(async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = requestUrlText(input);
      seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
      return json([
        monitor("up", false, 132.4, "111"),
        monitor("down", false, 900, "222"),
        monitor("up", false, undefined, "333"),
        monitor("up", false, "210", "444"),
        monitor("up", false, 50, "999"),
      ]);
    });
    const probe = new BetterStackStatusProbe({
      apiKey: fixtureToken,
      monitors,
      fetcher,
      baseUrl: "https://status.example.com/api/v2/",
    });

    const reading = await probe.read();
    expect(seenUrl).toBe("https://status.example.com/api/v2/monitors?page[size]=100");
    expect(seenAuth).toBe(`Bearer ${fixtureToken}`);
    expect(reading).toEqual({
      bangumi: { level: "operational", latencyMs: 132 },
      qqmusic: { level: "degraded", latencyMs: null },
      netease: { level: "operational", latencyMs: null },
      qq: { level: "operational", latencyMs: 210 },
    });
  });

  test("未映射的组件不出现，暂停与未知不替它下结论", () => {
    expect(monitorReadings([monitor("up")], { bangumi: "1" })).toEqual({
      bangumi: { level: "operational", latencyMs: null },
    });
    expect(monitorReadings([monitor("up", true)], { bangumi: "1" })).toEqual({
      bangumi: { level: "unknown", latencyMs: null },
    });
    expect(monitorReadings([monitor("pending")], { bangumi: "1" })).toEqual({
      bangumi: { level: "unknown", latencyMs: null },
    });
    expect(monitorReadings([monitor("up")], {})).toEqual({});
    expect(monitorReadings(null, monitors)).toEqual({});
    expect(monitorReadings([{}, "bad"], monitors)).toEqual({});
    // 非法的延迟读数不编造：字符串数字可解析，解析不了的读作没有延迟。
    expect(monitorReadings([monitor("up", false, "fast")], { bangumi: "1" })).toEqual({
      bangumi: { level: "operational", latencyMs: null },
    });
  });

  test("空值和非时长类型不伪造零延迟，真实的零与十进制小数仍可用", () => {
    const read = (raw: unknown) =>
      monitorReadings([monitor("up", false, raw)], { bangumi: "1" }).bangumi;
    for (const raw of [null, false, true, "", "  ", [], [12], {}, "0x10", -1, Infinity, 1e100]) {
      expect(read(raw)).toEqual({ level: "operational", latencyMs: null });
    }
    for (const raw of [0, "0", " 0.0 "]) expect(read(raw)?.latencyMs).toBe(0);
    expect(read(" 12.6 ")?.latencyMs).toBe(13);
  });

  test("监测方缺延迟时直连可补齐，双方都缺时不稀释历史均值", async () => {
    const primary = new BetterStackStatusProbe({
      apiKey: fixtureToken,
      monitors,
      fetcher: fakeFetch(async () =>
        json([
          monitor("up", false, null, "111"),
          monitor("up", false, "", "222"),
          monitor("up", false, 0, "333"),
        ])
      ),
    });
    const combined = combineStatusProbes(primary, {
      read: async () => ({
        bangumi: { level: "operational", latencyMs: 86 },
        netease: { level: "operational", latencyMs: 33 },
      }),
    });
    const reading = await combined.read();
    expect(reading?.bangumi?.latencyMs).toBe(86);
    expect(reading?.netease?.latencyMs).toBe(0);
    expect(reading?.qqmusic).toEqual({ level: "operational", latencyMs: null });
    const samples = emptyCount();
    addSample(samples, "operational", 115);
    addSample(samples, "operational", reading?.qqmusic?.latencyMs ?? null);
    expect(samples.total).toBe(2);
    expect(latencyOf([samples])).toBe(115);
  });

  test("上游异常时回未知，失败结果只短暂缓存：期内不重打，期满恢复重试", async () => {
    let calls = 0;
    let clock = 1_000;
    const fetcher = fakeFetch(async () => {
      calls += 1;
      if (calls === 1) return new Response("{}", { status: 503 });
      return json([monitor("up", false, 100, "111")]);
    });
    const probe = new BetterStackStatusProbe({
      apiKey: fixtureToken,
      monitors,
      fetcher,
      now: () => clock,
    });

    expect(await probe.read()).toBeNull();
    // 故障期间每次状态快照都打一次上游只会放大请求：短暂缓存失败。
    clock += 5_000;
    expect(await probe.read()).toBeNull();
    expect(calls).toBe(1);
    // 缓存期满后立刻恢复重试，不会把一次抖动固化成长时间未知。
    clock += 6_000;
    expect(await probe.read()).toEqual({ bangumi: { level: "operational", latencyMs: 100 } });
    expect(calls).toBe(2);
  });

  test("网络异常时回未知", async () => {
    const probe = new BetterStackStatusProbe({
      apiKey: fixtureToken,
      monitors,
      fetcher: fakeFetch(async () => {
        throw new TypeError("fetch failed");
      }),
    });
    expect(await probe.read()).toBeNull();
  });

  test("成功结果短时缓存，过期后重新请求", async () => {
    let calls = 0;
    let clock = 1_000;
    const probe = new BetterStackStatusProbe({
      apiKey: fixtureToken,
      monitors: { bangumi: "1" },
      now: () => clock,
      cacheTtlMs: 30_000,
      fetcher: fakeFetch(async () => {
        calls += 1;
        return json([monitor("up", false, 100, "1")]);
      }),
    });

    expect(await probe.read()).toEqual({ bangumi: { level: "operational", latencyMs: 100 } });
    clock += 10_000;
    expect(await probe.read()).toEqual({ bangumi: { level: "operational", latencyMs: 100 } });
    expect(calls).toBe(1);

    clock += 30_000;
    expect(await probe.read()).toEqual({ bangumi: { level: "operational", latencyMs: 100 } });
    expect(calls).toBe(2);
  });
});
