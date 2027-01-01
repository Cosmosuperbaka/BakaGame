import { afterEach, expect, test } from "bun:test";
import { CEE_TOURNAMENT_GRACE_MS as GRACE } from "../src/application/tournament/CEETournamentRuntime";
import {
  CEE_TOURNAMENT_AUTO_MS as AUTO,
  CEE_TOURNAMENT_RESUME_MS as RESUME,
} from "../src/application/tournament/CEETournamentMatches";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentPayload,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  ORGANIZER,
  SITE_ADMIN,
  openCup,
  openMatch,
  settle,
  withScoring,
  type ArenaClient,
  type ArenaCup,
} from "./support/CEETournamentArena";
import {
  HOUR,
  nodeContest,
  tournamentCharacter,
  tournamentRules,
} from "./support/CEETournamentRecords";
import { seedsOf, stageOf } from "./support/CEETournamentSimulator";
import { deferred } from "./support/Deferred";

let arena: CEETournamentArena;
const setup = (random = () => 0.8) => (arena = new CEETournamentArena({ random }));
afterEach(() => {
  arena.finish();
});

type Source = CEETournamentPayload<"cee.tournament.practiceCreate">["source"];
type Action = CEETournamentPayload<"cee.tournament.practiceSeat">["action"];
const cupTarget = (cup: ArenaCup) => ({ tournamentId: cup.id });
const node = (cup: ArenaCup) => ({ nodeId: cup.nodes()[0]!.id, title: "第 1 轮第 1 场" });
const create = (cup: ArenaCup, source: Source = node(cup), who = cup.owner) =>
  who.send("cee.tournament.practiceCreate", { ...cupTarget(cup), source });
async function enter(cup: ArenaCup, source: Source = node(cup), who = cup.owner) {
  const { matchId } = await create(cup, source, who);
  await who.enter(cup, matchId);
  return { ...cupTarget(cup), matchId };
}
const move = (client: ArenaClient, index: number, action: Action) => ({
  matchId: client.match!.id,
  seatId: client.match!.seats[index]!.id,
  action,
});
const seat = (client: ArenaClient, index: number, action: Action) =>
  client.send("cee.tournament.practiceSeat", move(client, index, action));
const fill = async (client: ArenaClient) => {
  for (const [index] of client.match!.seats.entries()) await seat(client, index, "bot");
};
const single = withScoring({ win: { mode: "questions", count: 1 } });

test("练习房队聊只给发送时在座的队友，换座不会继承历史，重开清空聊天", async () => {
  const cup = await openCup(setup(), { players: 2 });
  const { owner } = cup;
  const target = await enter(cup);
  const a = arena.web("甲"),
    b = arena.web("乙"),
    next = arena.web("丙");
  for (const who of [a, b, next]) await who.enter(cup, target.matchId);
  await seat(a, 0, "sit");
  await seat(b, 1, "sit");
  await seat(owner, 2, "bot");
  await seat(owner, 3, "bot");
  await owner.start();
  const message = {
    matchId: target.matchId,
    channel: "team",
    seatSessionId: a.match!.chat.seatSessionId!,
    text: "只说给队友",
  } as const;
  await a.send("cee.tournament.chat", message);
  expect(b.match!.chat.messages).toMatchObject([{ text: message.text, label: "昵称-甲" }]);
  expect(owner.match!.chat.messages).toHaveLength(1);
  await seat(b, 1, "leave");
  await seat(next, 1, "sit");
  expect(next.frames.join("")).not.toContain(message.text);
  expect(b.match!.chat.messages).toEqual([]);
  await a.send("cee.tournament.chat", { ...message, text: "欢迎新队友" });
  expect(next.match!.chat.messages.map((m) => m.text)).toEqual(["欢迎新队友"]);
  await owner.send("cee.tournament.practiceRestart", target);
  expect(owner.match!.chat.messages).toEqual([]);
});

test("换队后不能把上一席位的发言发给新队友，重开也不接续旧稿", async () => {
  const cup = await openCup(setup(), { players: 2 });
  const { owner } = cup;
  const target = await enter(cup);
  const player = arena.web("甲");
  const rival = arena.web("乙");
  for (const who of [player, rival]) await who.enter(cup, target.matchId);
  await seat(player, 0, "sit");
  await seat(owner, 1, "bot");
  await seat(owner, 2, "bot");
  await seat(rival, 3, "sit");
  await owner.start();
  const draft = () => ({
    matchId: target.matchId,
    channel: "team" as const,
    seatSessionId: player.match!.chat.seatSessionId!,
    text: "原队的战术",
  });
  const previous = draft();
  expect(previous.seatSessionId).toBeTruthy();
  expect(owner.match!.chat).not.toHaveProperty("seatSessionId");
  expect(rival.frames.join("")).not.toContain(previous.seatSessionId);
  await seat(player, 0, "leave");
  await seat(owner, 0, "bot");
  await seat(owner, 2, "clear");
  await seat(player, 2, "sit");
  const current = draft();
  expect(current.seatSessionId).not.toBe(previous.seatSessionId);
  expect(await player.code("cee.tournament.chat", previous)).toBe("INVALID_PHASE");
  expect(rival.frames.join("")).not.toContain(previous.text);
  await player.send("cee.tournament.chat", { ...current, text: "新队友你好" });
  expect(rival.match!.chat.messages.map((m) => m.text)).toEqual(["新队友你好"]);
  await owner.send("cee.tournament.practiceRestart", target);
  await owner.start();
  expect(draft().seatSessionId).not.toBe(current.seatSessionId);
  expect(await player.code("cee.tournament.chat", current)).toBe("INVALID_PHASE");
  expect(owner.match!.chat.messages).toEqual([]);
});

test("练习房同一个席位换人，公开消息的本人回显按发言账号判断", async () => {
  const cup = await openCup(setup());
  const { matchId } = await enter(cup);
  const first = arena.web("甲");
  const second = arena.web("乙");
  for (const who of [first, second]) await who.enter(cup, matchId);
  const send = (who: ArenaClient) =>
    who.send("cee.tournament.chat", {
      matchId,
      text: "我来了",
      channel: "all",
      seatSessionId: who.match!.chat.seatSessionId!,
    });
  await seat(first, 0, "sit");
  await send(first);
  expect(first.match!.chat.messages[0]!.mine).toBe(true);
  await seat(first, 0, "leave");
  await seat(second, 0, "sit");
  await send(second);
  const messages = second.match!.chat.messages;
  expect(messages[0]!.memberId).toBe(messages[1]!.memberId);
  expect(messages.map((m) => [m.label, m.mine])).toEqual([
    ["昵称-甲", false],
    ["昵称-乙", true],
  ]);
});

test("练习房导播入座再离开，不补发当选手时对方的队聊，也不把导播历史带进新座位", async () => {
  const cup = await openCup(setup(), { players: 2, directors: 2 });
  const { owner } = cup;
  const { matchId } = await enter(cup);
  const a = arena.web("甲");
  const [director, other] = cup.directors as [ArenaClient, ArenaClient];
  for (const who of [a, other, director]) await who.enter(cup, matchId);
  await seat(a, 0, "sit");
  await seat(owner, 1, "bot");
  await seat(director, 2, "sit");
  await seat(owner, 3, "bot");
  await owner.start();
  const send = (text: string) =>
    a.send("cee.tournament.chat", {
      matchId,
      text,
      channel: "team",
      seatSessionId: a.match!.chat.seatSessionId!,
    });
  const texts = (who: ArenaClient) => who.match!.chat.messages.map((item) => item.text);
  await send("仅给甲方和当值人员");
  await seat(director, 2, "leave");
  await send("已回到导播台");
  expect(texts(other)).toEqual(["仅给甲方和当值人员", "已回到导播台"]);
  expect(texts(director)).toEqual(["已回到导播台"]);
  expect(director.frames.join("")).not.toContain("仅给甲方和当值人员");
  await seat(owner, 1, "clear");
  await seat(director, 1, "sit");
  expect(texts(director)).toEqual([]);
  await send("现在是队友");
  expect(texts(director)).toEqual(["现在是队友"]);
});

