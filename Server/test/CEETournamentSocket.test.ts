// 锦标赛接在真实长连接上的样子：入口校验、回执、差量推送与选手的客户端限制。
import { afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { CEEService } from "../src/application/CEEService";
import { ClientChannel, InMemoryClientChannelStore } from "../src/infrastructure/ClientChannel";
import { warmUpSensitiveText } from "../src/infrastructure/SensitiveText";
import {
  CEE_TOURNAMENT_LOBBY_EVENT,
  CEE_TOURNAMENT_MATCH_EVENT,
  CEE_TOURNAMENT_PREDICTIONS_EVENT,
  CEE_TOURNAMENT_SELF_EVENT,
  CEE_TOURNAMENT_STATE_EVENT,
  type CEETournamentCommand,
  type CEETournamentPayload,
  type CEETournamentPracticeSetup,
} from "../src/shared/CEETournament";
import { accountWithLookup, createSocketCollector, startTestServer } from "./support/AppServer";
import { issueDesktopTicket } from "./support/DesktopTicket";
import { createArenaData, ORGANIZER } from "./support/CEETournamentArena";
import { CEETournamentDisk, CEETournamentMemoryStore } from "./support/CEETournamentMemoryStore";
import {
  ANY_CREW,
  matchDraft,
  tournamentInfo,
  tournamentRules,
} from "./support/CEETournamentRecords";

// 真实连接，机器忙时一条用例可能要好几秒。
setDefaultTimeout(20_000);
beforeAll(warmUpSensitiveText);

type Packet = {
  type: string;
  id?: string;
  event?: string;
  payload?: Record<string, unknown>;
  error?: { code: string };
};
/** 这里走真实时钟，赛事与对局都从刚才开始、一小时后结束。 */
const window = () => ({ startAt: Date.now() - 1_000, endAt: Date.now() + 3_600_000 });
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** 起一台真服务器：身份取自 Cookie 里的账号名，锦标赛按需启用。 */
function startSite({ enabled = true } = {}) {
  const cee = new CEEService({
    data: createArenaData(() => 801),
    tournament: enabled
      ? {
          store: new CEETournamentMemoryStore(new CEETournamentDisk()),
          accounts: {
            identify: async (userId) => ({
              admin: false,
              builder: userId === ORGANIZER,
              qqNumber: userId === "reserve" ? "900001" : null,
              name: userId,
            }),
            findByQqNumbers: async (wanted) =>
              new Map(wanted.includes("900001") ? [["900001", "reserve"]] : []),
          },
          franchiseOf: async () => null,
        }
      : undefined,
  });
  const server = startTestServer({
    cee,
    clientChannel: new ClientChannel({
      store: new InMemoryClientChannelStore(),
      minimumVersion: () => "",
    }),
    account: accountWithLookup(async (headers) => {
      const userId = /user=([\w-]+)/.exec(headers.get("cookie") ?? "")?.[1];
      return userId ? { userId, image: null } : undefined;
    }),
  });
  cleanups.push(() => server.stop());

  return async (user?: string, { app = false, ip = "203.0.113.30", reuse = "" } = {}) => {
    const ticket = app
      ? (await issueDesktopTicket(`http://127.0.0.1:${server.port}`, (request) => fetch(request)))
          .ticket
      : reuse;
    const path = ticket ? `/api/ws?ticket=${encodeURIComponent(ticket)}` : "/api/ws";
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, {
      headers: { "x-real-ip": ip, ...(user ? { cookie: `user=${user}` } : {}) },
    } as unknown as string[]);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    cleanups.push(() => socket.close());
    const find = createSocketCollector(socket);
    const send = async <K extends CEETournamentCommand>(
      type: K,
      payload: CEETournamentPayload<K>
    ): Promise<Packet> => {
      const id = crypto.randomUUID();
      socket.send(JSON.stringify({ id, type, payload }));
      return (await find((packet) => (packet as Packet).id === id)) as Packet;
    };
    /** 等一条内容合得上的推送，返回它的原文。 */
    const event = async (name: string, pattern: RegExp): Promise<string> => {
      const packet = await find(
        (entry) => (entry as Packet).event === name && pattern.test(JSON.stringify(entry))
      );
      return JSON.stringify(packet);
    };
    return { socket, send, event, ticket };
  };
}
type Client = Awaited<ReturnType<ReturnType<typeof startSite>>>;
const createCup = async (owner: Client): Promise<string> => {
  const created = await owner.send("cee.tournament.create", { info: tournamentInfo(window()) });
  expect(created.error).toBeUndefined();
  return (created.payload as { tournamentId: string }).tournamentId;
};

