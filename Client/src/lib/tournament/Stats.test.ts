import { describe, expect, it } from "vitest";
import { panelScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import {
  bestLine,
  bestReasons,
  highlights,
  matchRows,
  metricOf,
  metricValue,
  playerMatches,
  playerRows,
  rankFloor,
  rankRows,
  ratingParts,
  metricTone,
  rivalRating,
  statLeaders,
  statMatches,
  teamRows,
} from "./Stats";

const { view } = tournamentScene("finished");
const matches = statMatches(view, panelScene("finished").stats!);
const rows = playerRows(matches, tournamentEntrants(view), view);

describe("选手与队伍的数据", () => {
  it("刚删掉的对局不再算进来，其余接得上所在的阶段", () => {
    const gone = matches[0]!.matchId;
    const left = statMatches(
      { ...view, matches: view.matches.filter(({ id }) => id !== gone) },
      panelScene("finished").stats!
    );
    expect(left.map(({ matchId }) => matchId)).toEqual(
      matches.map(({ matchId }) => matchId).filter((id) => id !== gone)
    );
    expect(matches.every(({ stage }) => stage !== null)).toBe(true);
  });

  it("一样多的并列同一名，下一名接着往后数", () => {
    const [a, b, c] = rows;
    const hits = (row: typeof a, count: number) => ({
      ...row!,
      stats: { ...row!.stats, hits: count },
    });
    const ranked = rankRows([hits(a, 3), hits(b, 9), hits(c, 9)], "hits");
    expect(ranked.map(({ rank, value }) => [rank, value])).toEqual([
      [1, 9],
      [1, 9],
      [3, 3],
    ]);
  });

  const played = (row: (typeof rows)[number], questions: number, rating: number) => ({
    ...row,
    rating,
    stats: { ...row.stats, questions },
  });

  it("平均数要打够题才排名次：不够的单独在后面，领跑的里也没有他", () => {
    const [a, b, c] = rows;
    const mixed = [played(a!, 20, 1.1), played(b!, 4, 1.9), played(c!, 5, 0.9)];
    expect(rankFloor(mixed, "rating")).toBe(5);
    expect(rankRows(mixed, "rating").map(({ row, rank }) => [row.id, rank])).toEqual([
      [a!.id, 1],
      [c!.id, 2],
      [b!.id, null],
    ]);
    const [leaders] = statLeaders(mixed, ["rating"], 3);
    expect(leaders!.top.map(({ row }) => row.id)).toEqual([a!.id, c!.id]);
  });

  it("并列第一的数全，列出来的仍只有前几个", () => {
    const tie = rows.slice(0, 4).map((row) => played(row, 20, 1.1));
    const [leaders] = statLeaders(tie, ["rating"], 3);
    expect(leaders!.tied).toBe(4);
    expect(leaders!.top).toHaveLength(3);
    const [alone] = statLeaders([...tie, played(rows[4]!, 20, 1.5)], ["rating"], 3);
    expect(alone!.tied).toBe(1);
  });

  it("按次数算的不看题数", () => {
    const mixed = [played(rows[0]!, 20, 1.1), played(rows[1]!, 1, 1.9)];
    expect(rankFloor(mixed, "hits")).toBe(0);
    expect(rankRows(mixed, "hits").every(({ rank }) => rank !== null)).toBe(true);
  });

  it("队伍的题数只算一遍，不随人数翻倍；个人赛不进队伍榜", () => {
    const teams = teamRows(matches, view);
    expect(teams.map(({ id }) => id).toSorted()).toEqual(view.teams.map(({ id }) => id).toSorted());
    for (const team of teams) expect(metricOf(team, "hitRate")).toBeLessThanOrEqual(100);
    const [team] = teams;
    const played = matches.filter(({ lines }) =>
      lines.some(({ entrantId }) => entrantId === team!.id)
    );
    expect(team!.matches).toBe(played.length);
    expect(team!.stats.questions).toBe(
      played.reduce((total, { questions }) => total + questions, 0)
    );
  });

  it("两名队员各打了一局的，队伍的题数是整场的，不是打得多的那个人的", () => {
    const [team] = view.teams;
    const lines = matches
      .map((match) => match.lines.filter(({ entrantId }) => entrantId === team!.id))
      .find((own) => own.length === 2)!;
    const [first, second] = lines;
    const split = [
      { ...first!, questions: 5 },
      { ...second!, questions: 7 },
    ];
    const [row] = teamRows([{ questions: 12, lines: split }], view);
    expect(row!.stats.questions).toBe(12);
    expect(row!.stats.hits).toBe(first!.hits + second!.hits);
  });

  it("五项各乘比重加起来就是 Rating", () => {
    for (const row of rows) {
      const total = ratingParts(row).reduce((sum, { weight, ratio }) => sum + weight * ratio, 0);
      expect(total).toBeCloseTo(row.rating, 2);
    }
  });

  it("总榜的 Rating 就是各场按题数平均，再补十题的 1.00", () => {
    for (const row of rows) {
      const own = playerMatches(row.id, matches).map(({ line }) => line);
      const worth = own.reduce((sum, line) => sum + line.rating * line.questions, 10);
      expect(row.rating).toBeCloseTo(worth / (row.stats.questions + 10), 1);
    }
  });

  it("队伍的 Rating 落在队员之间，不因人多就高", () => {
    for (const team of teamRows(matches, view)) {
      const own = matches.map(({ lines }) => ({
        lines: lines.filter(({ entrantId }) => entrantId === team.id),
      }));
      const ratings = playerRows(own, tournamentEntrants(view), view).map(({ rating }) => rating);
      expect(team.rating).toBeGreaterThanOrEqual(Math.min(...ratings) - 0.1);
      expect(team.rating).toBeLessThanOrEqual(Math.max(...ratings) + 0.1);
    }
  });

  it("没有人做到过的一项不列领跑", () => {
    const none = rows.map((row) => ({ ...row, stats: { ...row.stats, clutches: 0 } }));
    expect(statLeaders(none, ["hits", "clutches"], 3).map(({ metric }) => metric)).toEqual([
      "hits",
    ]);
  });

  it("选手的逐场最近的在前；一场里最好的是 Rating 最高的那个", () => {
    const [top] = rows;
    const played = playerMatches(top!.id, matches);
    expect(played).toHaveLength(top!.matches);
    const times = played.map(({ match }) => match.match.startAt);
    expect(times).toEqual(times.toSorted((left, right) => right - left));
    const { lines } = matches[0]!;
    expect(bestLine({ lines })!.rating).toBe(Math.max(...lines.map(({ rating }) => rating)));
    expect(bestLine({ lines: [] })).toBeNull();
  });

  it("Rating 一样时先比猜中几题，再比题均推进；都一样就没有最佳", () => {
    const line = (memberId: string, hits = 1, push = 100) => ({
      ...matches[0]!.lines[0]!,
      memberId,
      rating: 1,
      questions: 2,
      hits,
      push,
    });
    const [plain, pusher, hitter] = [line("甲"), line("乙", 1, 112), line("丙", 2)];
    const order = matchRows([plain, pusher, hitter], String, String).map(({ id }) => id);
    expect(order).toEqual(["丙", "乙", "甲"]);
    expect(bestLine({ lines: [plain, pusher] })).toBe(pusher);
    expect(bestLine({ lines: [plain] })).toBe(plain);
    expect(bestLine({ lines: [plain, line("丁")] })).toBeNull();
  });

  it("最佳凭的是什么：猜中几题加最拿得出手的一样，一题没中的写推进", () => {
    const { stats } = rows[0]!;
    const none = { hits: 0, firsts: 0, soles: 0, clutches: 0, assists: 0 };
    const won = { ...stats, ...none, questions: 57, hits: 14, soles: 7, clutches: 1 };
    expect(bestReasons({ ...won, firsts: 10 })).toEqual([
      { name: "猜中", value: "14/57" },
      { name: "首中", value: "10" },
    ]);
    expect(bestReasons(won).at(-1)).toEqual({ name: "独中", value: "7" });
    expect(highlights(won).map(({ name }) => name)).toEqual(["独中", "残局"]);
    expect(bestReasons({ ...stats, ...none })).toEqual([
      { name: "推进", value: metricValue("push", metricOf(rows[0]!, "push")) },
    ]);
  });

  it("Rating 的颜色按写出来的两位小数定，与 HLTV 的两道线一致", () => {
    const tones = (...ratings: number[]) => ratings.map((rating) => metricTone("rating", rating));
    expect(tones(1.05, 1.2, 1.045_1)).toEqual(["good", "good", "good"]);
    expect(tones(1.04, 1, 0.96, 1.044_9, 0.955_1)).toEqual(Array(5).fill("even"));
    expect(tones(0.95, 0.4, 0, 0.954_9)).toEqual(Array(4).fill("poor"));
  });

  it("对手平均多强：按一起打的题数算，队友不算，没有对手的不写", () => {
    const line = (memberId: string, entrantId: string, questions: number) => ({
      ...matches[0]!.lines[0]!,
      memberId,
      entrantId,
      questions,
    });
    const played = [
      { lines: [line("a", "x", 30), line("mate", "x", 30), line("b", "y", 30)] },
      { lines: [line("a", "x", 10), line("c", "z", 10)] },
      { lines: [line("b", "y", 50), line("c", "z", 50)] },
    ];
    const strength = [
      { id: "mate", rating: 9 },
      { id: "b", rating: 1.2 },
      { id: "c", rating: 0.8 },
    ];
    expect(rivalRating("a", played, strength)).toBeCloseTo(1.1);
    expect(rivalRating("mate", [{ lines: [line("mate", "x", 5)] }], strength)).toBeNull();
  });

  it("各项按各自的写法显示", () => {
    expect(metricValue("rating", 1.1)).toBe("1.10");
    expect(metricValue("push", 63)).toBe("63.0");
    expect(metricValue("hitRate", 41.7)).toBe("41.7%");
    expect(metricValue("helpRate", 33)).toBe("33.0%");
    expect(metricValue("streak", 6)).toBe("6");
    expect([12.5, 0, -3].map((value) => metricValue("swing", value))).toEqual([
      "+12.5%",
      "0.0%",
      "−3.0%",
    ]);
  });
});
