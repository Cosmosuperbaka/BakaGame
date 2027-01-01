// 整个赛制锁定之后才能抽签、排对阵与安排对局；定下来的赛程只有站点管理员能强行改。全程走真实命令。
import { afterEach, describe, expect, test } from "bun:test";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  ORGANIZER,
  QUICK,
  SITE_ADMIN,
  withScoring,
  type ArenaClient,
  type ArenaCup,
  type ArenaCupOptions,
} from "./support/CEETournamentArena";
import { ANY_CREW, HOUR, matchDraft, nodeContest } from "./support/CEETournamentRecords";
import { ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";
import type { AppError } from "../src/domain/Errors";
import type { CEETournamentStage } from "../src/shared/CEETournament";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});
const U1 = { stageId: "a", round: "u1" };

/** 四队单败，首轮的对阵由 `pairing` 决定。 */
const paired = (pairing: CEETournamentStage["pairing"], options: ArenaCupOptions = {}) => {
  arena = new CEETournamentArena();
  return openCup(arena, {
    teams: 4,
    rules: withScoring(QUICK),
    stages: (ids) => [
      stageOf("a", "single", [seedsOf(ids)], { bestOf: 1, finalBestOf: 1 }, { pairing }),
    ],
    ...options,
  });
};
const stageIn = (client: ArenaClient) => client.tournament!.stages[0]!;
const openingOf = (client: ArenaClient) =>
  stageIn(client)
    .nodes.slice(0, 2)
    .map((node) => node.slots.map((slot) => slot.entrantId));
/** 开下一题；第几题答案就是几百零一。 */
const begin = (owner: ArenaClient) => {
  arena.answers = [101 + 100 * owner.number];
  return owner.start();
};
/** 让对局里的头一方两题拿下这一场；已经开出来的那一题接着答。 */
async function sweep(cup: ArenaCup) {
  const [winner, loser] = cup.owner.match!.entrants.map(
    ({ id }) => cup.teams[cup.entrantIds.indexOf(id)]![0]!
  ) as [ArenaClient, ArenaClient];
  while (!cup.owner.match!.result) {
    if (cup.owner.match!.question?.phase !== "guessing") await begin(cup.owner);
    await loser.guess(...MISS);
    await winner.guess(1 + 100 * cup.owner.number);
  }
}
const visit = async (cup: ArenaCup, client: ArenaClient) => {
  await client.send("cee.tournament.open", { tournamentId: cup.id });
  return client;
};
const refusal = async (action: Promise<unknown>) => {
  const error = (await action.then(
    () => null,
    (cause: unknown) => cause
  )) as AppError | null;
  return error && { code: error.code, details: error.details };
};

describe("锁定赛制", () => {
  test("没锁定时抽签与安排对局都拦下；锁定后大家都看得到，赛制不能再改，重启后仍锁着", async () => {
    const cup = await paired("draw", { locked: false });
    const { owner } = cup;
    const fan = await visit(cup, arena.client("观众"));
    const target = { tournamentId: cup.id };
    const revision = () => ({ ...target, revision: owner.tournament!.revision });
    const lock = (client: ArenaClient, locked: boolean) =>
      client.code("cee.tournament.lock", { ...revision(), locked });
    expect(fan.tournament!.locked).toBe(false);
    expect(await owner.code("cee.tournament.drawNow", { ...target, ...U1 })).toBe(
      "TOURNAMENT_UNLOCKED"
    );
    expect(await lock(cup.teams[0]![0]!, true)).toBe("FORBIDDEN");
    expect(await lock(owner, true)).toBeNull();
    expect(fan.tournament!.locked).toBe(true);
    const { stages } = owner.tournament!;
    const plain = stageOf("a", "single", stages[0]!.entries, stages[0]!.format as never);
    expect(await owner.code("cee.tournament.stages", { ...revision(), stages: [plain] })).toBe(
      "TOURNAMENT_SCHEDULE_LOCKED"
    );
    // 解了锁就能改，再锁上接着抽。
    expect(await lock(owner, false)).toBeNull();
    expect(
      await owner.code("cee.tournament.stages", { ...revision(), stages: [plain] })
    ).toBeNull();
    expect(await lock(owner, true)).toBeNull();
    await arena.advance(0);
    await arena.restart();
    const again = await visit(cup, arena.client("观众"));
    expect(again.tournament!.locked).toBe(true);
    expect(stageIn(again).pairing).toBe("seeded");
  });
});