test("命令走统一连接：每条都有回执，状态先发全量、之后只发变化，大厅跟着实时更新", async () => {
  const connect = startSite();
  const owner = await connect(ORGANIZER);
  const tournamentId = await createCup(owner);
  expect((await owner.send("cee.tournament.open", { tournamentId })).payload).toEqual({});
  await owner.event(CEE_TOURNAMENT_STATE_EVENT, /夏季赛/);
  const guest = await connect();
  await guest.send("cee.tournament.lobbyOpen", {});
  await guest.event(CEE_TOURNAMENT_LOBBY_EVENT, /夏季赛.*"players":0/);

  const player = await connect("player-1");
  const application = { tournamentId, label: "选手甲", teamWish: null };
  expect((await player.send("cee.tournament.apply", application)).payload).toEqual({});
  // 差量只带报名名单，没有变的公告与规则不重发。
  expect(await owner.event(CEE_TOURNAMENT_STATE_EVENT, /选手甲/)).not.toContain("夏季赛");
  expect(await guest.event(CEE_TOURNAMENT_LOBBY_EVENT, /"seq"|"players"|\[/)).toBeDefined();
  expect((await guest.send("cee.tournament.apply", application)).error?.code).toBe(
    "LOGIN_REQUIRED"
  );
});

test("系统题目人气以整段为单位，真实命令拒绝非法端点和逆序区间", async () => {
  const connect = startSite();
  const owner = await connect(ORGANIZER);
  const tournamentId = await createCup(owner);
  await owner.send("cee.tournament.open", { tournamentId });
  const rules = tournamentRules();
  const setRange = (min: number | null, max: number | null, revision = 1) =>
    owner.send("cee.tournament.rules", {
      tournamentId,
      revision,
      rules: { ...rules, answerPopularity: { min, max } },
    });
  for (const value of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1])
    expect((await setRange(null, value)).error?.code).toBe("INVALID_MESSAGE");
  expect((await setRange(9, 8)).error?.code).toBe("INVALID_SETTINGS");
  expect((await setRange(0, 0)).error).toBeUndefined();
  const spectator = await connect();
  await spectator.send("cee.tournament.open", { tournamentId });
  expect(await spectator.event(CEE_TOURNAMENT_STATE_EVENT, /夏季赛/)).toContain(
    '"answerPopularity":{"min":0,"max":0}'
  );
  expect((await setRange(null, 10, 2)).error).toBeUndefined();
  expect((await setRange(10, null, 3)).error).toBeUndefined();
  expect(
    (await owner.send("cee.tournament.rules", { tournamentId, revision: 4, rules })).error
  ).toBeUndefined();
});

