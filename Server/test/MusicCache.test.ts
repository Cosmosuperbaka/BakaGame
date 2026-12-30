import { describe, expect, test } from "bun:test";
import { MusicCache } from "../src/infrastructure/music/MusicCache";
import { artistMatchHints, songMatchHints } from "../src/infrastructure/music/SongMatchHints";
import { normalizeSong } from "../src/infrastructure/music/netease/NeteaseResponse";
import { normalizeSearchSong } from "../src/infrastructure/music/qq/QQResponse";

type CacheOptions = ConstructorParameters<typeof MusicCache>[0];

/** 让出一轮事件循环，把后台刷新的整条 Promise 链跑完。 */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * 构造缓存并截下维护定时器的回调：定时器周期是写死的 60s，测试不能真等。
 * 替换只在构造期间同步生效，构造完成立刻还原，不留全局副作用，也不起真实定时器。
 */
const createCache = (options: CacheOptions) => {
  let fire: (() => void) | undefined;
  const real = globalThis.setInterval;
  globalThis.setInterval = ((fn: () => void) => {
    fire = fn;
    return { unref() {} };
  }) as typeof setInterval;
  let cache: MusicCache;
  try {
    cache = new MusicCache(options);
  } finally {
    globalThis.setInterval = real;
  }
  return {
    cache,
    maintenance: async () => {
      fire!();
      await flush();
    },
  };
};

describe("MusicCache 软/硬 TTL", () => {
  test("两端曲目注释在首查、合并请求、命中与探测后仍可匹配，不进入玩家协议", async () => {
    const { cache } = createCache({ now: () => 0, isUpstreamBusy: () => false });
    const songs = [
      normalizeSong({
        id: 1,
        name: "花",
        tns: ["花朵"],
        alia: ["动画《春天》片头曲"],
        ar: [{ name: "歌手", alia: ["艺名"] }],
      })!,
      normalizeSearchSong({
        mid: "two",
        name: "雨",
        title: "雨 (小雨)",
        subtitle: "动画《夏天》片尾曲",
        singer: [{ name: "歌手", title: "另一艺名" }],
      }),
    ];
    const load = () => cache.cached("songs", 1000, async () => songs);
    const results = await Promise.all([load(), load()]);
    results.push(await load(), cache.peek<typeof songs>("songs")!);
    for (const list of results) {
      expect(songMatchHints(list[0]!)).toEqual(["花朵", "动画《春天》片头曲"]);
      expect(songMatchHints(list[1]!)).toEqual(["雨", "动画《夏天》片尾曲"]);
      expect(artistMatchHints(list[0]!)).toEqual(["艺名"]);
      expect(artistMatchHints(list[1]!)).toEqual(["另一艺名"]);
      expect(JSON.stringify(list)).not.toMatch(/动画|艺名|花朵/u);
    }
    const detail = await cache.cached("detail", 1000, async () => songs[0]!);
    const playlist = await cache.cached("playlist", 1000, async () => ({ songs }));
    expect(songMatchHints(detail)).toEqual(songMatchHints(songs[0]!));
    expect(artistMatchHints(playlist.songs[1]!)).toEqual(["另一艺名"]);
  });

  test("命中缓存不重复回源，返回值是克隆，调用方改动不污染缓存", async () => {
    const now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => {
      calls += 1;
      return { items: [1, 2] };
    };

    const first = await cache.cached("k", 1000, loader);
    const second = await cache.cached("k", 1000, loader);
    expect(calls).toBe(1);
    expect(second).toEqual(first);

    first.items.push(3);
    expect(await cache.cached("k", 1000, loader)).toEqual({ items: [1, 2] });
  });

  test("硬过期（3×TTL）之后强制回源", async () => {
    let now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => ({ v: ++calls });

    await cache.cached("k", 1000, loader);
    now = 3001;
    expect(await cache.cached("k", 1000, loader)).toEqual({ v: 2 });
    expect(calls).toBe(2);
  });

  test("软过期（0.8×TTL）先返回旧值，再后台静默刷新", async () => {
    let now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => ({ v: ++calls });

    await cache.cached("k", 1000, loader);
    now = 900;
    expect(await cache.cached("k", 1000, loader)).toEqual({ v: 1 });
    await flush();
    expect(calls).toBe(2);
    expect(cache.peek("k")).toEqual({ v: 2 });
  });

  test("上游忙态跳过后台刷新，旧值照常服务", async () => {
    let now = 0;
    let calls = 0;
    let busy = false;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => busy });
    const loader = async () => ({ v: ++calls });

    await cache.cached("k", 1000, loader);
    now = 900;
    busy = true;
    expect(await cache.cached("k", 1000, loader)).toEqual({ v: 1 });
    await flush();
    expect(calls).toBe(1);
  });

  test("ttlForResult 返回 0 不入缓存，返回自定义 TTL 按它定硬过期", async () => {
    let now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => {
      calls += 1;
      return "x";
    };

    await cache.cached("zero", 1000, loader, { ttlForResult: () => 0 });
    await cache.cached("zero", 1000, loader, { ttlForResult: () => 0 });
    expect(calls).toBe(2);

    await cache.cached("short", 1000, loader, { ttlForResult: () => 100 });
    now = 301;
    await cache.cached("short", 1000, loader, { ttlForResult: () => 100 });
    expect(calls).toBe(4);
  });
});

