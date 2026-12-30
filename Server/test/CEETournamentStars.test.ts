import { afterEach, describe, expect, test } from "bun:test";
import { changeCEETournamentMember } from "../src/domain/tournament/CEETournamentRoster";
import {
  ceeTournamentStarRulesOf,
  changeCEETournamentStars,
  settleCEETournamentStars,
} from "../src/domain/tournament/CEETournamentStars";
import {
  blankCEETournamentStats,
  pickCEETournamentStars,
  type CEETournamentMatchStats,
  type CEETournamentStarRules,
  type CEETournamentStatLine,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  QUICK,
  withScoring,
  type ArenaClient,
} from "./support/CEETournamentArena";
import { Booth, TEAMS } from "./support/CEETournamentBooth";
import {
  chronicleRecord,
  TOURNAMENT_NOW as NOW,
  tournamentWithTeams,
} from "./support/CEETournamentRecords";
import { seedsOf, stageOf } from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const DATA: CEETournamentStarRules = { MVP: { by: "data" }, EVP: { by: "data" } };
const host = (...memberIds: string[]) => ({ by: "host" as const, memberIds });
/** 每题的五项表现都是 `level` 的一行，参赛方是编号里横线前面的那一段。 */
const line = (memberId: string, level: number, questions = 20): CEETournamentStatLine => {
  const total = level * questions;
  return {
    ...blankCEETournamentStats(),
    memberId,
    entrantId: memberId.split("-")[0]!,
    rating: 1,
    questions,
    parts: { hits: total, swing: total, speed: total, push: total, helped: total },
  };
};
const matchOf = (...lines: CEETournamentStatLine[]): CEETournamentMatchStats => ({
  matchId: "m",
  questions: 20,
  lines,
  games: [],
});
/** 从第一名排起，写在一起的并列。 */
const boardOf = (...batches: string[][]) => {
  let from = 1;
  return {
    rows: batches.flatMap((batch) => {
      const rows = batch.map((entrantId) => ({ entrantId, from }));
      from += batch.length;
      return rows;
    }),
  };
};
const named = (stars: readonly { title: string; memberId: string }[]) =>
  stars.map(({ title, memberId }) => `${title} ${memberId}`);

describe("系统按数据评", () => {
  /** 八队单败：a 夺冠，b 亚军，c、d 止步四强，其余第一场就出局。 */
  const knockout = [boardOf(["a"], ["b"], ["c", "d"], ["e", "f", "g", "h"])];
  const pick = (rules: CEETournamentStarRules, ...lines: CEETournamentStatLine[]) =>
    pickCEETournamentStars(rules, [matchOf(...lines)], knockout);
  const FIELD = [
    line("a-1", 1.2),
    line("a-2", 0.5),
    line("b-1", 1.4),
    line("c-1", 1.8),
    line("d-1", 1.02),
    line("e-1", 2.2),
    line("f-1", 0.4),
    line("g-1", 0.3),
    line("h-1", 0.2),
  ];

  test("MVP 从冠亚军里取 Rating 最高的，EVP 从名次在前一半的里取打得好的，按 Rating 排", () => {
    // e-1 是全场最高，但第一场就出局；d-1 进了四强，Rating 没到「打得好」那道线。
    expect(named(pick(DATA, ...FIELD))).toEqual(["MVP b-1", "EVP c-1", "EVP a-1"]);
    expect(pick(DATA, ...FIELD).every(({ by }) => by === "data")).toBe(true);
  });

  test("EVP 最多五位", () => {
    const squad = ["1", "2", "3", "4", "5", "6", "7"].map((id) => line(`a-${id}`, 2));
    const rest = ["e", "f", "g", "h"].map((id) => line(`${id}-1`, 0.1));
    expect(named(pick(DATA, ...squad, ...rest)).map((name) => name.split(" ")[0])).toEqual([
      "MVP",
      ...Array<string>(5).fill("EVP"),
    ]);
  });

  test("题数没到选手榜门槛的不评；冠亚军都没到时，从到了的人里取", () => {
    const brief = [line("a-1", 3, 4), line("b-1", 3, 4), line("c-1", 1.3), line("e-1", 0.7)];
    expect(named(pick(DATA, ...brief))).toEqual(["MVP c-1"]);
    expect(pickCEETournamentStars(DATA, [], knockout)).toEqual([]);
  });

  test("同时打几条赛程的，有一条打到冠亚军就算", () => {
    const solo = boardOf(["e"], ["a"], ["b", "c"]);
    expect(named(pickCEETournamentStars(DATA, [matchOf(...FIELD)], [...knockout, solo]))[0]).toBe(
      "MVP e-1"
    );
  });

  test("一个奖项由主办方颁，另一个照旧按数据评；同一个人只拿一个，MVP 优先", () => {
    expect(named(pick({ MVP: host("c-1"), EVP: { by: "data" } }, ...FIELD))).toEqual([
      "MVP c-1",
      "EVP b-1",
      "EVP a-1",
    ]);
    const given = pick({ MVP: { by: "data" }, EVP: host("h-1", "b-1") }, ...FIELD);
    expect(named(given)).toEqual(["MVP b-1", "EVP h-1"]);
    expect(given.map(({ by }) => by)).toEqual(["data", "host"]);
    expect(pick({ MVP: { by: "none" }, EVP: { by: "none" } }, ...FIELD)).toEqual([]);
  });
});