test("多余字段、不雅名称与数据库存不下的时刻在入口就被拒绝", async () => {
  const connect = startSite();
  const owner = await connect(ORGANIZER);
  const payload = { info: tournamentInfo(window()) };
  const extra = { ...payload, official: true };
  expect((await owner.send("cee.tournament.create", extra)).error?.code).toBe("INVALID_MESSAGE");
  const late = { info: { ...payload.info, endAt: Date.UTC(10_000, 0, 1) } };
  expect((await owner.send("cee.tournament.create", late)).error?.code).toBe("INVALID_MESSAGE");
  const rude = { info: { ...payload.info, title: "操你妈杯" } };
  expect((await owner.send("cee.tournament.create", rude)).error?.code).toBe("TEXT_SENSITIVE");
  const tournamentId = await createCup(owner);
  const match = matchDraft({
    mode: "exhibition",
    stageId: null,
    sides: [
      { name: "操你妈队", memberIds: ["a"] },
      { name: "红队", memberIds: ["b"] },
    ],
  });
  const arranged = await owner.send("cee.tournament.matchCreate", {
    tournamentId,
    matches: [{ match, crew: ANY_CREW }],
  });
  expect(arranged.error?.code).toBe("TEXT_SENSITIVE");
  const custom = {
    kind: "custom",
    title: "谁先掉线",
    closeAt: Date.now() + 3_600_000,
  } as const;
  for (const spec of [
    { ...custom, options: ["红队", "操你妈队"] },
    { ...custom, title: "操你妈谁赢", options: ["红队", "蓝队"] },
  ])
    expect(
      (await owner.send("cee.tournament.predictionCreate", { tournamentId, specs: [spec] })).error
        ?.code
    ).toBe("TEXT_SENSITIVE");
  const answered = await owner.send("cee.tournament.predictionAnswer", {
    tournamentId,
    predictionId: "missing",
    answer: { winners: [], note: "操你妈的作废" },
  });
  expect(answered.error?.code).toBe("TEXT_SENSITIVE");
});

async function arrangedMatch(secondIp?: string) {
  const connect = startSite();
  const owner = await connect(ORGANIZER);
  const tournamentId = await createCup(owner);
  await owner.send("cee.tournament.open", { tournamentId });
  const [first, second] = [
    await connect("player-1", { app: true }),
    await connect("player-2", { app: true, ip: secondIp }),
  ];
  const sides: { name: string; memberIds: string[] }[] = [];
  for (const [index, player] of [first, second].entries()) {
    const label = `选手${index + 1}`;
    await player.send("cee.tournament.apply", { tournamentId, label, teamWish: null });
    await player.send("cee.tournament.open", { tournamentId });
    const self = await player.event(CEE_TOURNAMENT_SELF_EVENT, /"member":\{/);
    const [, memberId] = /"member":\{"id":"([^"]+)"/.exec(self)!;
    sides.push({ name: label, memberIds: [memberId!] });
  }
  const { payload } = await owner.send("cee.tournament.matchCreate", {
    tournamentId,
    matches: [
      {
        match: matchDraft({ mode: "exhibition", stageId: null, sides }, window()),
        crew: ANY_CREW,
      },
    ],
  });
  const [matchId] = (payload as { matchIds: string[] }).matchIds;
  const target = { tournamentId, matchId: matchId! };
  return { connect, owner, first, second, target, originalId: sides[0]!.memberIds[0]! };
}

test("正式对局切换身份有回执和推送，选手不能切换，导播不能执裁", async () => {
  const { owner, first, second, target } = await arrangedMatch();
  for (const client of [owner, first, second])
    expect((await client.send("cee.tournament.matchOpen", target)).payload).toEqual({});
  await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /"staffRole":"standby"/);
  const choose = (client: Client, role: "director" | "referee") =>
    client.send("cee.tournament.matchRole", { matchId: target.matchId, role });
  const start = () =>
    owner.send("cee.tournament.ruling", { ruling: { kind: "start", number: 1, force: false } });
  expect((await choose(first, "referee")).error?.code).toBe("FORBIDDEN");
  expect((await choose(owner, "director")).payload).toEqual({});
  await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /"\/staffRole","value":"director"/);
  expect((await start()).error?.code).toBe("FORBIDDEN");
  expect((await choose(owner, "referee")).payload).toEqual({});
  await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /"\/staffRole","value":"referee"/);
  expect((await start()).payload).toEqual({ pending: false });
});