test("自主练习不依赖正式赛程，指定人数、局数与带分，拒绝越界阵容和名次线", async () => {
  const cup = await openCup(setup(), { stages: () => [] });
  const { owner } = cup;
  const custom = {
    title: "  自主练习  ",
    bestOf: 3 as const,
    rules: tournamentRules({ settings: { maxAttempts: 4, nonstopMode: false } }),
    sides: [
      { name: "甲", size: 2, headStart: 4 },
      { name: "乙", size: 1, headStart: 0 },
    ],
    pauseWithoutDirector: false,
  };
  const invalid = (changes: Partial<typeof custom> & { cuts?: number[] }) =>
    owner.code("cee.tournament.practiceCreate", {
      ...cupTarget(cup),
      source: { custom: { ...custom, ...changes } },
    });
  expect(await invalid({ cuts: [2] })).toBe("INVALID_SETTINGS");
  expect(
    await invalid({ sides: custom.sides.map((side) => ({ ...side, size: LIMITS.seatsPerMatch })) })
  ).toBe("INVALID_LINEUP");
  expect(await invalid({ sides: custom.sides.map((side) => ({ ...side, name: "同名" })) })).toBe(
    "INVALID_NAME"
  );
  expect(await invalid({ sides: [...custom.sides, { name: "丙", size: 1, headStart: 0 }] })).toBe(
    "INVALID_SETTINGS"
  );
  const before = structuredClone(owner.tournament);
  await enter(cup, { custom });
  expect(owner.match).toMatchObject({
    title: "自主练习",
    board: { bestOf: 3, cuts: [1] },
    practice: { capacity: 3, occupied: 0, source: { matchId: null, nodeId: null } },
    rules: { settings: { maxAttempts: 4, nonstopMode: false } },
  });
  expect(owner.match!.board.rows.map(({ score }) => score)).toEqual([4, 0]);
  await fill(owner);
  await owner.start();
  expect(owner.match!.question).not.toBeNull();
  expect(owner.tournament).toEqual(before);
});

test("创建者、管理员、任意裁判、站点管理员与正式选手能开房，名单外不发列表，封禁与 Agent 在入口拒绝", async () => {
  const cup = await openCup(setup(), { referees: 2, directors: 1 });
  const { owner, referees, directors, teams } = cup;
  const admin = arena.web("管理员");
  await owner.send("cee.tournament.rosterAdd", {
    ...cupTarget(cup),
    entries: [
      {
        qqNumber: arena.qqOf(admin.userId!),
        label: "管理员",
        grant: { staff: ["admin"], player: false, teamId: null },
      },
    ],
  });
  const matchId = await openMatch(cup, {
    clients: [],
    crew: { refereeIds: [cup.memberId("裁判1")] },
  });
  const payload = { ...cupTarget(cup), source: { matchId } };
  const viewer = arena.web("路人");
  const player = teams[0]![0]!;
  for (const who of [directors[0]!, viewer]) {
    await who.send("cee.tournament.open", cupTarget(cup));
    expect(who.self!.canCreatePractice).toBe(false);
    expect(await who.code("cee.tournament.practiceCreate", payload)).toBe("FORBIDDEN");
  }
  const site = arena.web(SITE_ADMIN);
  for (const who of [owner, admin, referees[1]!, site, player]) {
    await who.send("cee.tournament.open", cupTarget(cup));
    expect(who.self!.canCreatePractice).toBe(true);
    await create(cup, { matchId }, who);
  }
  expect(player.self!.practices.map(({ createdBy }) => createdBy)).toEqual([
    "主办方",
    "管理员",
    "裁判2",
    "昵称-site-admin",
    "选手1之1",
  ]);
  expect(directors[0]!.self!.practices).toHaveLength(5);
  expect(viewer.self!.practices).toEqual([]);
  expect(site.self!.practices).toEqual([]);
  const target = { ...cupTarget(cup), matchId: player.self!.practices[0]!.matchId };
  await viewer.send("cee.tournament.matchOpen", target);
  expect(viewer.match!.practice!.actions).toEqual({
    sit: true,
    leave: false,
    manage: false,
    switchRole: false,
  });
  for (const action of ["clear", "bot"] as const)
    expect(await viewer.code("cee.tournament.practiceSeat", move(viewer, 0, action))).toBe(
      "FORBIDDEN"
    );
  expect(await viewer.code("cee.tournament.practiceClose", target)).toBe("FORBIDDEN");
  expect(await viewer.code("cee.tournament.practiceRestart", target)).toBe("FORBIDDEN");
  expect(await arena.client().code("cee.tournament.matchOpen", target)).toBe("MATCH_NOT_FOUND");
  expect(await arena.client().code("cee.tournament.practiceCreate", payload)).toBe(
    "LOGIN_REQUIRED"
  );
  for (const flags of [{ isAgent: true }, { agentDriven: () => true }]) {
    const agent = arena.client(ORGANIZER, flags);
    expect(await agent.code("cee.tournament.practiceCreate", payload)).toBe("AGENTS_NOT_ALLOWED");
    expect(await agent.code("cee.tournament.matchOpen", target)).toBe("AGENTS_NOT_ALLOWED");
  }
  arena.banned.add(referees[1]!.userId!);
  expect(await referees[1]!.code("cee.tournament.practiceCreate", payload)).toBe("LOGIN_REQUIRED");
  expect(referees[1]!.self).toMatchObject({ canCreatePractice: false, practices: [] });
  expect(await referees[1]!.code("cee.tournament.matchOpen", target)).toBe("MATCH_NOT_FOUND");
});

