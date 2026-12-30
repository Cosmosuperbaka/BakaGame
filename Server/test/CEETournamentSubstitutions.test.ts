import { afterEach, expect, test } from "bun:test";
import { ceeTournamentCardOf } from "../src/application/tournament/CEETournamentListing";
import type { CEETournamentRecord } from "../src/domain/tournament/CEETournamentRecord";
import { ceeTournamentSubstitutionStandings } from "../src/domain/tournament/CEETournamentSubstitutions";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "../src/shared/CEETournament";
import { HOUR, nodeContest, TOURNAMENT_NOW } from "./support/CEETournamentRecords";
import { seedsOf, stageOf } from "./support/CEETournamentSimulator";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  withScoring,
  ORGANIZER,
  type ArenaClient,
  type ArenaCup,
} from "./support/CEETournamentArena";

let arena: CEETournamentArena;
const setup = () => (arena = new CEETournamentArena());
afterEach(() => arena.finish());
const single = withScoring({ win: { mode: "questions", count: 1 } });
const command = "cee.tournament.substitute";
const reserve = (label = "小蓝") => ({ qqNumber: arena.qqOf("reserve-" + label), label });
function saved(cup: ArenaCup) {
  return (JSON.parse(arena.disk.rows.get(cup.id)!) as { record: CEETournamentRecord }).record;
}
async function win(cup: ArenaCup, winner: ArenaClient, loser: ArenaClient, answer: number) {
  const { betweenGames, game } = cup.owner.match!.board;
  if (betweenGames) await cup.owner.rule({ kind: "nextGame", game: game + 1 });
  arena.answers = [answer];
  await cup.owner.start();
  await loser.guess(...MISS);
  await winner.guess(answer);
}

test("未报名的账号在准备时换入，只有实际出场者能猜和看队聊，赛毕仍保留双方快照", async () => {
  const cup = await openCup(setup(), {
    players: 2,
    rules: single,
    info: { visibility: "members" },
  });
  const { owner, teams, id: tournamentId } = cup;
  const matchId = await openMatch(cup);
  const original = teams[0]![0]!,
    mate = teams[0]![1]!,
    opponent = teams[1]![0]!;
  const originalId = original.match!.seatId!;
  const target = { tournamentId, matchId, originalId };
  const replacement = reserve();
  const sub = arena.client("reserve-小蓝");
  await sub.send("cee.tournament.open", { tournamentId });
  expect(sub.tournament!.open).toBe(false);
  expect(await mate.code(command, { ...target, replacement })).toBe("FORBIDDEN");
  expect(owner.match!.actions.substitute).toBe(true);
  await owner.send(command, { ...target, replacement });
  const memberId = cup.memberId("小蓝");
  expect(sub.self!.duties).toEqual(["substitute"]);
  expect(sub.tournament!.open).toBe(true);
  expect(sub.tournament!.players).toHaveLength(4);
  expect(sub.tournament!.matches[0]!.substitutions).toEqual([
    {
      originalId,
      originalLabel: "选手1之1",
      memberId,
      label: "小蓝",
      entrantId: cup.entrantIds[0]!,
    },
  ]);
  await sub.enter(cup, matchId);
  expect(sub.match!.seatId).toBe(memberId);
  expect(original.match!.seatId).toBeNull();
  expect(sub.match!.seats[0]).toMatchObject({
    id: memberId,
    label: "小蓝",
    online: true,
    original: { id: originalId, label: "选手1之1" },
  });
  arena.answers = [101];
  await owner.start();
  expect(owner.match!.actions.substitute).toBeUndefined();
  expect(await owner.code(command, { ...target, replacement: null })).toBe("MATCH_STARTED");
  expect(await original.guessCode(101)).toBe("FORBIDDEN");
  await sub.send("cee.tournament.chat", { matchId, channel: "team", text: "只给队友" });
  expect(mate.match!.chat.messages.at(-1)?.text).toBe("只给队友");
  for (const outsider of [original, opponent])
    expect(outsider.frames.join("")).not.toContain("只给队友");
  await opponent.guess(...MISS);
  await sub.guess(101);
  expect(owner.tournament!.phase).toBe("finished");
  expect(owner.tournament!.substitutions![0]).toMatchObject({
    games: 1,
    totalGames: 1,
    tookOver: true,
  });
  expect(owner.tournament!.players[0]!.successor).toEqual({ id: memberId, label: "小蓝" });
  expect(owner.match!.stats!.lines.map(([id]) => id)).toContain(memberId);
  expect(owner.match!.stats!.lines.map(([id]) => id)).not.toContain(originalId);
  for (const id of [memberId, originalId])
    expect(await owner.code("cee.tournament.memberRemove", { tournamentId, memberId: id })).toBe(
      "TOURNAMENT_MEMBER_SEATED"
    );
  expect(mate.frames.join("")).not.toContain(sub.userId!);
  expect(mate.frames.join("")).not.toContain('"' + replacement.qqNumber + '"');
  await arena.restart();
  const back = arena.client(sub.userId);
  await back.send("cee.tournament.open", { tournamentId });
  await back.enter(cup, matchId);
  expect(back.match!.seats[0]!.original!.id).toBe(originalId);
  expect(back.tournament!.substitutions![0]!.tookOver).toBe(true);
  expect(ceeTournamentCardOf(saved(cup), arena.now).tracks[0]!.finishers[0]!.members).toEqual([
    "小蓝",
    "选手1之2",
  ]);
});