describe("预排场次", () => {
  test("等签时先约时间，重启后仍在，公开端没有名单和管理字段，最后一签揭晓时才生成正式比赛", async () => {
    const cup = await paired("draw", { directors: 1 });
    const { owner } = cup;
    const target = { tournamentId: cup.id };
    const nodeId = cup.nodes()[0]!.id;
    const fan = await visit(cup, arena.web());
    const draft = matchDraft(nodeContest(nodeId), { title: "首轮", startAt: arena.now + HOUR });
    const matches = [{ match: draft, crew: ANY_CREW }];
    expect(await fan.code("cee.tournament.matchCreate", { ...target, matches })).not.toBeNull();
    const {
      matchIds: [id],
    } = await owner.send("cee.tournament.matchCreate", { ...target, matches });
    const ref = { ...target, matchId: id! };
    expect(await owner.code("cee.tournament.matchOpen", ref)).toBe("MATCH_NOT_FOUND");
    expect(
      await owner.code("cee.tournament.lock", {
        ...target,
        revision: owner.tournament!.revision,
        locked: false,
      })
    ).toBe("TOURNAMENT_SCHEDULE_LOCKED");
    const crew = { ...ANY_CREW, directorIds: [cup.memberId("导播1")] };
    await owner.send("cee.tournament.matchCrew", { ...ref, crew });
    const updated = { ...draft, startAt: draft.startAt + 30_000 };
    await owner.send("cee.tournament.matchUpdate", { ...ref, match: updated });
    expect(stageIn(fan).nodes[0]).toMatchObject({
      matchId: null,
      plan: { title: "首轮", startAt: updated.startAt, draft: null, crew: null },
    });
    const spot = { ...target, ...U1 };
    await owner.send("cee.tournament.drawPlan", {
      ...spot,
      live: { reveal: "manual", at: arena.now + HOUR },
    });
    await arena.advance(0);
    await arena.restart();
    const again = await visit(cup, arena.client(ORGANIZER));
    expect(stageIn(again).nodes[0]!.plan).toMatchObject({ id, draft: updated, crew });
    await arena.advance(HOUR);
    for (let revealed = 0; revealed < 4; revealed++) {
      expect(again.tournament!.matches).toHaveLength(0);
      expect(openingOf(again).flat()).toEqual([null, null, null, null]);
      await again.send("cee.tournament.drawReveal", { ...spot, revealed });
    }
    const [actual] = again.tournament!.matches;
    expect(again.tournament!.matches).toHaveLength(1);
    expect(actual).toMatchObject({
      draft: updated,
      crew,
      nodeId,
      entrantIds: openingOf(again)[0],
      status: "waiting",
    });
    expect(actual!.id).not.toBe(id);
    expect(stageIn(again).nodes[0]!.plan).toBeUndefined();
    expect(await again.code("cee.tournament.matchRemove", ref)).toBe("MATCH_NOT_FOUND");
    await again.enter(cup, actual!.id);
    expect(again.match!.id).toBe(actual!.id);
  });

  test("批量混排回执按请求顺序，先排决赛再打两场半决赛会自动接上", async () => {
    const cup = await paired("seeded");
    const { owner } = cup;
    const [one, two, final] = cup.nodes();
    const target = { tournamentId: cup.id };
    const matches = [final!, one!, two!].map(({ id }) => ({
      match: matchDraft(nodeContest(id)),
      crew: ANY_CREW,
    }));
    const { matchIds } = await owner.send("cee.tournament.matchCreate", { ...target, matches });
    expect(matchIds).toEqual([
      cup.nodes()[2]!.plan!.id,
      ...owner.tournament!.matches.map((match) => match.id),
    ]);
    for (const id of matchIds.slice(1)) {
      for (const client of [owner, ...cup.teams.flat()]) await client.enter(cup, id);
      await sweep(cup);
    }
    const ready = cup.nodes()[2]!;
    expect(ready.plan).toBeUndefined();
    expect(ready.status).toBe("scheduled");
    const actual = owner.tournament!.matches.find((match) => match.id === ready.matchId)!;
    expect(actual.entrantIds).toEqual([cup.entrantIds[0], cup.entrantIds[1]]);
    expect(actual.startAt).toBe(matches[0]!.match.startAt);
    expect(actual.begun).toBe(false);
  });
});

