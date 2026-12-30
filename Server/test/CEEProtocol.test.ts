import { describe, expect, test } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import { parseCEEMessage } from "../src/transport/CEEProtocol";
import { CEEMessageSchemas, createDefaultCEESettings, parseCEESettings } from "../src/shared/CEE";
import { CEE_TOURNAMENT_LIMITS } from "../src/shared/CEETournament";

describe("CEE 协议边界", () => {
  test("批量名单校验沿用首条错误，遇错后不再遍历剩余条目", () => {
    const type = "cee.tournament.rosterAdd";
    const message = (entries: unknown[]) => ({
      id: "roster",
      type,
      payload: { tournamentId: "cup", entries },
    });
    const valid = {
      qqNumber: "10001",
      label: "甲",
      grant: { player: true, teamId: null, staff: [] },
    };
    const incomplete = { label: "缺资料" };
    const batch = message([incomplete, incomplete]);
    const errors = [...Value.Errors(CEEMessageSchemas[type], batch)];
    expect(errors.length).toBeGreaterThan(1);
    const first = errors[0];
    const expected = expect.objectContaining({
      code: "INVALID_MESSAGE",
      message: `消息校验失败 (${first.path}): ${first.message}`,
    });
    expect(() => parseCEEMessage(JSON.stringify(batch))).toThrow(expected);

    let reads = 0;
    Object.defineProperty(batch.payload.entries, 1, {
      get() {
        reads += 1;
        return incomplete;
      },
    });
    expect(() => parseCEEMessage(batch)).toThrow(expected);
    expect(reads).toBe(0);
    expect(parseCEEMessage(message([valid])).type).toBe(type);
    expect(() => parseCEEMessage(message([valid, incomplete]))).toThrow(
      "/payload/entries/1/qqNumber"
    );
  });

  test("练习房只接受一种来源，席位命令不能代传账号、身份或答案", () => {
    const parse = (command: string, payload: unknown) =>
      parseCEEMessage({ id: "practice", type: `cee.tournament.${command}`, payload }).payload;
    const target = { tournamentId: "cup", matchId: "practice" };
    const node = { nodeId: "a-u1-0", title: "胜者组第 1 轮第 1 场" };
    const longest = "场".repeat(CEE_TOURNAMENT_LIMITS.titleLength);
    for (const source of [node, { ...node, title: longest }, { matchId: "official" }]) {
      const payload = { tournamentId: "cup", source };
      expect(parse("practiceCreate", payload)).toEqual(payload);
    }
    for (const source of [
      {},
      { nodeId: "node" },
      { ...node, title: "" },
      { ...node, title: longest + "场" },
      { ...node, matchId: "match" },
      { ...node, rules: {} },
      { matchId: "official", title: "改名" },
    ])
      expect(() => parse("practiceCreate", { tournamentId: "cup", source })).toThrow(
        "消息校验失败"
      );
    for (const action of ["sit", "leave", "bot", "clear"]) {
      const seat = { matchId: "practice", seatId: "seat-1", action };
      expect(parse("practiceSeat", seat)).toEqual(seat);
      for (const extra of [
        { accountId: "guest" },
        { admin: true },
        { characterId: 1 },
        { action: "add" },
      ])
        expect(() => parse("practiceSeat", { ...seat, ...extra })).toThrow("消息校验失败");
    }
    for (const command of ["practiceRestart", "practiceClose"]) {
      expect(parse(command, target)).toEqual(target);
      expect(() => parse(command, { matchId: "practice" })).toThrow("消息校验失败");
    }
  });

  test("设置文件与网络消息共用严格契约，原始字符串解析不接受损坏数据", () => {
    const settings = createDefaultCEESettings(2026);
    expect(parseCEESettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
    expect(() => parseCEESettings({ ...settings, timeLimit: "60" })).toThrow("设置文件格式不正确");
    expect(() => parseCEESettings({ ...settings, avatar: 1 })).toThrow("设置文件格式不正确");
    const message = {
      id: "read-1",
      type: "cee.character.search" as const,
      payload: { keyword: "助手" },
    };
    expect(parseCEEMessage(JSON.stringify(message))).toEqual(message);
    expect(() => parseCEEMessage("{")).toThrow("消息必须为合法 JSON 字符串");
  });
  test("猜测仅接受角色标识，拒绝客户端判中与旧留言", () => {
    const message = {
      id: "guess-1",
      type: "cee.game.guess" as const,
      payload: { characterId: 42 },
    };
    expect(parseCEEMessage(message)).toEqual(message);
    expect(() =>
      parseCEEMessage({ ...message, payload: { ...message.payload, isCorrect: true } })
    ).toThrow("消息校验失败");
    expect(() => parseCEEMessage({ ...message, type: "cee.player.setMessage" })).toThrow(
      "未知消息类型"
    );
  });
  test("完整设置保留所有组合且拒绝非法队伍和数值", () => {
    expect(
      parseCEEMessage({
        id: "settings-1",
        type: "cee.room.settings",
        payload: {
          settings: {
            ...createDefaultCEESettings(2026),
            globalPick: true,
            tagBan: true,
            syncMode: true,
            nonstopMode: true,
          },
        },
      }).type
    ).toBe("cee.room.settings");
    expect(() =>
      parseCEEMessage({ id: "team-1", type: "cee.player.team", payload: { team: 0 } })
    ).toThrow("消息校验失败");
    expect(() =>
      parseCEEMessage({ id: "guess-2", type: "cee.game.guess", payload: { characterId: -1 } })
    ).toThrow("消息校验失败");
  });
  /**
   * 前端 zustand store 用 `null` 表示「尚未加入房间」，`JSON.stringify` 会原样保留 null，
   * 而 `t.Optional()` 只接受字段缺席。这里必须锁死「显式 null」与「字段省略」等价，
   * 否则加入原版房间会在解析阶段就 400（微秒级返回，页面只显示通用失败）。
   */
  test("信封与载荷的可选字段同时接受缺席与显式 null", () => {
    const join = {
      id: "join-1",
      type: "cee.room.join" as const,
      roomId: "1234",
      payload: { userName: "甲" },
    };
    expect(parseCEEMessage(join).type).toBe("cee.room.join");
    expect(parseCEEMessage({ ...join, sessionToken: null }).type).toBe("cee.room.join");
    expect(parseCEEMessage({ ...join, traceId: null, roomId: null }).type).toBe("cee.room.join");
    expect(parseCEEMessage({ ...join, payload: { ...join.payload, password: null } }).type).toBe(
      "cee.room.join"
    );
    expect(
      parseCEEMessage({
        id: "create-1",
        type: "cee.room.create",
        payload: {
          source: "original",
          roomId: "1234",
          name: "房",
          userName: "甲",
          visibility: "public",
          allowSpectators: true,
          password: null,
        },
      }).type
    ).toBe("cee.room.create");
  });
  test("可选字段放开 null 但不放松取值约束", () => {
    const join = {
      id: "join-2",
      type: "cee.room.join" as const,
      roomId: "1234",
      payload: { userName: "甲" },
    };
    // 与另两个玩法同一口径：错误带出第一处不合法字段的路径，排障不必再猜是哪一项。
    expect(() => parseCEEMessage({ ...join, sessionToken: 42 })).toThrow(
      "消息校验失败 (/sessionToken)"
    );
    expect(() => parseCEEMessage({ ...join, roomId: 1234 })).toThrow("消息校验失败");
    expect(() => parseCEEMessage({ ...join, payload: { ...join.payload, userName: 12 } })).toThrow(
      "消息校验失败"
    );
    expect(() =>
      parseCEEMessage({ ...join, payload: { ...join.payload, roomId: "1234" } })
    ).toThrow("消息校验失败");
    // 入房来源由统一房号目录解析，客户端不再声明。
    expect(() =>
      parseCEEMessage({ ...join, payload: { ...join.payload, source: "original" } })
    ).toThrow("消息校验失败");
  });
  /**
   * 恢复会话的凭据为空/缺席属于**可恢复状态**，解析层必须放行、由业务层回明确的失效语义。
   *
   * 若这里按 `minLength: 1` 拦下，请求会在解析阶段就 400：日志只剩 `WS raw`
   * （`parsedType` 未被赋值），错误包 id 退化成占位值，客户端匹配不到就静默丢弃，
   * 而进入房间用 `timeout: 0` 永不超时——页面永远卡在「正在连接房间…」且毫无提示。
   */
  test("恢复会话的凭据允许为空或缺席，交由业务层判定失效", () => {
    const reconnect = (sessionToken?: unknown) => ({
      id: "re-1",
      type: "cee.room.reconnect" as const,
      payload: { roomId: "1234", ...(sessionToken === undefined ? {} : { sessionToken }) },
    });
    expect(parseCEEMessage(reconnect("cee_original_abc_def")).type).toBe("cee.room.reconnect");
    expect(parseCEEMessage(reconnect("")).type).toBe("cee.room.reconnect");
    expect(parseCEEMessage(reconnect(null)).type).toBe("cee.room.reconnect");
    expect(parseCEEMessage(reconnect()).type).toBe("cee.room.reconnect");
    expect(() => parseCEEMessage(reconnect(123))).toThrow("消息校验失败");
    expect(() => parseCEEMessage(reconnect("x".repeat(129)))).toThrow("消息校验失败");
  });
  /**
   * 客户端只见到统一房号目录的 4 位号，服务端内部的 `original:` 连接标记从不下发，
   * 信封房号与其它游戏同为 32 字符上限。
   */
  test("信封房间号与其它游戏同为 32 字符上限", () => {
    expect(
      parseCEEMessage({
        id: "sync-1",
        type: "cee.room.requestSync",
        roomId: "1".repeat(32),
        payload: {},
      }).type
    ).toBe("cee.room.requestSync");
    expect(() =>
      parseCEEMessage({
        id: "sync-2",
        type: "cee.room.requestSync",
        roomId: `original:${"1".repeat(32)}`,
        payload: {},
      })
    ).toThrow("消息校验失败");
  });
});

test("可空线路信封在入站边界归一为字段缺席", () => {
  const message = parseCEEMessage({
    id: "wire-null",
    type: "cee.game.start",
    traceId: null,
    roomId: null,
    sessionToken: null,
    payload: {},
  });
  expect(message).toEqual({ id: "wire-null", type: "cee.game.start", payload: {} });
  expect(message.traceId).toBeUndefined();
  expect(message.roomId).toBeUndefined();
  expect(message.sessionToken).toBeUndefined();
});