test("提前安排、替换和撤销不影响报名；临时账号不遗留权限，正式成员保留原职", async () => {
  const cup = await openCup(setup(), { directors: 1, info: { visibility: "members" } });
  const { owner, id: tournamentId } = cup;
  const matchId = await openMatch(cup, { draft: { startAt: arena.now + 30_000 } });
  const originalId = cup.memberId("选手1之1");
  const target = { tournamentId, matchId, originalId };
  const director = cup.directors[0]!;
  await director.enter(cup, matchId);
  await owner.send(command, { ...target, replacement: { memberId: cup.memberId("导播1") } });
  expect(director.match!.duties).toEqual(["player"]);
  expect(director.match!.actions.xray).toBe(false);
  await owner.send(command, { ...target, replacement: reserve() });
  expect(director.match!.duties).toContain("director");
  const sub = arena.client("reserve-小蓝");
  await sub.send("cee.tournament.open", { tournamentId });
  await sub.enter(cup, matchId);
  expect(sub.self!.duties).toEqual(["substitute"]);
  await owner.send(command, { ...target, replacement: null });
  expect(sub.tournament!.open).toBe(false);
  expect(sub.match).toBeNull();
  expect(owner.tournament!.members.some(({ label }) => label === "小蓝")).toBe(false);
  expect(owner.tournament!.substitutions).toBeUndefined();
  expect(cup.teams[0]![0]!.match!.seatId).toBe(originalId);
  await owner.send(command, { ...target, replacement: reserve() });
  await owner.send("cee.tournament.matchRemove", { tournamentId, matchId });
  expect(owner.tournament!.members.some(({ label }) => label === "小蓝")).toBe(false);
});

test("不允许未注册、封禁、重名、占两席、待赛名单改绑或冒充原选手", async () => {
  const cup = await openCup(setup());
  const { owner, id: tournamentId } = cup;
  const matchId = await openMatch(cup);
  const originalId = cup.memberId("选手1之1"),
    other = cup.memberId("选手2之1");
  const target = { tournamentId, matchId, originalId };
  const replacement = reserve();
  arena.unregistered.add(replacement.qqNumber);
  expect(await owner.code(command, { ...target, replacement })).toBe("MEMBER_NOT_FOUND");
  arena.unregistered.clear();
  arena.banned.add("reserve-小蓝");
  expect(await owner.code(command, { ...target, replacement })).toBe("MEMBER_NOT_FOUND");
  arena.banned.clear();
  expect(await owner.code(command, { ...target, replacement: reserve("选手2之1") })).toBe(
    "NAME_TAKEN"
  );
  for (const memberId of [originalId, other]) {
    expect(await owner.code(command, { ...target, replacement: { memberId } })).toBe(
      "INVALID_LINEUP"
    );
  }
  expect(await owner.code(command, { ...target, originalId: "absent", replacement })).toBe(
    "INVALID_LINEUP"
  );
  expect(owner.tournament!.members.some(({ label }) => label === "小蓝")).toBe(false);
  await owner.send(command, { ...target, replacement });
  expect(await owner.code(command, { ...target, originalId: other, replacement })).toBe(
    "INVALID_LINEUP"
  );
  const memberId = cup.memberId("小蓝");
  expect(await owner.code("cee.tournament.memberRemove", { tournamentId, memberId })).toBe(
    "TOURNAMENT_MEMBER_SEATED"
  );
  expect(
    await owner.code("cee.tournament.member", {
      tournamentId,
      memberId,
      label: "小红",
      qqNumber: arena.qqOf("alternate"),
      staff: [],
      player: "none",
      teamId: null,
    })
  ).toBe("TOURNAMENT_MEMBER_SEATED");
  expect(
    await owner.code("cee.tournament.matchUpdate", {
      tournamentId,
      matchId,
      match: {
        ...owner.tournament!.matches[0]!.draft!,
        contest: {
          mode: "node",
          nodeId: owner.tournament!.matches[0]!.nodeId!,
          memberIds: [other],
        },
      },
    })
  ).toBe("INVALID_LINEUP");
  expect(owner.match!.seats[0]!.id).toBe(memberId);
});