describe("亲手排对阵", () => {
  test("人齐的一轮先给一份按种子排的草案；排好当场进对阵图，重启后不变", async () => {
    const cup = await paired("manual");
    const { owner, entrantIds } = cup;
    const [one, two, three, four] = entrantIds as [string, string, string, string];
    const fan = await visit(cup, arena.client("观众"));
    expect(stageIn(fan)).toMatchObject({
      manual: [
        {
          round: "u1",
          groups: [
            [one, four],
            [two, three],
          ],
          pools: [2],
          placed: false,
        },
      ],
      draws: [],
      drawable: [],
    });
    expect(openingOf(fan).flat()).toEqual([null, null, null, null]);
    const groups = [
      [three, one],
      [four, two],
    ];
    const place = (client: ArenaClient, next: string[][] | null) =>
      client.code("cee.tournament.drawPlace", { tournamentId: cup.id, ...U1, groups: next });
    expect(await place(cup.teams[0]![0]!, groups)).toBe("FORBIDDEN");
    expect(await place(owner, groups)).toBeNull();
    expect(openingOf(fan)).toEqual(groups);
    expect(stageIn(fan).manual[0]).toMatchObject({ groups, placed: true });
    await arena.advance(0);
    await arena.restart("crash");
    const again = await visit(cup, arena.client("观众"));
    expect(openingOf(again)).toEqual(groups);
    const host = await visit(cup, arena.client(owner.userId));
    expect(await place(host, null)).toBeNull();
    expect(openingOf(again).flat()).toEqual([null, null, null, null]);
  });
});

