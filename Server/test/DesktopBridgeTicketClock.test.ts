import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

/**
 * 桌面壳注入脚本里票据到期的判定：脚本内嵌在 Rust 源码里，跑不进前端测试，
 * 这里把原文取出来在隔离上下文里真跑一遍，钉住「时钟偏差不影响票的可用判定」。
 */
const BRIDGE_SOURCE = readFileSync(
  resolve(import.meta.dir, "../../Desktop/src-tauri/src/bridge.rs"),
  "utf8"
);
const SCRIPT = (() => {
  const match = /const BRIDGE_JS: &str = r#"([\s\S]*?)"#;/.exec(BRIDGE_SOURCE);
  if (!match) throw new Error("没有在 bridge.rs 里找到桥接脚本原文");
  return match[1]
    .replaceAll("__BAKA_CLIENT_VERSION__", "0.0.0")
    .replaceAll("__BAKA_SITE_ORIGIN__", JSON.stringify("https://game.example.com"));
})();

type TicketReply = { ticket: string; ttlMs?: number; expiresAt?: number };

function harness(options: {
  wallNow: number;
  reply: () => TicketReply;
  /** 页面地址；缺省是站点。壳的本地启动页上桥接脚本不注入。 */
  location?: URL;
  subframe?: boolean;
  rejectChannel?: boolean;
}) {
  const clock = { wall: options.wallNow, mono: 1_000 };
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const invokes: string[] = [];
  const screenChanges: unknown[] = [];
  const sandbox: Record<string, unknown> = {
    Date: { now: () => clock.wall },
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    setInterval: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    location: options.location ?? new URL("https://game.example.com/cee"),
  };
  const windowObject: Record<string, unknown> = {
    performance: { now: () => clock.mono },
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args: unknown) => {
        invokes.push(command);
        if (command === "baka_secure_screen") screenChanges.push(args);
        return options.reply();
      },
    },
  };
  windowObject.top = options.subframe ? {} : windowObject;
  if (options.rejectChannel) {
    Object.defineProperty(windowObject, "__BAKA_CHANNEL__", { value: undefined, writable: true });
  }
  sandbox.window = windowObject;
  runInNewContext(SCRIPT, sandbox, { filename: "bridge.rs(js)" });
  const settle = async () => {
    for (let index = 0; index < 5; index += 1) await new Promise((r) => setImmediate(r));
  };
  const poll = () => timers.find((timer) => timer.ms === 4000)?.fn();
  const channel = () =>
    (windowObject.__BAKA_CHANNEL__ ?? {}) as {
      channelTicket: string;
      setSecureScreen: (enabled: boolean) => void;
    };
  return { clock, invokes, screenChanges, settle, poll, channel, windowObject };
}

const ticketCalls = (invokes: string[]) => invokes.filter((name) => name === "baka_ticket").length;

test("本机时钟比服务端快：新票照样可用，轮询不会反复重签", async () => {
  const serverNow = 5_000_000;
  const localNow = serverNow + 100_000;
  const h = harness({
    wallNow: localNow,
    reply: () => ({ ticket: "T1", ttlMs: 30_000, expiresAt: serverNow + 30_000 }),
  });
  await h.settle();
  const before = ticketCalls(h.invokes);
  h.poll();
  await h.settle();
  expect(ticketCalls(h.invokes)).toBe(before);
  expect(h.channel().channelTicket).toBe("T1");
});

test("过了有效期的票会被轮询换掉，改时间或休眠都不会让旧票复活", async () => {
  const h = harness({ wallNow: 9_000_000, reply: () => ({ ticket: "T", ttlMs: 30_000 }) });
  await h.settle();
  const before = ticketCalls(h.invokes);
  // 过去 26 秒：离过期已不足余量，必须重签。
  h.clock.mono += 26_000;
  h.clock.wall += 26_000;
  h.poll();
  await h.settle();
  expect(ticketCalls(h.invokes)).toBe(before + 1);
  // 休眠：单调时钟几乎没走，墙上时钟差值走了十分钟，也必须重签。
  const afterRefresh = ticketCalls(h.invokes);
  h.clock.mono += 1_000;
  h.clock.wall += 600_000;
  h.poll();
  await h.settle();
  expect(ticketCalls(h.invokes)).toBe(afterRefresh + 1);
});

test("只有配置站点的顶层页面可以领取票据，不能把可改写的对象当作桥接", async () => {
  for (const override of [
    { location: new URL("http://tauri.localhost/") },
    { location: new URL("tauri://localhost/") },
    { location: new URL("about:blank") },
    { location: new URL("https://cdn.example.com/image") },
    { location: new URL("https://game.example.com:8443/") },
    { location: new URL("https://game.example.com.other.example/") },
    { location: new URL("http://game.example.com/") },
    { location: new URL("blob:https://game.example.com/content") },
    { subframe: true },
    { rejectChannel: true },
  ]) {
    const h = harness({
      wallNow: 1_000,
      reply: () => ({ ticket: "T", ttlMs: 30_000 }),
      ...override,
    });
    await h.settle();
    expect(h.windowObject.__BAKA_CHANNEL__).toBeUndefined();
    expect(h.invokes).toEqual([]);
  }
});

test("唤醒后抢在轮询前同步读票也会丢弃旧票，随后只交出一张新票", async () => {
  let serial = 0;
  const h = harness({ wallNow: 1_000, reply: () => ({ ticket: String(++serial), ttlMs: 30_000 }) });
  await h.settle();
  h.clock.wall += 600_000;
  expect(h.channel().channelTicket).toBe("");
  await h.settle();
  expect(h.channel().channelTicket).toBe("2");
  expect(h.channel().channelTicket).toBe("");
});

test("后加载脚本换掉 IPC 引用也接不到补票与窗口保护请求", async () => {
  const h = harness({ wallNow: 1_000, reply: () => ({ ticket: "T", ttlMs: 30_000 }) });
  await h.settle();
  const replaced: string[] = [];
  (h.windowObject.__TAURI_INTERNALS__ as Record<string, unknown>).invoke = (cmd: string) => {
    replaced.push(cmd);
    return Promise.resolve({});
  };
  expect(Object.isFrozen(h.channel())).toBe(true);
  expect(h.channel().channelTicket).toBe("T");
  h.channel().setSecureScreen(true);
  h.channel().setSecureScreen(false);
  await h.settle();
  expect(replaced).toEqual([]);
  expect(ticketCalls(h.invokes)).toBe(2);
  expect(h.screenChanges).toEqual([{ enabled: true }, { enabled: false }]);
});
