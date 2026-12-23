import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, type Deferred } from "@/test/Deferred";
import {
  QUERY_CACHE_LIMIT,
  clearQueries,
  dropQuery,
  ensureQuery,
  invalidateQueries,
  readQuery,
  refreshQuery,
  subscribeQuery,
  writeQuery,
  type Query,
} from "./QueryCache";

/** 每次请求都停在半路、由用例按顺序放行的查询。 */
const manualQuery = (key = "users/list/1", staleMs = 30_000) => {
  const requests: Array<Deferred<string>> = [];
  const fetch = vi.fn(() => {
    const request = deferred<string>();
    requests.push(request);
    return request.promise;
  });
  return { query: { key, fetch, staleMs } satisfies Query<string>, fetch, requests };
};

/** 让已经放行的请求走完各自的回调。 */
const settle = () => vi.advanceTimersByTimeAsync(0);

const unsubscribes: Array<() => void> = [];
/** 有人正看着这个键。 */
const watch = (key: string, listener: () => void = () => {}) =>
  unsubscribes.push(subscribeQuery(key, listener));

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  return () => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    clearQueries();
    vi.useRealTimers();
  };
});

describe("读取", () => {
  it("同一个键在途时只发一个请求，先后来的都拿到同一份结果", async () => {
    const { query, fetch, requests } = manualQuery();
    const first = ensureQuery(query);
    const second = ensureQuery(query);
    refreshQuery(query.key);
    expect(fetch).toHaveBeenCalledTimes(1);

    requests[0]!.resolve("甲");
    await Promise.all([first, second]);
    expect(readQuery(query.key)).toMatchObject({
      data: "甲",
      fetching: false,
      updatedAt: 1_000_000,
    });
  });

  it("新鲜期内不再请求；过了新鲜期在后台重取，期间旧数据照常可读", async () => {
    const { query, fetch, requests } = manualQuery();
    void ensureQuery(query);
    requests[0]!.resolve("旧");
    await settle();

    vi.setSystemTime(1_029_999);
    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1_030_000);
    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(readQuery(query.key)).toMatchObject({ data: "旧", fetching: true });

    requests[1]!.resolve("新");
    await settle();
    expect(readQuery(query.key)).toMatchObject({ data: "新", updatedAt: 1_030_000 });
  });

  it("后台重取失败时留着旧数据和它的读取时刻，并给出原因；再取成功后原因消失", async () => {
    const { query, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    requests[0]!.resolve("旧");
    await settle();

    vi.setSystemTime(1_100_000);
    const cause = new Error("断网");
    refreshQuery(query.key);
    requests[1]!.reject(cause);
    await settle();
    expect(readQuery(query.key)).toMatchObject({
      data: "旧",
      error: cause,
      updatedAt: 1_000_000,
      fetching: false,
    });

    void ensureQuery(query);
    requests[2]!.resolve("新");
    await settle();
    expect(readQuery(query.key)).toMatchObject({ data: "新", error: null });
  });

  it("取数函数同步抛错也落成失败，不往外抛", async () => {
    const cause = new Error("还没准备好");
    const query: Query<string> = {
      key: "broken",
      staleMs: 0,
      fetch: () => {
        throw cause;
      },
    };
    watch(query.key);
    await expect(ensureQuery(query)).resolves.toBeUndefined();
    expect(readQuery(query.key).error).toBe(cause);
  });
});

describe("快照", () => {
  it("没变化时是同一个对象，变化时整体换新、旧对象不被改动", async () => {
    const { query, requests } = manualQuery();
    expect(readQuery("没读过的键")).toBe(readQuery("另一个没读过的键"));

    const seen: unknown[] = [];
    watch(query.key, () => seen.push(readQuery(query.key)));
    const before = readQuery(query.key);
    void ensureQuery(query);
    const fetching = readQuery(query.key);
    expect(fetching).not.toBe(before);
    expect(readQuery(query.key)).toBe(fetching);

    requests[0]!.resolve("甲");
    await settle();
    const done = readQuery(query.key);
    expect(done).not.toBe(fetching);
    expect(fetching).toMatchObject({ data: null, fetching: true });
    expect(readQuery(query.key)).toBe(done);
    expect(seen).toEqual([fetching, done]);

    // 还新鲜：核对一次不该惊动任何人。
    void ensureQuery(query);
    expect(readQuery(query.key)).toBe(done);
    expect(seen).toHaveLength(2);
  });
});