test("选手在自己开的训练房能管理、执裁和切换导播，入座只当选手，不影响别的训练房和正式比赛", async () => {
  const cup = await openCup(setup());
  const official = await openMatch(cup);
  const host = cup.teams[0]![0]!;
  const other = cup.teams[1]![0]!;
  const target = await enter(cup, { matchId: official }, host);
  const { matchId } = target;
  expect(host.match).toMatchObject({
    duties: ["referee", "director"],
    practice: { actions: { manage: true, switchRole: true } },
  });
  await other.enter(cup, matchId);
  expect(other.match).toMatchObject({
    duties: [],
    practice: { actions: { manage: false, switchRole: false } },
  });
  expect(await other.startCode()).toBe("FORBIDDEN");
  expect(await other.code("cee.tournament.practiceRole", { matchId, role: "referee" })).toBe(
    "FORBIDDEN"
  );
  expect(await other.code("cee.tournament.practiceRestart", target)).toBe("FORBIDDEN");
  expect(await other.code("cee.tournament.practiceClose", target)).toBe("FORBIDDEN");
  expect(await other.code("cee.tournament.practiceSeat", move(other, 0, "bot"))).toBe("FORBIDDEN");
  await host.send("cee.tournament.practiceRole", { matchId, role: "director" });
  expect(host.match!.duties).toEqual(["director"]);
  expect(await host.startCode()).toBe("FORBIDDEN");
  await host.send("cee.tournament.practiceRole", { matchId, role: "referee" });
  await seat(host, 0, "sit");
  expect(host.match!.duties).toEqual(["player"]);
  expect(host.match!.practice!.actions.switchRole).toBe(false);
  expect(await host.startCode()).toBe("FORBIDDEN");
  expect(await host.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
  await seat(host, 0, "leave");
  await fill(host);
  expect(await host.start()).toEqual({ pending: false });
  await host.send("cee.tournament.xray", { on: true });
  expect(host.match!.xray).toBe(true);
  await host.send("cee.tournament.practiceRestart", target);
  await host.send("cee.tournament.practiceClose", target);
  await host.enter(cup, official);
  expect(host.match!.duties).toEqual(["player"]);
  expect(await host.startCode()).toBe("FORBIDDEN");
});

test("待审报名不能开房，已指派替补可以，撤销最后一场指派后立即收回开房与执裁资格", async () => {
  const cup = await openCup(setup(), {
    info: { registration: { mode: "open", until: null, approval: true } },
  });
  const tournament = cupTarget(cup);
  const applicant = arena.web("待审核");
  await applicant.send("cee.tournament.apply", { ...tournament, label: "待审核", teamWish: null });
  await applicant.send("cee.tournament.open", tournament);
  const payload = { ...tournament, source: node(cup) };
  expect(applicant.self!.canCreatePractice).toBe(false);
  expect(await applicant.code("cee.tournament.practiceCreate", payload)).toBe("FORBIDDEN");
  const matchId = await openMatch(cup);
  const target = { ...tournament, matchId, originalId: cup.memberId("选手1之1") };
  const sub = arena.web("临时替补");
  await sub.send("cee.tournament.open", tournament);
  await cup.owner.send("cee.tournament.substitute", {
    ...target,
    replacement: { qqNumber: arena.qqOf(sub.userId!), label: "临时替补" },
  });
  expect(sub.self).toMatchObject({ duties: ["substitute"], canCreatePractice: true });
  const room = await enter(cup, { matchId }, sub);
  expect(sub.match!.duties).toEqual(["referee", "director"]);
  await cup.owner.send("cee.tournament.substitute", { ...target, replacement: null });
  expect(sub.self!.canCreatePractice).toBe(false);
  expect(sub.match!.duties).toEqual([]);
  expect(sub.match!.practice!.actions.switchRole).toBe(false);
  expect(await sub.code("cee.tournament.practiceCreate", payload)).toBe("FORBIDDEN");
  expect(await sub.startCode()).toBe("FORBIDDEN");
  await sub.send("cee.tournament.practiceClose", room);
});

test("未锁定的赛程可取待定决赛与首轮：带分、阶段覆盖、局数、每队人数与快照各自独立", async () => {
  const cup = await openCup(setup(), {
    teams: 4,
    players: 2,
    locked: false,
    stages: (ids) => [
      stageOf(
        "a",
        "single",
        [{ ...seedsOf(ids), headStart: 2 }],
        { bestOf: 3, finalBestOf: 7 },
        { rules: { clues: ["gender"] } }
      ),
    ],
  });
  const { owner } = cup;
  const final = cup.nodes().at(-1)!;
  expect(final.status).toBe("pending");
  const source = { nodeId: final.id, title: "决赛" };
  expect(
    await owner.code("cee.tournament.practiceCreate", {
      ...cupTarget(cup),
      source: { ...source, title: "   " },
    })
  ).toBe("INVALID_NAME");
  const target = await enter(cup, source);
  expect(owner.self!.practices[0]!.source).toMatchObject({ ...source, stageName: "A" });
  expect(owner.match).toMatchObject({
    title: "决赛",
    exhibition: false,
    stageName: "A",
    board: { bestOf: 7, cuts: [1] },
    rules: { clues: ["gender"], settings: { maxAttempts: 3 } },
    practice: { source: { ...source, matchId: null, stageName: "A" }, occupied: 0, capacity: 4 },
  });
  expect(owner.scores()).toEqual([2, 2]);
  expect(owner.match!.entrants.map(({ name }) => name)).toEqual(["未定方1", "未定方2"]);
  expect(owner.match!.startBlock).toBe("「未定方1」还没有人到场");
  const player = arena.web("替补");
  await player.enter(cup, target.matchId);
  await seat(player, 1, "sit");
  player.disconnect();
  expect(owner.match!.hold).toBe("还在等未定方1选手2回来");
  await seat(owner, 1, "clear");
  await enter(cup);
  expect(owner.match!.board.bestOf).toBe(3);
  expect(owner.match!.seats.map(({ label, online }) => [label, online])).toEqual([
    ["选手1之1", false],
    ["选手1之2", false],
    ["选手4之1", false],
    ["选手4之2", false],
  ]);
  await owner.send("cee.tournament.stages", {
    ...cupTarget(cup),
    revision: owner.tournament!.revision,
    stages: [],
  });
  await owner.send("cee.tournament.rules", {
    ...cupTarget(cup),
    revision: owner.tournament!.revision,
    rules: tournamentRules({ settings: { maxAttempts: 6 } }),
  });
  await owner.send("cee.tournament.matchOpen", target);
  expect(owner.match).toMatchObject({
    board: { bestOf: 7 },
    rules: { clues: ["gender"], settings: { maxAttempts: 3 } },
  });
  expect(
    await owner.code("cee.tournament.practiceCreate", {
      ...cupTarget(cup),
      source,
    })
  ).toBe("NODE_NOT_FOUND");
  await fill(owner);
  await owner.start();
  expect(owner.match!.question!.phase).toBe("guessing");
});

test("半决赛两路的带分不同，待定决赛按各自来路取分；未填满种子与轮空也可测试", async () => {
  const cup = await openCup(setup(), {
    teams: 4,
    locked: false,
    stages: (ids) => [
      stageOf(
        "a",
        "single",
        ids.map((id, index) => ({
          ...seedsOf([id]),
          headStart: index === 0 || index === 3 ? 1 : 2,
        }))
      ),
    ],
  });
  const { owner } = cup;
  await enter(cup, { nodeId: cup.nodes().at(-1)!.id, title: "决赛" });
  expect(owner.scores()).toEqual([1, 2]);
  const known = cup.nodes()[0]!.slots[0]!.entrantId!;
  await owner.send("cee.tournament.stages", {
    ...cupTarget(cup),
    revision: owner.tournament!.revision,
    stages: [stageOf("a", "single", [{ kind: "seeds", count: 3, entrantIds: [known] }])],
  });
  const bye = cup.nodes().find((node) => node.status === "bye")!;
  await enter(cup, { nodeId: bye.id, title: "半决赛" });
  expect(owner.match!.seats.map(({ label }) => label)).toEqual(["选手1之1", "未定方2"]);
  await fill(owner);
  await owner.start();
  expect(owner.match!.question!.phase).toBe("guessing");
});

test("已安排的场次用指定名单和三层规则，忽略开赛时间；表演赛保留混编、局数与挂靠阶段", async () => {
  const cup = await openCup(setup(), {
    players: 2,
    stages: (ids) => [
      stageOf(
        "a",
        "single",
        [seedsOf(ids)],
        {},
        {
          rules: {
            clues: ["year"],
            scoring: tournamentRules({ scoring: { exactPoints: 7 } }).scoring,
          },
        }
      ),
    ],
  });
  const { owner, memberId } = cup;
  const selected = [memberId("选手1之2"), memberId("选手2之1")];
  const matchId = await openMatch(cup, {
    clients: [],
    contest: nodeContest(node(cup).nodeId, selected),
    draft: {
      title: "主办方定的场名",
      startAt: arena.now + HOUR,
      bestOf: 3,
      rules: { clues: ["popularity"] },
    },
  });
  const stage = await owner.send("cee.tournament.practiceTemplate", {
    ...cupTarget(cup),
    source: { stageId: "a" },
  });
  expect(stage.setup.rules).toMatchObject({ clues: ["year"], scoring: { exactPoints: 7 } });
  const preview = { ...cupTarget(cup), source: { matchId } };
  const { setup: values } = await owner.send("cee.tournament.practiceTemplate", preview);
  expect(values).toMatchObject({
    bestOf: 3,
    title: "主办方定的场名",
    rules: { clues: ["popularity"], scoring: { exactPoints: 7 } },
  });
  expect(values.sides.map(({ size }) => size)).toEqual([1, 1]);
  expect(await arena.web("旁观").code("cee.tournament.practiceTemplate", preview)).toBe(
    "FORBIDDEN"
  );
  expect(owner.self!.practices).toEqual([]);
  await enter(cup);
  expect(owner.self!.practices[0]!.source.title).toBe("主办方定的场名");
  expect(owner.match).toMatchObject({
    title: "主办方定的场名",
    phase: "open",
    practice: { source: { matchId, title: "主办方定的场名" } },
    board: { bestOf: 3 },
    rules: { clues: ["popularity"], scoring: { exactPoints: 7 }, settings: { maxAttempts: 3 } },
  });
  expect(owner.match!.seats.map(({ label }) => label)).toEqual(["选手1之2", "选手2之1"]);
  await fill(owner);
  await owner.start();
  const show = await openMatch(cup, {
    clients: [],
    draft: { bestOf: 5 },
    contest: {
      mode: "exhibition",
      stageId: "a",
      sides: [
        { name: "混编", memberIds: selected },
        { name: "主办", memberIds: [owner.self!.member!.id] },
      ],
    },
  });
  await arena.advance(2 * HOUR + 1);
  await enter(cup, { matchId: show });
  expect(owner.match).toMatchObject({
    phase: "open",
    exhibition: true,
    stageName: "A",
    board: { bestOf: 5 },
    rules: { clues: ["year"], scoring: { exactPoints: 7 } },
    practice: { source: { matchId: show, nodeId: null, exhibition: true }, capacity: 3 },
  });
  expect(owner.match!.entrants.map(({ name }) => name)).toEqual(["混编", "主办"]);
  expect(owner.match!.seatId).toBeNull();
  expect(owner.match!.actions.start).toBe(false);
});

test("混战按赛制取实际方数与名次线，裁定仍检查并列，不触发正式赛程推导", async () => {
  const cup = await openCup(setup(), {
    teams: 8,
    stages: (ids) => [
      stageOf("a", "single", [seedsOf(ids)], { size: 4, keep: 2, bestOf: 5, finalBestOf: 7 }),
    ],
  });
  await enter(cup);
  const { owner } = cup;
  expect(owner.match!.board).toMatchObject({ bestOf: 1, cuts: [2] });
  const ids = owner.match!.entrants.map(({ id }) => id);
  expect(ids).toHaveLength(4);
  expect(await owner.ruleCode({ kind: "award", ranking: [ids], note: "并列" })).toBe(
    "INVALID_AWARD"
  );
  await owner.rule({ kind: "award", ranking: [ids.slice(0, 2), ids.slice(2)], note: "测试裁定" });
  expect(owner.match!.result?.reason).toBe("awarded");
  expect(owner.tournament!.matches).toEqual([]);
  expect(
    await owner.code("cee.tournament.matchLog", { ...cupTarget(cup), matchId: owner.match!.id })
  ).toBe("MATCH_NOT_PLAYED");
});

test("一个裁判与模拟选手打出赛果，数据与回放可读；正式赛事、存储、名单、大厅及竞猜不变", async () => {
  const rolls = [0, 0.25, 0];
  const cup = await openCup(
    setup(() => rolls.shift() ?? 0.8),
    { referees: 1, rules: single, info: { startAt: arena.now + HOUR } }
  );
  const { owner } = cup;
  const referee = cup.referees[0]!;
  const official = await openMatch(cup, { clients: [], draft: { startAt: arena.now + HOUR } });
  await owner.send("cee.tournament.predictionCreate", {
    ...cupTarget(cup),
    specs: [{ kind: "winner", matchId: official }],
  });
  const fan = arena.web("旁观");
  await fan.send("cee.tournament.open", cupTarget(cup));
  await fan.send("cee.tournament.panel", { panel: "predictions" });
  await fan.send("cee.tournament.lobbyOpen", {});
  await owner.send("cee.tournament.panel", { panel: "stats" });
  await arena.advance(1_000);
  await arena.housekeep();
  await arena.service.drainPendingWrites();
  const before = structuredClone({
    disk: arena.disk,
    calls: arena.store.calls,
    view: owner.tournament,
    stats: owner.stats,
    lobby: fan.lobby,
    predictions: fan.predictions,
    wallet: fan.wallet,
  });
  const record = await arena.service.admin.read(cup.id);
  const target = await enter(cup, { matchId: official }, referee);
  await fill(referee);
  expect(referee.match!.seats.map((s) => s.online)).toEqual([true, true]);
  expect(referee.match!.actions.start).toBe(true);
  arena.answers = [101, ...MISS];
  await referee.start();
  expect(await referee.code("cee.tournament.matchStats", target)).toBe("MATCH_NOT_FINISHED");
  await arena.advance(1_999);
  expect(referee.match!.question!.guesses).toEqual([]);
  await arena.advance(1);
  expect(referee.match!.entrants[0]!.status).toBe("solved");
  await arena.advance(17_000);
  expect(referee.match!.result).toMatchObject({ reason: "played", wins: [1, 0] });
  expect(referee.match!.question!.guesses).toHaveLength(4);
  expect(referee.match!.stats!.questions).toBe(1);
  expect(owner.self!.practices[0]).toMatchObject({
    matchId: target.matchId,
    status: "done",
    game: 1,
    question: 1,
    occupied: 2,
  });
  expect((await fan.send("cee.tournament.matchStats", target)).stats).toEqual(referee.match!.stats);
  const replay = await fan.send("cee.tournament.matchLog", target);
  expect(replay.questions).toHaveLength(1);
  expect(replay.match.practice?.matchId).toBe(target.matchId);
  const log = await fan.send("cee.tournament.matchQuestion", { ...target, number: 1 });
  expect(log.question.answer!.id).toBe(101);
  expect(log.steps.map(({ type }) => type)).toEqual(["guess", "guess", "guess", "guess"]);
  await arena.housekeep();
  await arena.service.drainPendingWrites();
  expect(await arena.service.admin.read(cup.id)).toBe(record);
  expect(
    structuredClone({
      disk: arena.disk,
      calls: arena.store.calls,
      view: owner.tournament,
      stats: owner.stats,
      lobby: fan.lobby,
      predictions: fan.predictions,
      wallet: fan.wallet,
    })
  ).toEqual(before);
  expect(owner.tournament!.phase).toBe("upcoming");
  expect(owner.tournament!.members.every(({ seated }) => !seated)).toBe(true);
  await referee.send("cee.tournament.practiceRestart", target);
  expect(referee.match).toMatchObject({
    id: target.matchId,
    question: null,
    result: null,
    stats: null,
    rulings: [],
    xray: false,
    practice: { occupied: 2, status: "waiting" },
  });
  expect(referee.scores()).toEqual([0, 0]);
  expect(await fan.code("cee.tournament.matchLog", target)).toBe("MATCH_NOT_FINISHED");
  await referee.start();
  expect(referee.number).toBe(1);
  await owner.send("cee.tournament.remove", cupTarget(cup));
  expect(referee.match).toBeNull();
  expect(arena.disk.events.size).toBe(0);
});

test("网页自己坐下与换人，席位记录不跟人走；离场有宽限，撤掉模拟选手后能再坐", async () => {
  const cup = await openCup(setup(), {
    players: 2,
    rules: (rules) => ({ ...rules, clues: ["gender"] }),
  });
  const { owner } = cup;
  const target = await enter(cup);
  const a = arena.web("甲");
  const b = arena.web("乙");
  const next = arena.web("替补");
  const spectator = arena.web("观众");
  const duplicate = arena.web("甲");
  for (const player of [a, b, next, spectator, duplicate]) await player.enter(cup, target.matchId);
  await seat(a, 0, "sit");
  await seat(b, 2, "sit");
  expect(duplicate.match!.seatId).toBe(a.match!.seats[0]!.id);
  expect(await duplicate.code("cee.tournament.practiceSeat", move(duplicate, 1, "sit"))).toBe(
    "ALREADY_SEATED"
  );
  expect(await next.code("cee.tournament.practiceSeat", move(next, 0, "sit"))).toBe(
    "SEAT_OCCUPIED"
  );
  expect(await next.code("cee.tournament.practiceSeat", move(next, 0, "leave"))).toBe("FORBIDDEN");
  expect(await owner.code("cee.tournament.practiceSeat", move(owner, 2, "bot"))).toBe(
    "SEAT_OCCUPIED"
  );
  expect(
    await owner.code("cee.tournament.practiceSeat", { ...move(owner, 0, "clear"), seatId: "bad" })
  ).toBe("SEAT_NOT_FOUND");
  expect(a.match!.practice?.clientNotice).toContain("正式比赛");
  expect(a.match!.practice!.occupants[0]).toMatchObject({ kind: "account", label: "昵称-甲" });
  expect(a.match!.practice!.actions).toEqual({
    sit: false,
    leave: true,
    manage: false,
    switchRole: false,
  });
  expect(a.match!.clientIssue).toBeNull();
  arena.answers = [101];
  await owner.start();
  expect((await a.send("cee.tournament.characterSearch", { keyword: "501" })).results[0]!.id).toBe(
    501
  );
  await a.guess(501);
  expect(a.match!.question!.guesses[0]!.feedback).toMatchObject({
    popularity: { value: "?", comparison: "?" },
    tags: [],
  });
  expect(b.match!.question!.guesses).toEqual([]);
  expect(b.match!.entrants[0]!.attempts).toBeNull();
  expect(spectator.match!.question).toMatchObject({
    hidden: false,
    guesses: [{ character: { id: 501 }, feedback: { tags: [] } }],
    answer: null,
  });
  await owner.send("cee.tournament.xray", { on: true });
  expect(spectator.match!.question!.answer).toBeNull();
  expect(spectator.match!.question).not.toHaveProperty("refereeAnswer");
  expect(owner.match!.question!.answer!.id).toBe(101);
  expect(b.match!.question!.answer).toBeNull();
  await owner.send("cee.tournament.xray", { on: false });
  await seat(a, 0, "leave");
  expect(duplicate.match!.seatId).toBeNull();
  expect(await a.guessCode(601)).toBe("FORBIDDEN");
  await seat(next, 0, "sit");
  expect(next.match!.question!.guesses[0]!.character!.id).toBe(501);
  expect(await next.guessCode(501)).toBe("CHARACTER_REPEATED");
  await next.guess(601);
  expect(next.match!.entrants[0]!.attempts).toBe(2);
  next.disconnect();
  await arena.advance(GRACE);
  expect(owner.match!.pause).toEqual({ resumeAt: null });
  expect(owner.self!.practices[0]!.status).toBe("paused");
  await seat(owner, 0, "clear");
  expect(owner.match).toMatchObject({ waitingFor: [], hold: null });
  await seat(owner, 0, "bot");
  expect(owner.match!.waitingFor).toEqual([]);
  expect(owner.match!.seats[0]!.online).toBe(true);
  await owner.rule({ kind: "resume", force: false });
  await arena.advance(RESUME);
  await seat(owner, 0, "clear");
  await seat(a, 0, "sit");
  expect(a.match!.question!.guesses).toHaveLength(2);
  await a.guess(101);
  await b.guess(...MISS);
  expect(owner.match!.question!.phase).toBe("settled");
  expect(a.match!.stats).toBeNull();
  expect(owner.match!.stats!.questions).toBe(1);
  expect(await a.code("cee.tournament.characterSearch", { keyword: "501" })).toBe("INVALID_PHASE");
});

test("多人队主动离席与撤掉模拟选手都不等人，不暂停，也不挡下一题", async () => {
  const cup = await openCup(setup(), { players: 2 });
  const { owner } = cup;
  const { matchId } = await enter(cup);
  const a = arena.web("甲");
  const b = arena.web("乙");
  const extra = arena.web("队友");
  for (const player of [a, b, extra]) await player.enter(cup, matchId);
  await seat(a, 0, "sit");
  await seat(extra, 1, "sit");
  await seat(b, 2, "sit");
  await seat(owner, 3, "bot");
  arena.answers = [101, 201];
  await owner.start();
  await extra.guess(501);
  await seat(extra, 1, "leave");
  await seat(owner, 3, "clear");
  expect(owner.match).toMatchObject({ waitingFor: [], hold: null });
  await arena.advance(GRACE + 1);
  expect(owner.match!.pause).toBeNull();
  expect(a.match!.entrants[0]!.attempts).toBe(1);
  await a.guess(101);
  await b.guess(...MISS);
  expect(owner.match!.question!.phase).toBe("settled");
  await owner.start();
  expect(owner.number).toBe(2);
});

test("答题中腾空真人席位，超时按到场人数扣次，整方无人也能结题，下一题再等这一方", async () => {
  const cup = await openCup(setup(), { players: 2 });
  const { owner } = cup;
  const { matchId } = await enter(cup);
  for (const [index, player] of cup.teams.flat().entries()) {
    await player.enter(cup, matchId);
    await seat(player, index, "sit");
  }
  await owner.start();
  for (const index of [1, 2, 3]) await seat(owner, index, "clear");
  await arena.advance(60_000);
  expect(owner.match).toMatchObject({ waitingFor: [], hold: null, pause: null });
  expect(owner.match!.entrants.map(({ attempts }) => attempts)).toEqual([1, 1]);
  await arena.advance(2 * 60_000);
  expect(owner.match!.question!.phase).toBe("settled");
  expect(owner.match!.hold).toBe("「队伍2」现在没有人在场");
  expect(await owner.startCode()).toBe("MATCH_WAITING");
  await seat(owner, 2, "bot");
  await owner.start();
  expect(owner.number).toBe(2);
});

test("正在打的正式对局只取冻结规则与姓名，作答、答案、X 光、合议选角都不带过去；完赛后也能再开", async () => {
  const cup = await openCup(setup(), {
    referees: 2,
    rules: (rules) => ({ ...rules, settings: { ...rules.settings, answerMode: "manual" } }),
  });
  const { owner } = cup;
  const official = await openMatch(cup, { draft: { bestOf: 5 } });
  const pick = (characterId: number, number: number) =>
    owner.rule({ kind: "start", number, characterId, force: false });
  await pick(17831, 1);
  await cup.teams[0]![0]!.guess(18954);
  await owner.send("cee.tournament.xray", { on: true });
  expect(owner.match!.practice).toBeNull();
  expect(owner.match!.question!.answer!.id).toBe(17831);
  await owner.send("cee.tournament.rules", {
    ...cupTarget(cup),
    revision: owner.tournament!.revision,
    rules: tournamentRules({ settings: { maxAttempts: 6 } }),
  });
  await owner.send("cee.tournament.member", {
    ...cupTarget(cup),
    memberId: cup.memberId("选手1之1"),
    label: "改过名字",
    teamId: cup.entrantIds[0]!,
    player: "approved",
    staff: [],
    qqNumber: null,
  });
  const ref = cup.referees[0]!;
  const target = await enter(cup, { matchId: official }, ref);
  expect(ref.match).toMatchObject({
    board: { bestOf: 5 },
    rules: { settings: { maxAttempts: 3, answerMode: "manual" } },
    xray: false,
    question: null,
    stats: null,
    result: null,
    motion: null,
    rulings: [],
  });
  expect(ref.match!.seats[0]!.label).toBe("选手1之1");
  expect(ref.match!.seats.every(({ online }) => !online)).toBe(true);
  expect(owner.match!.id).toBe(official);
  expect(owner.match!.question!.guesses).toHaveLength(1);
  await owner.rule({ kind: "void", number: 1, note: "正式作废" });
  await cup.referees[1]!.enter(cup, official);
  expect(await pick(19876, 2)).toEqual({ pending: true });
  expect(owner.match!.motion!.pick!.id).toBe(19876);
  await enter(cup, node(cup), ref);
  expect(ref.match).toMatchObject({
    question: null,
    motion: null,
    deliberating: false,
    rulings: [],
  });
  expect(ref.frames.join("")).not.toMatch(
    /角色17831|角色18954|角色19876|正式作废|"characterId":19876/
  );
  await cup.referees[1]!.vote(false);
  await owner.send("cee.tournament.matchAward", {
    ...cupTarget(cup),
    matchId: official,
    ranking: cup.entrantIds.map((id) => [id]),
    note: "正式裁定",
  });
  await enter(cup, { matchId: official }, ref);
  expect(ref.match).toMatchObject({
    result: null,
    question: null,
    rulings: [],
    rules: { settings: { answerMode: "manual" } },
  });
  expect(await ref.code("cee.tournament.matchLog", target)).toBe("MATCH_NOT_FINISHED");
});

test("练习房工作人员共用裁判和导播台，坐下只算选手；选角与合议按身份裁剪，重开与关闭立即生效", async () => {
  const cup = await openCup(setup(), {
    referees: 1,
    directors: 1,
    rules: (rules) => ({ ...rules, settings: { ...rules.settings, answerMode: "manual" } }),
  });
  const { owner } = cup;
  const ref = cup.referees[0]!;
  const director = cup.directors[0]!;
  const official = await openMatch(cup, {
    clients: [],
    crew: {
      pauseWithoutDirector: true,
      refereeIds: [owner.self!.member!.id],
      directorIds: [cup.memberId("导播1")],
    },
  });
  const target = await enter(cup, { matchId: official }, ref);
  const site = arena.web(SITE_ADMIN);
  const viewer = arena.web("观众");
  for (const who of [owner, director, site, viewer]) await who.enter(cup, target.matchId);
  for (const who of [ref, owner, site]) expect(who.match!.duties).toEqual(["referee", "director"]);
  expect(director.match!.duties).toEqual(["director"]);
  expect(viewer.match!.duties).toEqual([]);
  await seat(site, 0, "sit");
  await seat(ref, 1, "bot");
  expect(site.match!.duties).toEqual(["player"]);
  expect(site.match!.practice!.actions.manage).toBe(true);
  expect(await site.startCode()).toBe("FORBIDDEN");
  expect(await site.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
  const ruling = { kind: "start", number: 1, characterId: 12345, force: false } as const;
  expect(await ref.rule(ruling)).toEqual({ pending: true });
  expect(owner.match!.motion!.pick!.id).toBe(12345);
  expect(director.match!.motion).toMatchObject({ pick: null, self: null, pending: ["主办方"] });
  expect(JSON.stringify(director.match)).not.toContain("12345");
  expect(await director.vote(true)).toBe("FORBIDDEN");
  for (const who of [site, viewer]) {
    expect(who.match).toMatchObject({
      deliberating: true,
      motion: null,
      referees: [],
      directors: [],
    });
    expect(JSON.stringify(who.match)).not.toContain("12345");
  }
  expect(await owner.vote(true)).toBeNull();
  expect(ref.match!.actions.xray).toBe(true);
  await ref.send("cee.tournament.xray", { on: true });
  expect(site.match!.question!.answer).toBeNull();
  expect(director.match!.question!.answer!.id).toBe(12345);
  await ref.rule({ kind: "void", number: 1, note: "本题有误" });
  expect(owner.match!.deliberating).toBe(true);
  await site.send("cee.tournament.practiceRestart", target);
  expect(owner.match).toMatchObject({
    question: null,
    motion: null,
    xray: false,
    deliberating: false,
    practice: { occupied: 2 },
  });
  expect(site.match!.seatId).toBe(site.match!.seats[0]!.id);
  await site.send("cee.tournament.practiceClose", target);
  for (const who of [ref, owner, director, site, viewer]) expect(who.match).toBeNull();
  expect(owner.self!.practices).toEqual([]);
  expect(await ref.code("cee.tournament.matchOpen", target)).toBe("MATCH_NOT_FOUND");
});

test("双身份可只做导播，不占裁判票，跨标签页同步；恢复执裁与单一身份边界", async () => {
  const cup = await openCup(setup(), { referees: 1, directors: 1 });
  const { owner } = cup;
  const { matchId } = await enter(cup);
  const other = arena.web(owner.userId!);
  const ref = cup.referees[0]!;
  const director = cup.directors[0]!;
  for (const who of [ref, director, other]) await who.enter(cup, matchId);
  const command = "cee.tournament.practiceRole";
  expect(owner.match!.practice!.actions.switchRole).toBe(true);
  await owner.send(command, { matchId, role: "director" });
  for (const who of [owner, other]) {
    expect(who.match!.duties).toEqual(["director"]);
    expect(await who.startCode()).toBe("FORBIDDEN");
  }
  expect(director.match!.practice!.actions.switchRole).toBe(false);
  expect(await director.code(command, { matchId, role: "referee" })).toBe("FORBIDDEN");
  await fill(ref);
  expect(await ref.start()).toEqual({ pending: false });
  expect(owner.match!.actions.xray).toBe(true);
  await owner.send("cee.tournament.xray", { on: true });
  expect(other.match!.xray).toBe(true);
  await owner.send(command, { matchId, role: "referee" });
  expect(other.match!.duties).toEqual(["referee", "director"]);
  expect(await ref.rule({ kind: "void", number: 1, note: "测试" })).toEqual({ pending: true });
  expect(await owner.vote(true)).toBeNull();
  await seat(owner, 0, "clear");
  await seat(owner, 0, "sit");
  expect(owner.match!.practice!.actions.switchRole).toBe(false);
  expect(await owner.code(command, { matchId, role: "director" })).toBe("FORBIDDEN");
});

test("腾空席位不取消断线裁判的合议宽限", async () => {
  const cup = await openCup(setup(), { referees: 1, players: 2 });
  const { owner } = cup;
  const ref = cup.referees[0]!;
  const { matchId } = await enter(cup);
  await ref.enter(cup, matchId);
  await fill(owner);
  ref.disconnect();
  await seat(owner, 1, "clear");
  expect(await owner.start()).toEqual({ pending: true });
  await arena.advance(GRACE - 1);
  expect(owner.match!.motion!.pending).toEqual(["裁判1"]);
  await arena.advance(1);
  expect(owner.match).toMatchObject({ motion: null, question: { number: 1 } });
});

test("名单上的导播无需原场指派，可开关 X 光并算到场，不能执裁或管理房间，坐下只算选手", async () => {
  const cup = await openCup(setup(), { directors: 2 });
  const { owner } = cup;
  const director = cup.directors[0]!;
  const official = await openMatch(cup, {
    clients: [],
    crew: { pauseWithoutDirector: true, directorIds: [cup.memberId("导播2")] },
  });
  const target = await enter(cup, { matchId: official });
  await director.enter(cup, target.matchId);
  await fill(owner);
  expect(director.match!.practice!.actions.manage).toBe(false);
  expect(await director.startCode()).toBe("FORBIDDEN");
  expect(await director.code("cee.tournament.practiceSeat", move(director, 0, "clear"))).toBe(
    "FORBIDDEN"
  );
  expect(await director.code("cee.tournament.practiceRestart", target)).toBe("FORBIDDEN");
  expect(await director.code("cee.tournament.practiceClose", target)).toBe("FORBIDDEN");
  await owner.start();
  expect(director.match!.actions.xray).toBe(true);
  await director.send("cee.tournament.xray", { on: true });
  expect(owner.match!.xray).toBe(true);
  await seat(owner, 0, "clear");
  await seat(director, 0, "sit");
  expect(director.match!.duties).toEqual(["player"]);
  expect(director.match!.question!.answer).toBeNull();
  expect(await director.code("cee.tournament.xray", { on: false })).toBe("FORBIDDEN");
  await seat(director, 0, "leave");
  expect(director.match!.duties).toEqual(["director"]);
  await director.send("cee.tournament.xray", { on: false });
  await seat(owner, 0, "sit");
  await arena.advance(GRACE + 1);
  expect(owner.match).toMatchObject({ waitingFor: [], pause: null, xray: false });
  director.disconnect();
  await arena.advance(GRACE - 1);
  expect(owner.match).toMatchObject({ waitingFor: ["导播1"], pause: null });
  await arena.advance(1);
  expect(owner.match!.pause).toEqual({ resumeAt: null });
});

test("名单与观看权限实时生效，开房人被撤职后能管房却不能再执裁，受限的练习与回放不泄露存在性", async () => {
  const cup = await openCup(setup(), { referees: 1 });
  const { owner } = cup;
  const ref = cup.referees[0]!;
  const target = await enter(cup, node(cup), ref);
  const outside = arena.web("外人");
  await outside.enter(cup, target.matchId);
  await seat(outside, 0, "sit");
  await owner.send("cee.tournament.memberRemove", {
    ...cupTarget(cup),
    memberId: cup.memberId("裁判1"),
  });
  expect(ref.match!.duties).toEqual([]);
  expect(ref.match!.practice!.actions.manage).toBe(true);
  expect(await ref.startCode()).toBe("FORBIDDEN");
  await ref.send("cee.tournament.practiceRestart", target);
  await owner.enter(cup, target.matchId);
  await owner.send("cee.tournament.info", {
    ...cupTarget(cup),
    revision: owner.tournament!.revision,
    info: { ...owner.tournament!.info, visibility: "members" },
  });
  expect(outside.match).toBeNull();
  expect(ref.match).toBeNull();
  expect(owner.match!.practice!.occupied).toBe(0);
  for (const command of [
    "cee.tournament.matchOpen",
    "cee.tournament.matchStats",
    "cee.tournament.matchLog",
    "cee.tournament.practiceClose",
  ] as const)
    expect(await outside.code(command, target)).toBe("MATCH_NOT_FOUND");
  expect(await outside.code("cee.tournament.matchQuestion", { ...target, number: 1 })).toBe(
    "MATCH_NOT_FOUND"
  );
  const site = arena.web(SITE_ADMIN);
  await site.enter(cup, target.matchId);
  await site.send("cee.tournament.practiceClose", target);
  expect(owner.match).toBeNull();
});

test("关页面只离场，不解散；以最后一个真人离场计空闲，重开不延长总时限，服务重启即消失", async () => {
  const cup = await openCup(setup());
  const { owner } = cup;
  const viewer = arena.web("观众");
  const target = await enter(cup);
  await fill(owner);
  await viewer.enter(cup, target.matchId);
  await owner.send("cee.tournament.matchClose", {});
  await arena.advance(LIMITS.practiceIdleMs + 1);
  expect(viewer.match!.practice!.occupied).toBe(2);
  viewer.disconnect();
  await arena.advance(LIMITS.practiceIdleMs - 1);
  expect(owner.self!.practices).toHaveLength(1);
  await arena.advance(1);
  expect(owner.self!.practices).toEqual([]);
  expect(await owner.code("cee.tournament.matchOpen", target)).toBe("MATCH_NOT_FOUND");
  const active = await enter(cup);
  const deadline = owner.match!.practice!.expiresAt;
  await arena.advance(LIMITS.practiceLifetimeMs - 1);
  await owner.send("cee.tournament.practiceRestart", active);
  expect(owner.match!.endAt).toBe(deadline);
  await arena.advance(1);
  expect(owner.match).toBeNull();
  const lost = await enter(cup);
  await arena.restart();
  const back = arena.web(ORGANIZER);
  await back.send("cee.tournament.open", cupTarget(cup));
  expect(back.self!.practices).toEqual([]);
  expect(await back.code("cee.tournament.matchOpen", lost)).toBe("MATCH_NOT_FOUND");
});

test("同一账号跨赛事共用名额，同一赛事跨账号共用名额，并发创建不能越限，关闭后释放", async () => {
  const cup = await openCup(setup(), { referees: LIMITS.practicesPerTournament });
  const other = await openCup(arena);
  const attempts = await Promise.all(
    Array.from({ length: LIMITS.practicesPerAccount + 1 }, () =>
      cup.owner.code("cee.tournament.practiceCreate", { ...cupTarget(cup), source: node(cup) })
    )
  );
  expect(attempts.filter((code) => code === null)).toHaveLength(LIMITS.practicesPerAccount);
  expect(attempts.filter((code) => code === "PRACTICE_LIMIT")).toHaveLength(1);
  expect(
    await other.owner.code("cee.tournament.practiceCreate", {
      ...cupTarget(other),
      source: node(other),
    })
  ).toBe("PRACTICE_LIMIT");
  for (const ref of cup.referees.slice(LIMITS.practicesPerAccount))
    await create(cup, node(cup), ref);
  expect(cup.owner.self!.practices).toHaveLength(LIMITS.practicesPerTournament);
  expect(
    await cup.referees[0]!.code("cee.tournament.practiceCreate", {
      ...cupTarget(cup),
      source: node(cup),
    })
  ).toBe("PRACTICE_LIMIT");
  const first = cup.owner.self!.practices[0]!;
  await cup.owner.send("cee.tournament.practiceClose", {
    ...cupTarget(cup),
    matchId: first.matchId,
  });
  await create(other);
  await create(cup, node(cup), cup.referees[0]!);
  expect(cup.owner.self!.practices).toHaveLength(LIMITS.practicesPerTournament);
});

test("换人拦住在途作答，重开拦住在途开题，旧回调不能覆盖新一轮", async () => {
  const cup = await openCup(setup());
  const { owner } = cup;
  const target = await enter(cup);
  const a = arena.web("甲");
  await a.enter(cup, target.matchId);
  await seat(a, 0, "sit");
  await seat(owner, 1, "bot");
  arena.answers = [101];
  await owner.start();
  const shot = deferred<ReturnType<typeof tournamentCharacter>>();
  arena.data.getCharacter = async (id) => (id === 301 ? shot.promise : tournamentCharacter(id));
  const old = a.guessCode(301);
  await settle();
  await seat(owner, 0, "clear");
  await seat(a, 0, "sit");
  await a.guess(401);
  shot.resolve(tournamentCharacter(301));
  expect(await old).toBe("SEAT_CHANGED");
  expect(owner.match!.question!.guesses.map(({ character }) => character!.id)).toEqual([401]);
  await owner.send("cee.tournament.practiceRestart", target);
  const pick = deferred<ReturnType<typeof tournamentCharacter>>();
  arena.data.chooseRandomCharacter = () => pick.promise;
  const pending = owner.startCode();
  await settle();
  expect(owner.match!.startBlock).toBe("正在抽题");
  await owner.send("cee.tournament.practiceRestart", target);
  arena.data.chooseRandomCharacter = async () => tournamentCharacter(201);
  await owner.start();
  pick.resolve(tournamentCharacter(901));
  expect(await pending).toBe("MATCH_CHANGED");
  await owner.send("cee.tournament.xray", { on: true });
  expect(owner.match!.question!.answer!.id).toBe(201);
  expect(owner.match!.question!.guesses).toEqual([]);
});

test("自动抽题期间练习房腾空一方要等补位，重开后的旧抽题也不能推进新房间", async () => {
  const cup = await openCup(setup(), {
    rules: withScoring({}, { autoStart: true, pauseOnDisconnect: false }),
  });
  const { owner } = cup;
  const target = await enter(cup);
  await fill(owner);
  const pick = deferred<ReturnType<typeof tournamentCharacter>>();
  arena.data.chooseRandomCharacter = () => pick.promise;
  await arena.advance(AUTO);
  expect(owner.match!.startBlock).toBe("正在抽题");
  await seat(owner, 0, "clear");
  pick.resolve(tournamentCharacter(101));
  await arena.advance(AUTO);
  expect(owner.match).toMatchObject({ question: null, autoStartAt: null });

  const next = deferred<ReturnType<typeof tournamentCharacter>>();
  arena.data.chooseRandomCharacter = () => next.promise;
  await seat(owner, 0, "bot");
  await arena.advance(AUTO);
  expect(owner.match!.startBlock).toBe("正在抽题");
  await owner.send("cee.tournament.practiceRestart", target);
  const restartAt = arena.now + AUTO;
  next.resolve(tournamentCharacter(201));
  await settle();
  expect(owner.match).toMatchObject({ question: null, autoStartAt: restartAt });
  arena.data.chooseRandomCharacter = async () => tournamentCharacter(301);
  await arena.advance(AUTO);
  await owner.send("cee.tournament.xray", { on: true });
  expect(owner.match!.question!.answer!.id).toBe(301);
});

test("唯一导播坐下后只算选手，检索受限制，缺导播超过宽限后暂停，回到导播台能继续", async () => {
  const cup = await openCup(setup(), {
    rules: (rules) => ({ ...rules, settings: { ...rules.settings, subjectSearch: false } }),
  });
  const { owner } = cup;
  const matchId = await openMatch(cup, { clients: [], crew: { pauseWithoutDirector: true } });
  await enter(cup, { matchId });
  await fill(owner);
  await owner.start();
  await seat(owner, 0, "clear");
  await seat(owner, 0, "sit");
  expect(owner.match!.duties).toEqual(["player"]);
  expect(await owner.code("cee.tournament.subjectSearch", { keyword: "作品" })).toBe(
    "SUBJECT_SEARCH_DISABLED"
  );
  await arena.advance(GRACE - 1);
  expect(owner.match!.pause).toBeNull();
  await arena.advance(1);
  expect(owner.match!.pause).toEqual({ resumeAt: null });
  await seat(owner, 0, "leave");
  await seat(owner, 0, "bot");
  expect(owner.match!.waitingFor).toEqual([]);
  await owner.rule({ kind: "resume", force: false });
  await arena.advance(RESUME);
  expect(owner.match!.pause).toBeNull();
});

test("裁判在抽题时入座，返回的题不能再以裁判身份开出", async () => {
  const cup = await openCup(setup());
  const { owner } = cup;
  await enter(cup);
  await fill(owner);
  const pick = deferred<ReturnType<typeof tournamentCharacter>>();
  arena.data.chooseRandomCharacter = () => pick.promise;
  const pending = owner.startCode();
  await settle();
  await seat(owner, 0, "clear");
  await seat(owner, 0, "sit");
  pick.resolve(tournamentCharacter(101));
  expect(await pending).toBe("FORBIDDEN");
  expect(owner.match!.question).toBeNull();
});

test("自动开题、人齐倒数、平分加时与跨题作品锁沿用正式对局，练习视图隐藏账号编号", async () => {
  const cup = await openCup(setup(), {
    rules: withScoring(
      {
        win: { mode: "questions", count: 1 },
        overtime: { mode: "race", target: 1 },
        bans: { every: null, onOvertime: false, betweenGames: false },
      },
      { autoStart: true }
    ),
  });
  const { owner } = cup;
  const target = await enter(cup);
  const accountId = "practice-private-user-id";
  arena.accounts.set(accountId, { name: "测试选手" });
  const a = arena.web(accountId);
  const b = arena.web("乙");
  await a.enter(cup, target.matchId);
  await b.enter(cup, target.matchId);
  await seat(a, 0, "sit");
  expect(owner.match!.autoStartAt).toBeNull();
  arena.answers = [101, 201];
  await seat(b, 1, "sit");
  expect(owner.match!.autoStartAt).toBe(arena.now + AUTO);
  expect(JSON.stringify(owner.match)).not.toContain(accountId);
  expect(owner.match!.practice!.occupants[0]).toMatchObject({ label: "测试选手" });
  await arena.advance(AUTO);
  await a.guess(301, 401, 501);
  await b.guess(...MISS);
  expect(owner.match!.board.phase).toBe("overtime");
  await arena.advance(AUTO);
  expect(owner.number).toBe(2);
  await a.guess(302);
  expect(a.match!.question!.guesses[0]).toMatchObject({ banned: true, feedback: null });
  await a.guess(201);
  await b.guess(...MISS);
  expect(owner.match!.result).toMatchObject({ reason: "played", wins: [1, 0] });
});

test("同步暂停开放时练习房沿用非同步规则，模拟选手遵守暂停和次数，撤下后不再作答", async () => {
  const rolls = [0, 0.2, 0];
  const cup = await openCup(
    setup(() => rolls.shift() ?? 0.8),
    {
      rules: (rules) => ({ ...rules, settings: { ...rules.settings, syncMode: true } }),
    }
  );
  const { owner } = cup;
  const target = await enter(cup);
  const a = arena.web("甲");
  await a.enter(cup, target.matchId);
  await seat(a, 0, "sit");
  await seat(owner, 1, "bot");
  arena.data.getSubjectCharacters = async () => [tournamentCharacter(102)];
  arena.answers = [101, ...MISS];
  await owner.start();
  expect(owner.match!.rules.settings.syncMode).toBe(false);
  await arena.advance(2_000);
  expect(owner.match!.question!.guesses).toHaveLength(1);
  expect(owner.match!.question!.guesses[0]).toMatchObject({
    franchise: true,
    character: { id: 102 },
  });
  a.disconnect();
  await arena.advance(GRACE);
  expect(owner.match!.pause).not.toBeNull();
  const back = arena.web("甲");
  await back.enter(cup, target.matchId);
  await owner.rule({ kind: "resume", force: false });
  await arena.advance(RESUME);
  await back.guess(301);
  await arena.advance(6_000);
  expect(owner.match!.question!.guesses).toHaveLength(3);
  await back.guess(401);
  await seat(owner, 1, "clear");
  await seat(owner, 1, "sit");
  await arena.advance(8_000);
  expect(owner.match!.question!.guesses).toHaveLength(2);
  expect(owner.match!.duties).toEqual(["player"]);
  await owner.guess(501);
  await back.guess(601);
  expect(owner.match!.question!.outcomes.map(({ kind }) => kind)).toEqual(["miss", "franchise"]);
});