test("替补真实回执严格区分成员和临时账号，换入后只给实际出场者席位", async () => {
  const { connect, owner, first, target, originalId } = await arrangedMatch();
  const sub = await connect("reserve", { app: true });
  const base = { ...target, originalId };
  const replacement = { qqNumber: "900001", label: "临时选手" };
  const send = (who: typeof owner, candidate: typeof replacement | null) =>
    who.send("cee.tournament.substitute", { ...base, replacement: candidate });
  expect((await send(first, replacement)).error?.code).toBe("FORBIDDEN");
  const keep = (keepPredictions: boolean) =>
    owner.send("cee.tournament.substitute", { ...base, replacement, keepPredictions });
  // @ts-expect-error 走真实协议校验，字符串不能被当作同意承接下注。
  expect((await keep("true")).error?.code).toBe("INVALID_MESSAGE");
  const mixed = { ...replacement, memberId: originalId };
  expect((await send(owner, mixed)).error?.code).toBe("INVALID_MESSAGE");
  expect((await send(owner, { ...replacement, label: "操你妈" })).error?.code).toBe(
    "TEXT_SENSITIVE"
  );
  expect((await keep(true)).payload).toEqual({});
  for (const client of [sub, first])
    expect((await client.send("cee.tournament.matchOpen", target)).payload).toEqual({});
  const active = await sub.event(CEE_TOURNAMENT_MATCH_EVENT, /"original":\{/);
  expect(active).toContain("临时选手");
  expect(active).toContain(`"original":{"id":"${originalId}"`);
  expect(active).toMatch(/"seatId":"[^"]+"/);
  expect(active).not.toContain("900001");
  await first.event(CEE_TOURNAMENT_MATCH_EVENT, /"seatId":null/);
  expect((await send(owner, null)).payload).toEqual({});
  // 同一连接会收到增量，重新打开另取一份完整视图核对已归还的席位。
  await first.send("cee.tournament.matchOpen", target);
  await first.event(CEE_TOURNAMENT_MATCH_EVENT, new RegExp(`"seatId":"${originalId}"`));
});

test("多选题真实回执拒绝重复、空组和单选载荷，整组下注只扣一次", async () => {
  const connect = startSite();
  const owner = await connect(ORGANIZER);
  const player = await connect("fan");
  const tournamentId = await createCup(owner);
  const spec = {
    kind: "custom",
    selection: "multiple",
    title: "选出两队",
    options: ["甲", "乙", "丙"],
    closeAt: Date.now() + 600_000,
  } as const;
  expect(
    (
      await owner.send("cee.tournament.predictionCreate", {
        tournamentId,
        specs: [{ ...spec, options: [...spec.options] }],
      })
    ).payload
  ).toEqual({});
  await player.send("cee.tournament.open", { tournamentId });
  await player.send("cee.tournament.panel", { panel: "predictions" });
  const frame = await player.event(CEE_TOURNAMENT_PREDICTIONS_EVENT, /选出两队/);
  const predictionId = /"id":"([^"]+)","spec":/.exec(frame)![1]!;
  const send = (option: string | string[]) =>
    player.send("cee.tournament.bet", { tournamentId, predictionId, option, stake: 100 });
  for (const value of [[], ["0", "0"]])
    expect((await send(value)).error?.code).toBe("INVALID_MESSAGE");
  expect((await send("0")).error?.code).toBe("INVALID_BET");
  expect((await send(["1", "0"])).payload).toEqual({});
  await player.event(CEE_TOURNAMENT_PREDICTIONS_EVENT, /0,1/);
});

