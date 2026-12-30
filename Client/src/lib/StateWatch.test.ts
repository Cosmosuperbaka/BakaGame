import { describe, expect, it, vi } from "vitest";
import type { ServerMessage } from "@bakagame/shared";
import { createStateWatch, type StateWatchView } from "@/lib/StateWatch";

interface Doc {
  id: string;
  score: number;
}

/** 一条假连接：打开请求由用例决定何时回包，推送由用例直接塞进来。 */
function setup(connected = true) {
  const messages = new Set<(message: ServerMessage) => void>();
  const statuses = new Set<(connected: boolean) => void>();
  const opens: Array<{ id: string; resolve: () => void; reject: (error: unknown) => void }> = [];
  const close = vi.fn(() => Promise.resolve());
  const state: StateWatchView<Doc> = {
    view: null,
    live: false,
    lostAt: null,
    error: null,
    gone: false,
  };
  const watch = createStateWatch<Doc, string>({
    event: "doc",
    open: (id) => new Promise<void>((resolve, reject) => opens.push({ id, resolve, reject })),
    close,
    matches: (view, id) => view.id === id,
    missing: ({ code }) => code === "NOT_FOUND",
    publish: (patch) => Object.assign(state, patch),
    onMessage: (handler) => (messages.add(handler), () => messages.delete(handler)),
    onStatus: (handler) => {
      statuses.add(handler);
      if (connected) handler(true);
      return () => statuses.delete(handler);
    },
  });
  const push = (payload: unknown) =>
    messages.forEach((handler) =>
      handler({ type: "event", event: "doc", payload } as ServerMessage)
    );
  return {
    watch,
    state,
    opens,
    close,
    full: (doc: Doc | null, revision: number) => push({ mode: "full", revision, state: doc }),
    patch: (score: number, baseRevision: number) =>
      push({
        mode: "patch",
        baseRevision,
        revision: baseRevision + 1,
        operations: [{ op: "replace", path: "/score", value: score }],
      }),
    online: (next: boolean) => {
      connected = next;
      statuses.forEach((handler) => handler(next));
    },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("打开后随改动推送的状态", () => {
  it("先收全量再收差量；差量接不上就重新打开", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.full({ id: "a", score: 0 }, 1);
    doc.opens[0]!.resolve();
    await settle();
    doc.patch(1, 1);
    expect(doc.state).toEqual({
      view: { id: "a", score: 1 },
      live: true,
      lostAt: null,
      error: null,
      gone: false,
    });

    doc.patch(9, 7);
    expect(doc.opens).toHaveLength(2);
    const lostAt = doc.state.lostAt;
    expect(lostAt).toBeGreaterThan(0);
    expect(doc.state.live).toBe(false);
    // 重新打开期间旧内容留着，迟到的差量不会接在旧基线上。
    doc.patch(9, 2);
    expect(doc.opens).toHaveLength(2);
    expect(doc.state).toMatchObject({ view: { id: "a", score: 1 }, live: false, lostAt });
    doc.full({ id: "a", score: 5 }, 8);
    expect(doc.state).toMatchObject({ view: { id: "a", score: 5 }, live: true, lostAt: null });
  });

  it("已经收到全量但打开回包还在路上时发生断档，也立即只读并补要全量", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.full({ id: "a", score: 1 }, 1);
    doc.patch(3, 2);
    expect(doc.state).toMatchObject({ live: false, view: { score: 1 } });
    expect(doc.opens).toHaveLength(2);
    doc.opens[0]!.resolve();
    await settle();
    expect(doc.state.error).toBeNull();
    doc.full({ id: "a", score: 4 }, 4);
    doc.opens[1]!.resolve();
    await settle();
    expect(doc.state).toMatchObject({ view: { score: 4 }, live: true, lostAt: null });
  });

  it("换看另一份时撤下旧的，前一份晚到的推送不会顶上来", async () => {
    const doc = setup();
    const stop = doc.watch.watch("a");
    doc.full({ id: "a", score: 0 }, 1);
    doc.opens[0]!.resolve();
    await settle();
    stop();
    expect(doc.close).toHaveBeenCalledTimes(1);
    doc.watch.watch("b");
    expect(doc.state.view).toBeNull();
    doc.full({ id: "a", score: 3 }, 2);
    // 关掉前一份的空状态：不能当成新的这份被收回。
    doc.full(null, 3);
    expect(doc.state).toEqual({ view: null, live: false, lostAt: null, error: null, gone: false });
    doc.full({ id: "b", score: 0 }, 4);
    expect(doc.state.view?.id).toBe("b");
  });

  it("后来的顶掉前面的，前面那次的停止不会关掉现在这份", () => {
    const doc = setup();
    const stop = doc.watch.watch("a");
    doc.watch.watch("b");
    stop();
    expect(doc.close).not.toHaveBeenCalled();
  });

  it("断线留着旧内容但不再当成最新，重连自动重新打开，旧请求的失败不算数", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.full({ id: "a", score: 2 }, 1);
    doc.online(false);
    doc.full({ id: "a", score: 3 }, 2);
    doc.opens[0]!.reject(new Error("closed"));
    await settle();
    const lostAt = doc.state.lostAt;
    expect(lostAt).toBeGreaterThan(0);
    const stale = { view: { id: "a", score: 2 }, live: false, lostAt, error: null, gone: false };
    expect(doc.state).toEqual(stale);
    doc.online(true);
    expect(doc.opens).toHaveLength(2);
    // 连上了，新的全量还没到：手上的仍是断线前的内容。
    expect(doc.state).toEqual(stale);
    doc.full({ id: "a", score: 4 }, 1);
    expect(doc.state).toMatchObject({ view: { score: 4 }, live: true, lostAt: null });
  });

  it("反复断线时停住的时刻记最早的一次；换看另一份时清掉", () => {
    vi.useFakeTimers({ now: 5_000 });
    try {
      const doc = setup();
      doc.watch.watch("a");
      doc.full({ id: "a", score: 2 }, 1);
      doc.online(false);
      const first = doc.state.lostAt;
      vi.advanceTimersByTime(8_000);
      doc.online(true);
      doc.online(false);
      expect(first).not.toBeNull();
      expect(doc.state.lostAt).toBe(first);
      doc.watch.watch("b");
      expect(doc.state.lostAt).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("重连后没能重新打开：能重试的留着旧内容并给出原因，不在了的把旧内容撤下", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.full({ id: "a", score: 2 }, 1);
    doc.opens[0]!.resolve();
    await settle();
    doc.online(false);
    doc.online(true);
    doc.opens[1]!.reject({ code: "TIMEOUT", message: "请求超时" });
    await settle();
    expect(doc.state).toMatchObject({
      view: { score: 2 },
      live: false,
      error: { message: "请求超时" },
      gone: false,
    });

    doc.watch.retry();
    doc.opens[2]!.reject({ code: "NOT_FOUND", message: "已经删除" });
    await settle();
    expect(doc.state).toMatchObject({
      view: null,
      live: false,
      error: { message: "已经删除" },
      gone: true,
    });
  });

  it("没断线但差量接不上、又没能重新打开：手上的已经落后，不再当成最新", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.full({ id: "a", score: 2 }, 1);
    doc.opens[0]!.resolve();
    await settle();
    doc.patch(3, 5);
    doc.opens[1]!.reject({ code: "TIMEOUT", message: "请求超时" });
    await settle();
    expect(doc.state).toMatchObject({
      view: { score: 2 },
      live: false,
      error: { message: "请求超时" },
    });
  });

  it("离开时撤下失败的结论，下一份不从它开始", async () => {
    const doc = setup();
    const stop = doc.watch.watch("a");
    doc.opens[0]!.reject({ code: "NOT_FOUND", message: "不存在" });
    await settle();
    expect(doc.state.gone).toBe(true);
    stop();
    expect(doc.state).toEqual({ view: null, live: false, lostAt: null, error: null, gone: false });
  });

  it("离开再回来：连着就先看上次留下的，没能重新打开再说它停在离开的那一刻", async () => {
    vi.useFakeTimers({ now: 5_000 });
    try {
      const doc = setup();
      const stop = doc.watch.watch("a");
      doc.full({ id: "a", score: 2 }, 1);
      doc.opens[0]!.resolve();
      await vi.advanceTimersByTimeAsync(1_000);
      stop();
      await vi.advanceTimersByTimeAsync(8_000);
      doc.watch.watch("a");
      expect(doc.state).toMatchObject({ view: { score: 2 }, live: false, lostAt: null });
      doc.opens[1]!.reject({ code: "TIMEOUT", message: "请求超时" });
      await vi.advanceTimersByTimeAsync(0);
      expect(doc.state).toMatchObject({ view: { score: 2 }, live: false });
      expect(doc.state.lostAt).toBeLessThan(7_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("没连上时回来看：上次留下的从离开那一刻起就没再更新", async () => {
    vi.useFakeTimers({ now: 5_000 });
    try {
      const doc = setup();
      const stop = doc.watch.watch("a");
      doc.full({ id: "a", score: 2 }, 1);
      doc.opens[0]!.resolve();
      await vi.advanceTimersByTimeAsync(1_000);
      stop();
      doc.online(false);
      await vi.advanceTimersByTimeAsync(8_000);
      doc.watch.watch("a");
      expect(doc.opens).toHaveLength(1);
      expect(doc.state).toMatchObject({ view: { score: 2 }, live: false });
      expect(doc.state.lostAt).toBeLessThan(7_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("没连上时不发打开请求；离开时也不发关闭", () => {
    const doc = setup(false);
    const stop = doc.watch.watch("a");
    expect(doc.opens).toHaveLength(0);
    stop();
    expect(doc.close).not.toHaveBeenCalled();
  });

  it("打开失败给出原因，重试成功后撤下；打开了却没有内容也算失败", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.opens[0]!.reject({ code: "TIMEOUT", message: "请求超时" });
    await settle();
    expect(doc.state).toMatchObject({ error: { message: "请求超时" }, gone: false });
    doc.watch.retry();
    expect(doc.state.error).toBeNull();
    doc.opens[1]!.resolve();
    await settle();
    expect(doc.state.error?.code).toBe("STATE_MISSING");
  });

  it("忘掉之后，旧内容不再出现：重新看同一份也从空的开始，迟到的差量不会把它拼回来", async () => {
    const doc = setup();
    const stop = doc.watch.watch("a");
    doc.full({ id: "a", score: 2 }, 1);
    doc.opens[0]!.resolve();
    await settle();
    doc.watch.reset();
    expect(doc.state).toEqual({ view: null, live: false, lostAt: null, error: null, gone: false });
    doc.patch(3, 1);
    doc.full({ id: "a", score: 4 }, 3);
    expect(doc.state.view).toBeNull();
    stop();
    doc.watch.watch("a");
    expect(doc.state.view).toBeNull();
  });

  it("打开之后收到空状态，说明这一份被收回了", async () => {
    const doc = setup();
    doc.watch.watch("a");
    doc.full({ id: "a", score: 0 }, 1);
    doc.opens[0]!.resolve();
    await settle();
    doc.full(null, 2);
    expect(doc.state).toEqual({ view: null, live: false, lostAt: null, error: null, gone: true });
  });
});