describe("预取", () => {
  it("没人订阅的失败不留痕，之后真正打开时照常请求", async () => {
    const { query, fetch, requests } = manualQuery();
    const prefetch = ensureQuery(query);
    requests[0]!.reject(new Error("403"));
    await expect(prefetch).resolves.toBeUndefined();
    expect(readQuery(query.key)).toMatchObject({ data: null, error: null, fetching: false });

    watch(query.key);
    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("放久了的数据在没人看时重取失败：旧数据还在，也不留下没人见过的错误", async () => {
    const { query, fetch, requests } = manualQuery();
    void ensureQuery(query);
    requests[0]!.resolve("旧");
    await settle();
    vi.advanceTimersByTime(query.staleMs);
    void ensureQuery(query);
    requests[1]!.reject(new Error("断网"));
    await settle();
    expect(readQuery(query.key)).toMatchObject({ data: "旧", error: null, fetching: false });

    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("预取还在路上时打开面板：接着用同一个请求，这时失败就要让人看见", async () => {
    const { query, fetch, requests } = manualQuery();
    void ensureQuery(query);
    watch(query.key);
    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(1);

    const cause = new Error("断网");
    requests[0]!.reject(cause);
    await settle();
    expect(readQuery(query.key).error).toBe(cause);
  });
});

describe("写操作之后的失效", () => {
  it("正在被看着的立刻重取，没人看的只标旧、下次用到再取", async () => {
    const watched = manualQuery("users/list/1");
    const idle = manualQuery("users/list/2");
    watch(watched.query.key);
    for (const { query, requests } of [watched, idle]) {
      void ensureQuery(query);
      requests[0]!.resolve("旧");
    }
    await settle();

    invalidateQueries(["users/list"]);
    expect(watched.fetch).toHaveBeenCalledTimes(2);
    expect(idle.fetch).toHaveBeenCalledTimes(1);
    expect(readQuery(watched.query.key)).toMatchObject({ data: "旧", outdated: true });
    expect(readQuery(idle.query.key)).toMatchObject({ data: "旧", outdated: true });

    // 还在新鲜期里，但已经知道它旧了。
    void ensureQuery(idle.query);
    expect(idle.fetch).toHaveBeenCalledTimes(2);

    watched.requests[1]!.resolve("新");
    await settle();
    expect(readQuery(watched.query.key)).toMatchObject({ data: "新", outdated: false });
  });

  it("只按整段前缀匹配", async () => {
    const one = manualQuery("users/detail/u-1");
    const ten = manualQuery("users/detail/u-10");
    for (const { query, requests } of [one, ten]) {
      void ensureQuery(query);
      requests[0]!.resolve("旧");
    }
    await settle();
    invalidateQueries(["users/detail/u-1"]);
    expect(readQuery(one.query.key).outdated).toBe(true);
    expect(readQuery(ten.query.key).outdated).toBe(false);
  });

  it("失效时有请求在途：它可能读在写之前，结果不采用，回来后再取一次", async () => {
    const { query, fetch, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    requests[0]!.resolve("最初");
    await settle();

    refreshQuery(query.key);
    invalidateQueries([query.key]);
    invalidateQueries([query.key]);
    expect(fetch).toHaveBeenCalledTimes(2);

    requests[1]!.resolve("写之前读到的");
    await settle();
    expect(readQuery(query.key)).toMatchObject({ data: "最初", outdated: true, fetching: true });
    expect(fetch).toHaveBeenCalledTimes(3);

    requests[2]!.resolve("写之后读到的");
    await settle();
    expect(readQuery(query.key)).toMatchObject({
      data: "写之后读到的",
      outdated: false,
      fetching: false,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("失效时首次读取还在途：先顶上这份、仍标旧，再取一次", async () => {
    const { query, fetch, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    invalidateQueries([query.key]);
    requests[0]!.resolve("写之前读到的");
    await settle();
    expect(readQuery(query.key)).toMatchObject({ data: "写之前读到的", outdated: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("失效时在途的是没人看的预取：结果标旧，真正打开时再取", async () => {
    const { query, fetch, requests } = manualQuery();
    void ensureQuery(query);
    invalidateQueries([query.key]);
    requests[0]!.resolve("写之前读到的");
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readQuery(query.key).outdated).toBe(true);
    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("在途请求失败也要补取那一次，不把失败当成写之后的结果", async () => {
    const { query, fetch, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    invalidateQueries([query.key]);
    requests[0]!.reject(new Error("断网"));
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(readQuery(query.key)).toMatchObject({ error: null, fetching: true });
  });
});

describe("用回执改写缓存", () => {
  it("直接换成写操作带回的内容，不为它再发请求", async () => {
    const { query, fetch, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    requests[0]!.resolve("旧");
    await settle();
    vi.setSystemTime(1_005_000);
    writeQuery<string>(query.key, (data) => `${data}→新`);
    expect(readQuery(query.key)).toMatchObject({ data: "旧→新", updatedAt: 1_005_000 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("写的时候有请求在途：不让它带着旧内容盖回来", async () => {
    const { query, fetch, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    requests[0]!.resolve("旧");
    await settle();

    refreshQuery(query.key);
    writeQuery<string>(query.key, () => "回执");
    requests[1]!.resolve("旧");
    await settle();
    expect(readQuery(query.key).data).toBe("回执");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("没读过的键不凭空造一条", () => {
    const next = vi.fn(() => "回执");
    writeQuery("没读过", next);
    expect(next).not.toHaveBeenCalled();
    expect(readQuery("没读过").data).toBeNull();
  });
});

describe("丢掉一份", () => {
  it("下次用到当没读过，还在路上的那次也不算数", async () => {
    const { query, fetch, requests } = manualQuery();
    void ensureQuery(query);
    requests[0]!.resolve("甲");
    await settle();
    dropQuery(query.key);
    expect(readQuery(query.key).data).toBeNull();

    void ensureQuery(query);
    expect(fetch).toHaveBeenCalledTimes(2);
    dropQuery(query.key);
    requests[1]!.resolve("迟到");
    await settle();
    expect(readQuery(query.key).data).toBeNull();
  });

  it("正有人看着的不动", async () => {
    const { query, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    requests[0]!.resolve("甲");
    await settle();
    dropQuery(query.key);
    expect(readQuery(query.key).data).toBe("甲");
  });
});

describe("清空", () => {
  it("清空之后，清空之前发出的请求不再算数", async () => {
    const watched = manualQuery("users/list/1");
    const idle = manualQuery("users/list/2");
    const listener = vi.fn();
    watch(watched.query.key, listener);
    void ensureQuery(watched.query);
    void ensureQuery(idle.query);
    clearQueries();
    listener.mockClear();

    watched.requests[0]!.resolve("上一个账号的");
    idle.requests[0]!.resolve("上一个账号的");
    await settle();
    expect(readQuery(watched.query.key)).toMatchObject({ data: null, fetching: false });
    expect(readQuery(idle.query.key).data).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it("清空后重新请求的，不会被更早的那次盖掉", async () => {
    const { query, requests } = manualQuery();
    watch(query.key);
    void ensureQuery(query);
    clearQueries();
    void ensureQuery(query);
    requests[1]!.resolve("这个账号的");
    requests[0]!.resolve("上一个账号的");
    await settle();
    expect(readQuery(query.key).data).toBe("这个账号的");
  });

  it("已有的数据当场清掉并通知还订阅着的人", async () => {
    const { query, requests } = manualQuery();
    const listener = vi.fn();
    watch(query.key, listener);
    void ensureQuery(query);
    requests[0]!.resolve("甲");
    await settle();
    listener.mockClear();
    clearQueries();
    expect(readQuery(query.key).data).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("容量", () => {
  const fill = async (count: number) => {
    for (let index = 0; index < count; index += 1)
      await ensureQuery({ key: `fill/${index}`, fetch: async () => index, staleMs: 1 });
  };

  it("超出上限时淘汰最久没用的，有人订阅的一条不动", async () => {
    const watched = manualQuery("watched");
    const idle = manualQuery("idle");
    watch(watched.query.key);
    for (const { query, requests } of [watched, idle]) {
      void ensureQuery(query);
      requests[0]!.resolve("甲");
    }
    await settle();

    await fill(QUERY_CACHE_LIMIT);
    expect(readQuery("watched").data).toBe("甲");
    expect(readQuery("idle").data).toBeNull();
    expect(readQuery("fill/0").data).toBeNull();
    expect(readQuery(`fill/${QUERY_CACHE_LIMIT - 1}`).data).toBe(QUERY_CACHE_LIMIT - 1);
  });

  it("刚用过的比早先用过的留得久", async () => {
    await fill(QUERY_CACHE_LIMIT);
    await ensureQuery({ key: "fill/0", fetch: async () => "重取", staleMs: Infinity });
    await ensureQuery({ key: "新来的", fetch: async () => "甲", staleMs: 1 });
    expect(readQuery("fill/0").data).toBe(0);
    expect(readQuery("fill/1").data).toBeNull();
  });

  it("全都有人订阅时宁可超出上限，也不丢正在显示的", async () => {
    for (let index = 0; index <= QUERY_CACHE_LIMIT; index += 1) watch(`fill/${index}`);
    await fill(QUERY_CACHE_LIMIT + 1);
    expect(readQuery("fill/0").data).toBe(0);
    expect(readQuery(`fill/${QUERY_CACHE_LIMIT}`).data).toBe(QUERY_CACHE_LIMIT);
  });
});