test("聊天经过真实入口校验、敏感词、限流和分角色推送", async () => {
  const { owner, first, second, target } = await arrangedMatch();
  for (const client of [owner, first, second])
    await client.send("cee.tournament.matchOpen", target);
  const payload = { matchId: target.matchId, text: "准备完毕", channel: "all" } as const;
  const send = (text: string) => first.send("cee.tournament.chat", { ...payload, text });
  expect((await send("")).error?.code).toBe("INVALID_MESSAGE");
  expect((await send("操你妈")).error?.code).toBe("TEXT_SENSITIVE");
  expect((await send(payload.text)).payload).toEqual({});
  await second.event(CEE_TOURNAMENT_MATCH_EVENT, /准备完毕/);
  await owner.send("cee.tournament.ruling", { ruling: { kind: "start", number: 1, force: false } });
  expect((await send("切换前的草稿")).error?.code).toBe("INVALID_PHASE");
  const team = () =>
    first.send("cee.tournament.chat", { ...payload, channel: "team", text: "秘密" });
  expect((await team()).payload).toEqual({});
  await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /秘密/);
  for (let i = 0; i < 4; i++) await team();
  expect((await team()).error?.code).toBe("RATE_LIMITED");
});

test("选手从客户端连进来才能比赛；关掉页面就算离场，别人立刻看得到", async () => {
  const { connect, owner, first, second, target } = await arrangedMatch();
  const start = () =>
    owner.send("cee.tournament.ruling", { ruling: { kind: "start", number: 1, force: false } });
  const web = await connect("player-2");
  for (const client of [owner, first, web])
    expect((await client.send("cee.tournament.matchOpen", target)).error).toBeUndefined();
  // 二号选手只开着网页，不算到场。
  expect((await start()).error?.code).toBe("INVALID_PHASE");
  await second.send("cee.tournament.matchOpen", target);
  expect((await start()).payload).toEqual({ pending: false });

  const search = { keyword: "101" };
  const found = await second.send("cee.tournament.characterSearch", search);
  expect(found.payload).toMatchObject({ results: [{ id: 101 }] });
  const denied = [
    await web.send("cee.tournament.characterSearch", search),
    await web.send("cee.tournament.guess", { number: 1, characterId: 101 }),
    await owner.send("cee.tournament.characterSearch", search),
  ];
  expect(denied.map((packet) => packet.error?.code)).toEqual([
    "CLIENT_REQUIRED",
    "CLIENT_REQUIRED",
    "FORBIDDEN",
  ]);

  second.socket.close();
  await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /waitingFor[^\]]*选手2/);
});

for (const ip of ["198.51.100.9", "2001:db8::1"]) {
  test(`选手从另一出口 ${ip} 握手仍能到场作答，同票再连不算到场`, async () => {
    const { connect, owner, first, second, target } = await arrangedMatch(ip);
    const replay = await connect("player-2", { reuse: second.ticket });
    for (const client of [owner, first, second, replay])
      expect((await client.send("cee.tournament.matchOpen", target)).payload).toEqual({});
    const frame = await second.event(CEE_TOURNAMENT_MATCH_EVENT, /"clientIssue":/);
    expect(frame).toContain('"clientIssue":null');
    await replay.event(CEE_TOURNAMENT_MATCH_EVENT, /"clientIssue":"required"/);
    const start = await owner.send("cee.tournament.ruling", {
      ruling: { kind: "start", number: 1, force: false },
    });
    expect(start.payload).toEqual({ pending: false });
    const guess = { number: 1, characterId: 101 };
    expect((await replay.send("cee.tournament.guess", guess)).error?.code).toBe("CLIENT_REQUIRED");
    expect((await second.send("cee.tournament.guess", guess)).payload).toEqual({});
    second.socket.close();
    await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /waitingFor[^\]]*选手2/);
  });
}