describe("MusicCache 并发与负结果", () => {
  test("同键并发请求合并为一次上游调用", async () => {
    const now = 0;
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => {
      calls += 1;
      await gate;
      return { v: calls };
    };

    const pending = Promise.all([
      cache.cached("k", 1000, loader),
      cache.cached("k", 1000, loader),
      cache.cached("k", 1000, loader),
    ]);
    release();
    const [a, b, c] = await pending;
    expect(calls).toBe(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
  });

  test("cacheNegative 为 false 时空值不入缓存，缺省仍缓存负结果", async () => {
    const now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => {
      calls += 1;
      return "";
    };

    await cache.cached("neg", 1000, loader, { cacheNegative: false });
    await cache.cached("neg", 1000, loader, { cacheNegative: false });
    expect(calls).toBe(2);

    await cache.cached("pos", 1000, loader);
    await cache.cached("pos", 1000, loader);
    expect(calls).toBe(3);
  });

  for (const refresh of ["按需", "维护"] as const)
    test(`${refresh}刷新沿用非空策略与自定义期限，空地址不覆盖旧地址也不续期`, async () => {
      let now = 0;
      let calls = 0;
      const { cache, maintenance } = createCache({ now: () => now, isUpstreamBusy: () => false });
      const read = () =>
        cache.cached("url", 1_000, async () => ["有效", "", undefined, "更新"][calls++], {
          cacheNegative: false,
          ttlForResult: () => 100,
        });

      expect(await read()).toBe("有效");
      for (const at of [80, 200]) {
        now = at;
        if (refresh === "维护") await maintenance();
        else {
          expect(await read()).toBe("有效");
          await flush();
        }
        expect(cache.peek("url")).toBe("有效");
      }
      expect(calls).toBe(3);
      now = 300;
      expect(cache.peek("url")).toBeUndefined();
      expect(await read()).toBe("更新");
      expect(calls).toBe(4);
    });

  test("force 绕过缓存强制回源，invalidate 丢弃后下次回源", async () => {
    const now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => ({ v: ++calls });

    await cache.cached("k", 1000, loader);
    await cache.cached("k", 1000, loader, { force: true });
    expect(calls).toBe(2);

    cache.invalidate("k");
    await cache.cached("k", 1000, loader);
    expect(calls).toBe(3);
  });
});

describe("MusicCache peek 与维护", () => {
  test("peek 不统计命中也不触发刷新，硬过期后读不到", async () => {
    let now = 0;
    let calls = 0;
    const { cache } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => ({ v: ++calls });

    await cache.cached("k", 1000, loader);
    now = 900;
    expect(cache.peek("k")).toEqual({ v: 1 });
    await flush();
    expect(calls).toBe(1);

    now = 3001;
    expect(cache.peek("k")).toBeUndefined();
  });

  test("空闲超过 30 分钟：低命中且久未访问的条目被淘汰", async () => {
    let now = 0;
    let calls = 0;
    const { cache, maintenance } = createCache({ now: () => now, isUpstreamBusy: () => false });
    const loader = async () => ({ v: ++calls });
    // 长 TTL 让条目在 31 分钟时仍未硬过期，peek 读不到只能是被淘汰，而非过期。
    const ttl = 60 * 60_000;

    await cache.cached("idle", ttl, loader);
    now = 31 * 60_000;
    await maintenance();
    expect(cache.peek("idle")).toBeUndefined();

    await cache.cached("idle", ttl, loader);
    expect(calls).toBe(2);
  });

  test("上游忙态时连空闲淘汰也暂缓，条目原样留着", async () => {
    let now = 0;
    let busy = false;
    const { cache, maintenance } = createCache({ now: () => now, isUpstreamBusy: () => busy });
    const ttl = 60 * 60_000;

    await cache.cached("idle", ttl, async () => ({ v: 1 }));
    now = 31 * 60_000;
    busy = true;
    await maintenance();
    expect(cache.peek("idle")).toEqual({ v: 1 });

    busy = false;
    await maintenance();
    expect(cache.peek("idle")).toBeUndefined();
  });

  test("活跃期内维护刷新软过期条目，上游忙态时整段跳过", async () => {
    let now = 0;
    let calls = 0;
    let busy = false;
    const { cache, maintenance } = createCache({
      now: () => now,
      isUpstreamBusy: () => busy,
    });
    const loader = async () => ({ v: ++calls });

    await cache.cached("k", 1000, loader);
    now = 900;
    busy = true;
    await maintenance();
    expect(calls).toBe(1);

    busy = false;
    await maintenance();
    expect(calls).toBe(2);
    expect(cache.peek("k")).toEqual({ v: 2 });
  });

  test("需要号主上下文的加载器不会在维护定时器里重放，下一次访问仍能按需刷新", async () => {
    let now = 0;
    const { cache, maintenance } = createCache({
      now: () => now,
      isUpstreamBusy: () => false,
      canKeepRefresher: () => false,
    });
    let oldCalls = 0;
    let newCalls = 0;
    await cache.cached("private", 100, async () => {
      oldCalls++;
      return "第一条";
    });
    now = 90;
    await maintenance();
    expect(oldCalls).toBe(1);
    expect(cache.peek("private")).toBe("第一条");
    await cache.cached("private", 100, async () => {
      newCalls++;
      return "第二条";
    });
    await flush();
    expect(newCalls).toBe(1);
    expect(cache.peek("private")).toBe("第二条");
  });

  test("后台刷新失败经 onRefreshFailure 告警，不影响旧值", async () => {
    let now = 0;
    let calls = 0;
    const failures: Array<[string, unknown]> = [];
    const { cache } = createCache({
      now: () => now,
      isUpstreamBusy: () => false,
      onRefreshFailure: (key, error) => failures.push([key, error]),
    });
    const loader = async () => {
      calls += 1;
      if (calls === 1) return { v: 1 };
      throw new Error("upstream down");
    };

    await cache.cached("k", 1000, loader);
    now = 900;
    expect(await cache.cached("k", 1000, loader)).toEqual({ v: 1 });
    await flush();
    expect(failures).toHaveLength(1);
    expect(failures[0][0]).toBe("k");
    expect(failures[0][1]).toBeInstanceOf(Error);
  });
});