for (const bestOf of [1, 3] as const) {
  test(`个人赛半决赛替补打 BO${bestOf}，决赛原选手打 BO1：只在整届结束按小局严格过半接替`, async () => {
    const cup = await openCup(setup(), {
      teams: 4,
      unit: "solo",
      info: { endAt: TOURNAMENT_NOW + 2 * HOUR },
      rules: (rules) => ({ ...single(rules), settings: { ...rules.settings, timeLimit: 0 } }),
    });
    const { owner, id: tournamentId } = cup;
    const first = await openMatch(cup, { draft: { bestOf } });
    const [originalId, other] = owner.match!.entrants.map(({ id }) => id) as [string, string];
    const player = (id: string) => cup.teams[cup.entrantIds.indexOf(id)]![0]!;
    const sub = arena.client("reserve-小蓝");
    await owner.send(command, { tournamentId, matchId: first, originalId, replacement: reserve() });
    await sub.enter(cup, first);
    await win(cup, sub, player(other), 101);
    expect(owner.tournament!.substitutions![0]).toMatchObject({
      games: 1,
      totalGames: 1,
      tookOver: null,
    });
    if (bestOf === 3) await win(cup, sub, player(other), 201);
    expect(owner.match!.result!.ranking[0]).toEqual([originalId]);
    expect(owner.tournament!.phase).toBe("running");
    expect(owner.tournament!.substitutions![0]!.tookOver).toBeNull();
    const second = await openMatch(cup);
    const ranking = owner.match!.entrants.map(({ id }) => [id]);
    await owner.send("cee.tournament.matchAward", {
      tournamentId,
      matchId: second,
      ranking,
      note: "另一场弃赛",
    });
    const final = await openMatch(cup);
    await sub.enter(cup, final);
    expect(sub.match!.seatId).toBeNull();
    expect(player(originalId).match!.seatId).toBe(originalId);
    arena.answers = [301];
    await owner.start();
    if (bestOf === 1) {
      // 赛事已经归档，决赛却还在允许答题的收尾期。这时 1/1 不能先接替，答完才变成 1/2。
      await arena.advance(2 * HOUR);
      await arena.housekeep();
      expect(owner.tournament!.phase).toBe("finished");
      expect(owner.match!.phase).toBe("draining");
      expect(owner.tournament!.substitutions![0]!.tookOver).toBeNull();
      expect(owner.tournament!.players.find((p) => p.id === originalId)?.successor).toBeUndefined();
      // 若一直没答完，到收尾截止时应以实际完成的 1/1 结算。
      const record = saved(cup);
      expect(
        ceeTournamentSubstitutionStandings(record, arena.now + LIMITS.drainMs - 1)[0]!.tookOver
      ).toBeNull();
      expect(
        ceeTournamentSubstitutionStandings(record, arena.now + LIMITS.drainMs)[0]!.tookOver
      ).toBe(true);
    }
    await player(ranking[0]![0]!).guess(...MISS);
    await player(originalId).guess(301);
    expect(owner.tournament!.phase).toBe("finished");
    const won = bestOf === 3 ? 2 : 1;
    expect(owner.tournament!.substitutions![0]).toMatchObject({
      games: won,
      totalGames: won + 1,
      tookOver: bestOf === 3,
    });
    const original = owner.tournament!.players.find(({ id }) => id === originalId)!;
    expect(original.successor?.label).toBe(bestOf === 3 ? "小蓝" : undefined);
    await arena.restart();
    const record = saved(cup);
    expect(ceeTournamentCardOf(record, arena.now).tracks[0]!.finishers[0]!.name).toBe(
      bestOf === 3 ? "小蓝" : original.label
    );
    expect(ceeTournamentSubstitutionStandings(record, arena.now)).toEqual(
      owner.tournament!.substitutions!
    );
    const viewer = arena.client(ORGANIZER);
    await viewer.enter(cup, first);
    expect(viewer.match!.seats[0]!.label).toBe("小蓝");
    expect(viewer.match!.seats[0]!.original?.label).toBe(original.label);
  });
}