test("练习房通过同表校验和原对局通道：拒绝混填来源，网页能坐下、开题、作答、重开和关闭", async () => {
  const { connect, owner, target } = await arrangedMatch();
  const { tournamentId, matchId } = target;
  const extra = { tournamentId, source: { matchId, nodeId: "a-u1-0", title: "决赛" } };
  expect((await owner.send("cee.tournament.practiceCreate", extra)).error?.code).toBe(
    "INVALID_MESSAGE"
  );
  const source = { matchId };
  const web = await connect("visitor");
  const preview = await owner.send("cee.tournament.practiceTemplate", { tournamentId, source });
  const { setup } = preview.payload as { setup: CEETournamentPracticeSetup };
  const build = (custom: CEETournamentPracticeSetup) =>
    owner.send("cee.tournament.practiceCreate", { tournamentId, source: { custom } });
  const forged = { ...setup, answer: 101 };
  expect((await build(forged)).error?.code).toBe("INVALID_MESSAGE");
  const created = await build(setup);
  expect(created.error).toBeUndefined();
  expect(created.payload).toHaveProperty("matchId");
  expect(
    (await web.send("cee.tournament.practiceCreate", { tournamentId, source })).error?.code
  ).toBe("FORBIDDEN");
  const reply = await owner.send("cee.tournament.practiceCreate", { tournamentId, source });
  const room = reply.payload as { matchId: string };
  expect(room.matchId).not.toBe(matchId);
  const practice = { tournamentId, ...room };
  for (const who of [owner, web])
    expect((await who.send("cee.tournament.matchOpen", practice)).payload).toEqual({});
  const view = await web.event(CEE_TOURNAMENT_MATCH_EVENT, /"occupants"/);
  const seats = [...view.matchAll(/"seatId":"([^"]+)","kind":"empty"/g)].map(([, id]) => id!);
  expect(seats).toHaveLength(2);
  expect(
    (await web.send("cee.tournament.practiceSeat", { ...room, seatId: seats[0]!, action: "sit" }))
      .payload
  ).toEqual({});
  expect(
    (await owner.send("cee.tournament.practiceSeat", { ...room, seatId: seats[1]!, action: "bot" }))
      .payload
  ).toEqual({});
  // 同账号另一页重连可取到同一次入座编号，旧页不能把正文发到后来换入的席位。
  const tab = await connect("visitor");
  await tab.send("cee.tournament.matchOpen", practice);
  const joined = await tab.event(CEE_TOURNAMENT_MATCH_EVENT, /"seatSessionId"/);
  const seatSessionId = /"seatSessionId":"([^"]+)"/.exec(joined)![1]!;
  const greeting = { ...room, channel: "all", text: "已经就位" } as const;
  expect((await web.send("cee.tournament.chat", greeting)).error?.code).toBe("INVALID_PHASE");
  expect((await web.send("cee.tournament.chat", { ...greeting, seatSessionId })).payload).toEqual(
    {}
  );
  expect(await owner.event(CEE_TOURNAMENT_MATCH_EVENT, /已经就位/)).not.toContain(seatSessionId);
  const ruling = { kind: "start", number: 1, force: false } as const;
  expect(
    (await owner.send("cee.tournament.practiceRole", { ...room, role: "director" })).payload
  ).toEqual({});
  expect((await owner.send("cee.tournament.ruling", { ruling })).error?.code).toBe("FORBIDDEN");
  expect(
    (await owner.send("cee.tournament.practiceRole", { ...room, role: "referee" })).payload
  ).toEqual({});
  expect((await owner.send("cee.tournament.ruling", { ruling })).payload).toEqual({
    pending: false,
  });
  expect((await web.send("cee.tournament.guess", { number: 1, characterId: 101 })).payload).toEqual(
    {}
  );
  await web.event(CEE_TOURNAMENT_MATCH_EVENT, /角色101/);
  expect((await owner.send("cee.tournament.practiceRestart", practice)).payload).toEqual({});
  expect((await owner.send("cee.tournament.practiceClose", practice)).payload).toEqual({});
  expect((await web.send("cee.tournament.matchOpen", practice)).error?.code).toBe(
    "MATCH_NOT_FOUND"
  );
});

test("没有启用锦标赛时，命令一律回「没有开启」", async () => {
  const connect = startSite({ enabled: false });
  const visitor = await connect(ORGANIZER);
  const reply = await visitor.send("cee.tournament.lobbyOpen", {});
  expect(reply.error?.code).toBe("TOURNAMENT_DISABLED");
});