describe("站点管理员强行改动", () => {
  /** 抽好签，第一场打完、第二场答到一半。 */
  async function running() {
    const cup = await paired("draw");
    const { owner } = cup;
    await owner.send("cee.tournament.drawNow", { tournamentId: cup.id, ...U1 });
    const finished = await openMatch(cup);
    await sweep(cup);
    const playing = await openMatch(cup);
    await begin(owner);
    const site = await visit(cup, arena.client(SITE_ADMIN));
    return { cup, owner, site, finished, playing };
  }

  test("主办方作废不了抽过的签；站点管理员先看清会作废哪些，确认后才动", async () => {
    const { cup, owner, site, finished, playing } = await running();
    expect([owner.self!.admin, site.self!.admin]).toEqual([false, true]);
    const target = { tournamentId: cup.id, ...U1 };
    expect(await owner.code("cee.tournament.drawVoid", { ...target, force: true })).toBe(
      "FORBIDDEN"
    );
    expect(await refusal(site.send("cee.tournament.drawVoid", target))).toEqual({
      code: "FORCE_REQUIRED",
      details: { draws: [], matchIds: [finished, playing] },
    });
    expect(site.tournament!.matches).toHaveLength(2);

    const fan = arena.client("观众");
    await fan.enter(cup, playing);
    const reader = await visit(cup, arena.client("看数据的"));
    await reader.send("cee.tournament.panel", { panel: "stats" });
    expect(reader.stats!.matches).toHaveLength(1);
    await site.send("cee.tournament.drawVoid", { ...target, force: true });
    // 正在打的那一场没了：看着的人都请出去，到点的倒计时也不再响。
    expect([fan.match, owner.match]).toEqual([null, null]);
    expect(site.tournament!.matches).toEqual([]);
    expect(openingOf(site).flat()).toEqual([null, null, null, null]);
    expect(reader.stats!.matches).toEqual([]);
    await arena.advance(600_000);

    // 库里还留着那两场的日志与数据，重开之后不会又算进来；签可以重抽。
    await arena.restart();
    const again = await visit(cup, arena.client(owner.userId));
    await again.send("cee.tournament.panel", { panel: "stats" });
    expect(again.stats!.matches).toEqual([]);
    expect(await again.code("cee.tournament.drawNow", target)).toBeNull();
    expect(openingOf(again).flat()).not.toContain(null);
  });

  test("开打过的对局只有站点管理员删得掉；赛制锁着也能强行改", async () => {
    const { cup, owner, site, finished } = await running();
    const target = { tournamentId: cup.id, matchId: finished };
    expect(await owner.code("cee.tournament.matchRemove", { ...target, force: true })).toBe(
      "MATCH_STARTED"
    );
    expect(await site.code("cee.tournament.matchRemove", target)).toBe("FORCE_REQUIRED");
    expect(await site.code("cee.tournament.matchRemove", { ...target, force: true })).toBeNull();
    expect(owner.tournament!.matches).toHaveLength(1);
    const { revision, stages } = owner.tournament!;
    const seeded = stageOf("a", "single", stages[0]!.entries, stages[0]!.format as never);
    const extra = stageOf("b", "single", [ranksOf("a", 1, 2)], { finalBestOf: 1 });
    const change = { tournamentId: cup.id, revision, stages: [seeded, extra] };
    expect(await owner.code("cee.tournament.stages", { ...change, force: true })).toBe(
      "TOURNAMENT_SCHEDULE_LOCKED"
    );
    expect(await refusal(site.send("cee.tournament.stages", change))).toMatchObject({
      code: "FORCE_REQUIRED",
      details: { draws: [U1] },
    });
    expect(await site.code("cee.tournament.stages", { ...change, force: true })).toBeNull();
    expect(owner.tournament!.stages.map(({ pairing }) => pairing)).toEqual(["seeded", "seeded"]);
    expect(owner.tournament).toMatchObject({ locked: true, matches: [] });
    // 改完照样能接着安排。
    const [node] = stageIn(owner).nodes;
    const matches = [{ match: matchDraft(nodeContest(node!.id)), crew: ANY_CREW }];
    expect(
      await owner.code("cee.tournament.matchCreate", { tournamentId: cup.id, matches })
    ).toBeNull();
  });

  test("改判动到后面时，主办方先被拦下，站点管理员确认后照改", async () => {
    const { cup, owner, site, playing } = await running();
    await sweep(cup);
    const final = await openMatch(cup);
    await owner.start();
    const { result } = owner.tournament!.matches.find(({ id }) => id === playing)!;
    const award = {
      tournamentId: cup.id,
      matchId: playing,
      ranking: [...result!.ranking].reverse(),
      note: "赛后复核",
    };
    expect(await owner.code("cee.tournament.matchAward", { ...award, force: true })).toBe(
      "TOURNAMENT_SCHEDULE_LOCKED"
    );
    expect(await refusal(site.send("cee.tournament.matchAward", award))).toEqual({
      code: "FORCE_REQUIRED",
      details: { draws: [], matchIds: [final] },
    });
    expect(await site.code("cee.tournament.matchAward", { ...award, force: true })).toBeNull();
    expect(owner.match).toBeNull();
    expect(owner.tournament!.matches).toHaveLength(2);
    await arena.advance(600_000);
  });
});