test("两条独立赛程先后结束，另一条收尾超时后往届大厅也按整届最终归属列队员", async () => {
  const endAt = TOURNAMENT_NOW + HOUR;
  const cup = await openCup(setup(), {
    teams: 4,
    info: { endAt },
    rules: (rules) => ({ ...single(rules), settings: { ...rules.settings, timeLimit: 0 } }),
    stages: (ids) => [
      stageOf("a", "single", [seedsOf(ids.slice(0, 2))], { bestOf: 1, finalBestOf: 1 }),
      stageOf("b", "single", [seedsOf(ids.slice(2))], { bestOf: 1, finalBestOf: 1 }),
    ],
  });
  const { owner, id: tournamentId } = cup;
  const first = await openMatch(cup, { contest: nodeContest("a-u1-0"), draft: { endAt } });
  const originalId = cup.memberId("选手1之1");
  await owner.send(command, { tournamentId, matchId: first, originalId, replacement: reserve() });
  const sub = arena.client("reserve-小蓝");
  await sub.enter(cup, first);
  await win(cup, sub, cup.teams[1]![0]!, 101);
  await openMatch(cup, { contest: nodeContest("b-u1-0"), draft: { endAt } });
  await owner.start();
  await arena.advance(HOUR);
  await arena.housekeep();
  const champion = async (watch: ArenaClient) => {
    const page = await watch.send("cee.tournament.archive", { official: false, before: null });
    expect(page.tournaments[0]).not.toHaveProperty("afterDrain");
    return page.tournaments.find((entry) => entry.id === tournamentId)?.tracks[0]?.finishers[0]
      ?.members;
  };
  expect(owner.match!.phase).toBe("draining");
  expect(await champion(owner)).toEqual(["选手1之1"]);
  await arena.advance(LIMITS.drainMs);
  await arena.housekeep();
  expect(owner.tournament!.substitutions![0]!.tookOver).toBe(true);
  expect(await champion(owner)).toEqual(["小蓝"]);
  await arena.restart();
  expect(await champion(arena.client(ORGANIZER))).toEqual(["小蓝"]);
});

test("跨场再指派同一人沿用身份，改派后两个替补各打一半不合并", async () => {
  const cup = await openCup(setup(), { teams: 4, rules: single });
  const { owner, id: tournamentId } = cup;
  const matchId = await openMatch(cup);
  const originalId = owner.match!.seats[0]!.id;
  const player = (id: string) => cup.teams[cup.entrantIds.indexOf(id)]![0]!;
  const first = arena.client("reserve-小蓝"),
    second = arena.client("reserve-小红");
  await owner.send(command, { tournamentId, matchId, originalId, replacement: reserve() });
  await first.enter(cup, matchId);
  await win(cup, first, player(owner.match!.entrants[1]!.id), 101);
  const otherMatch = await openMatch(cup);
  const ranking = owner.match!.entrants.map(({ id }) => [id]);
  await owner.send("cee.tournament.matchAward", {
    tournamentId,
    matchId: otherMatch,
    ranking,
    note: "弃赛",
  });
  const final = await openMatch(cup);
  const target = { tournamentId, matchId: final, originalId };
  await owner.send(command, { ...target, replacement: reserve() });
  expect(owner.tournament!.substitutions).toHaveLength(1);
  expect(owner.tournament!.matches.at(-1)!.substitutions![0]!.memberId).toBe(first.match!.seatId!);
  await owner.send(command, { ...target, replacement: reserve("小红") });
  await second.enter(cup, final);
  await win(cup, second, player(ranking[0]![0]!), 201);
  expect(owner.tournament!.substitutions).toMatchObject([
    { label: "小蓝", games: 1, totalGames: 2, tookOver: false },
    { label: "小红", games: 1, totalGames: 2, tookOver: false },
  ]);
  expect(owner.tournament!.players.some(({ successor }) => successor)).toBe(false);
});