describe("公布", () => {
  const FINAL = [stageOf("b", "single", [seedsOf(TEAMS)])];
  const STATS = [
    matchOf(line("team1-1", 1.1), line("team1-2", 0.9), line("team2-1", 1.3), line("team3-1", 0.7)),
  ];
  const cup = () => {
    const booth = new Booth(tournamentWithTeams(4, 2));
    booth.stages(...FINAL);
    return booth;
  };
  const settle = (booth: Booth, now = NOW) =>
    named(settleCEETournamentStars(booth.record, STATS, now));

  test("打完才公布，附上各人在整个赛事里的数据；没定过怎么评就两样都按数据评", () => {
    const booth = cup();
    expect(settle(booth)).toEqual([]);
    booth.playStage("b");
    const [mvp, evp] = settleCEETournamentStars(booth.record, STATS, NOW);
    expect(mvp).toMatchObject({ title: "MVP", memberId: "team2-1", total: { matches: 1 } });
    expect(mvp!.total!.rating).toBeGreaterThan(evp!.total!.rating);
    expect(evp).toMatchObject({ title: "EVP", memberId: "team1-1" });
  });

  test("时间到了名次却没全部决出的，只公布主办方颁的", () => {
    const booth = cup();
    const over = booth.record.info.endAt;
    expect(settle(booth, over)).toEqual([]);
    booth.change((record) =>
      changeCEETournamentStars(record, record.revision, { ...DATA, MVP: host("team4-2") })
    );
    expect(settle(booth, over - 1)).toEqual([]);
    expect(settle(booth, over)).toEqual(["MVP team4-2"]);
    expect(settleCEETournamentStars(booth.record, STATS, over)[0]!.total).toBeNull();
  });

  test("名次未定时预览的 MVP 不排除主办方颁的 EVP，名次决出后才以 MVP 为先", () => {
    const booth = cup();
    const over = booth.record.info.endAt;
    booth.change((record) =>
      changeCEETournamentStars(record, record.revision, {
        ...DATA,
        EVP: host("team2-1", "team4-2"),
      })
    );
    expect(settle(booth, over - 1)).toEqual([]);
    expect(settle(booth, over)).toEqual(["EVP team2-1", "EVP team4-2"]);
    booth.playStage("b");
    expect(settle(booth, over)).toEqual(["MVP team2-1", "EVP team4-2"]);
  });

  test("往届记录的奖项写在记录里，不另外评", () => {
    expect(settleCEETournamentStars(chronicleRecord(), STATS, NOW)).toEqual([]);
  });
});

describe("颁发", () => {
  const change = (stars: CEETournamentStarRules, record = tournamentWithTeams(2, 2)) =>
    changeCEETournamentStars(record, record.revision, stars);

  test("只能颁给本赛事的选手，同一个人不能兼得，照旧要对得上版本", () => {
    const record = tournamentWithTeams(2, 2);
    const stars = { MVP: host("team1-1"), EVP: host("team1-2", "team2-1") };
    expect(ceeTournamentStarRulesOf(record)).toEqual(DATA);
    expect(ceeTournamentStarRulesOf(change(stars, record))).toEqual(stars);
    expect(codeOf(() => change({ ...stars, MVP: host("nobody") }))).toBe("INVALID_STARS");
    expect(codeOf(() => change({ ...stars, MVP: host("team1-2") }))).toBe("INVALID_STARS");
    expect(codeOf(() => changeCEETournamentStars(record, record.revision + 1, stars))).toBe(
      "TOURNAMENT_CHANGED"
    );
  });

  test("提前挑好的人后来不是选手了，就不再算他", () => {
    const record = change({ MVP: host("team1-1"), EVP: host("team1-2", "team2-1") });
    const gone = changeCEETournamentMember(
      record,
      { memberId: "team1-1", label: "裁判", staff: ["referee"], player: "none", teamId: null },
      null
    );
    expect(ceeTournamentStarRulesOf(gone)).toEqual({
      MVP: host(),
      EVP: host("team1-2", "team2-1"),
    });
  });
});

describe("从开赛到颁奖", () => {
  let arena: CEETournamentArena;
  afterEach(() => arena.finish());

  test("赛程打完，看得到赛况的人当场看到；怎么评只有主办方看得到、改得了，重开之后还在", async () => {
    arena = new CEETournamentArena();
    const cup = await openCup(arena, {
      rules: withScoring(QUICK),
      info: { visibility: "members" },
    });
    await openMatch(cup);
    const [first, second] = [cup.memberId("选手1之1"), cup.memberId("选手2之1")];
    const [a, b] = cup.teams.map(([player]) => player!) as [ArenaClient, ArenaClient];
    const target = { tournamentId: cup.id };
    const fan = arena.client("观众");
    await fan.send("cee.tournament.open", target);
    for (const answer of [101, 201]) {
      arena.answers = [answer];
      await cup.owner.start();
      await b.guess(...MISS);
      await a.guess(answer);
    }
    await a.send("cee.tournament.open", target);
    expect(a.tournament!.stars).toMatchObject([
      { title: "MVP", memberId: first, by: "data", total: { matches: 1 } },
    ]);
    expect(a.tournament!.starRules).toBeNull();
    expect(fan.tournament).toMatchObject({ stars: [], starRules: null });
    expect(cup.owner.tournament!.starRules).toEqual(DATA);

    const { revision } = cup.owner.tournament!;
    const stars = { MVP: host(second), EVP: { by: "none" as const } };
    const award = { ...target, revision, stars };
    expect(await a.code("cee.tournament.stars", award)).toBe("FORBIDDEN");
    await cup.owner.send("cee.tournament.stars", award);
    expect(a.tournament!.stars).toMatchObject([{ title: "MVP", memberId: second, by: "host" }]);

    await arena.restart("crash");
    const owner = arena.client(cup.owner.userId);
    await owner.send("cee.tournament.open", target);
    expect(owner.tournament!.starRules).toEqual(stars);
  });
});