test("未开题就裁定不产生接替，表演赛也不参与统计", async () => {
  const cup = await openCup(setup(), { rules: single });
  const { owner, id: tournamentId } = cup;
  const originalId = cup.memberId("选手1之1");
  const exhibition = await openMatch(cup, {
    contest: {
      mode: "exhibition",
      stageId: null,
      sides: [
        { name: "一方", memberIds: [originalId] },
        { name: "二方", memberIds: [cup.memberId("选手2之1")] },
      ],
    },
  });
  const replacement = reserve();
  await owner.send(command, { tournamentId, matchId: exhibition, originalId, replacement });
  const sub = arena.client("reserve-小蓝");
  await sub.enter(cup, exhibition);
  await win(cup, sub, cup.teams[1]![0]!, 101);
  expect(owner.tournament!.substitutions).toBeUndefined();
  const matchId = await openMatch(cup);
  await owner.send(command, { tournamentId, matchId, originalId, replacement });
  await owner.send("cee.tournament.matchAward", {
    tournamentId,
    matchId,
    ranking: cup.entrantIds.map((id) => [id]),
    note: "赛前弃权",
  });
  expect(owner.tournament!.phase).toBe("finished");
  expect(owner.tournament!.substitutions![0]).toMatchObject({
    games: 0,
    totalGames: 0,
    tookOver: false,
  });
});

test("打完一局后第二局打到一半裁定，改判和进程恢复都不多算一局", async () => {
  const cup = await openCup(setup(), {
    rules: withScoring({ win: { mode: "questions", count: 2 } }),
  });
  const { id: tournamentId, owner } = cup;
  const matchId = await openMatch(cup, { draft: { bestOf: 3 } });
  await owner.send(command, {
    tournamentId,
    matchId,
    originalId: cup.memberId("选手1之1"),
    replacement: reserve(),
  });
  const sub = arena.client("reserve-小蓝");
  await sub.enter(cup, matchId);
  const other = cup.teams[1]![0]!;
  for (const answer of [101, 201, 301]) await win(cup, sub, other, answer);
  const award = (ids: string[]) =>
    owner.send("cee.tournament.matchAward", {
      tournamentId,
      matchId,
      ranking: ids.map((id) => [id]),
      note: "暂停后弃赛",
    });
  await award(cup.entrantIds);
  expect(owner.match!.result!.games).toHaveLength(2);
  await award([...cup.entrantIds].reverse());
  expect(owner.tournament!.substitutions![0]).toMatchObject({
    games: 1,
    totalGames: 1,
    tookOver: true,
  });
  await arena.advance(0);
  await arena.restart("crash");
  expect(ceeTournamentSubstitutionStandings(saved(cup), arena.now)[0]).toMatchObject({
    games: 1,
    totalGames: 1,
    tookOver: true,
  });
});

test("临时替补生效时收回押对手赢和夺冠的旧注，按他所代表的席位限制", async () => {
  const cup = await openCup(setup(), { unit: "solo" });
  const { owner, id: tournamentId } = cup;
  const matchId = await openMatch(cup);
  await owner.send("cee.tournament.predictionCreate", {
    tournamentId,
    specs: [
      { kind: "winner", matchId },
      { kind: "champion", stageId: "a" },
    ],
  });
  const sub = arena.client("reserve-小蓝");
  await sub.send("cee.tournament.open", { tournamentId });
  await sub.send("cee.tournament.panel", { panel: "predictions" });
  const bets = sub.predictions!.predictions.map(({ id: predictionId }) => ({
    tournamentId,
    predictionId,
    option: cup.entrantIds[1]!,
    stake: 100,
  }));
  for (const bet of bets) await sub.send("cee.tournament.bet", bet);
  await owner.send(command, {
    tournamentId,
    matchId,
    originalId: cup.entrantIds[0]!,
    replacement: reserve(),
  });
  await arena.advance(1000);
  expect(sub.wallet).toMatchObject({ balance: 1000, bets: [] });
  expect(bets).toHaveLength(2);
  for (const bet of bets) expect(await sub.code("cee.tournament.bet", bet)).toBe("BET_NOT_ALLOWED");
});
