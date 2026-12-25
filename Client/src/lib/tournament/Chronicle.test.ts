import { describe, expect, it } from "vitest";
import type { CEETournamentChronicleHeat, CEETournamentChronicleSide } from "@bakagame/shared";
import {
  chronicleEntries,
  chronicleView,
  type ChronicleStory,
} from "@/stories/fixtures/CEETournamentChronicles";
import {
  chronicleDate,
  chronicleLine,
  chronicleMatchup,
  chronicleStages,
  chronicleStars,
  daysText,
  pastDate,
  pastSpan,
} from "./Chronicle";
import { tournamentEntrants } from "./Entrants";

const entrants = new Map(["甲", "乙", "丙", "丁"].map((id) => [id, { id, name: id, members: [] }]));
const side = (
  entrantId: string,
  changes: Partial<CEETournamentChronicleSide> = {}
): CEETournamentChronicleSide => ({
  entrantId,
  lineup: null,
  score: null,
  adjust: 0,
  carry: 0,
  bonus: 0,
  status: null,
  note: null,
  ...changes,
});
const heat = (changes: Partial<CEETournamentChronicleHeat>): CEETournamentChronicleHeat => ({
  name: null,
  record: null,
  day: null,
  bestOf: 1,
  up: 1,
  sides: [],
  games: [],
  note: null,
  review: null,
  ...changes,
});
const matchup = (changes: Partial<CEETournamentChronicleHeat>, dated = false) =>
  chronicleMatchup({ heat: heat(changes), dated }, entrants);
const stagesOf = (story: ChronicleStory) => chronicleStages(chronicleView(story).chronicle!);

describe("往届的日期", () => {
  const at = (text: string) => Date.parse(`${text}+08:00`);

  it("只知道年份的只写年份，其余写到日子；一律按北京时间", () => {
    const day = { startAt: at("2026-06-20T00:00"), endAt: at("2026-06-20T23:59") };
    expect(chronicleDate(day, { precision: "day" })).toBe("2026年6月20日");
    expect(chronicleDate(day, { precision: "year" })).toBe("2026年");
  });

  it("大厅里按结束的月份分段，只知道年份的单独一段", () => {
    const [year, dated] = chronicleEntries();
    expect(pastDate(year!)).toEqual({ section: "2026年", day: "" });
    expect(pastSpan(year!)).toBe("2026年");
    expect(pastDate(dated!)).toEqual({ section: "2026年6月", day: "18日" });
    expect(pastSpan(dated!)).toBe("2026年6月13日 – 18日");
  });

  it("一轮打了几天，同一个月的只写一次月份", () => {
    expect(daysText([null])).toBe("");
    expect(daysText(["2026-02-07", "2026-02-07"])).toBe("2月7日");
    expect(daysText(["2026-02-07", null, "2026-02-06"])).toBe("2月6日 – 7日");
    expect(daysText(["2026-02-06", "2026-03-14"])).toBe("2月6日 – 3月14日");
  });
});

describe("往届的一场", () => {
  it("一局定胜负的写得分，打到加时的写加时得分、另记加时前的，多局的写赢下几局", () => {
    const sides = [side("甲"), side("乙")];
    const game = { scores: [30, 31] as [number, number], extra: [4, 0] as [number, number] };
    expect(matchup({ sides, games: [{ ...game, winner: 0 }] }).rows).toMatchObject([
      { score: 4, regular: 30, won: true },
      { score: 0, regular: 31, won: false },
    ]);
    const lost = { scores: [12, 30] as [number, number], extra: null, winner: 1 as const };
    expect(
      matchup({ sides, bestOf: 3, games: [{ ...game, winner: 0 }, lost, { ...game, winner: 0 }] })
        .rows
    ).toMatchObject([
      { score: 2, regular: null },
      { score: 1, regular: null },
    ]);
  });

  it("一局打平、另外分出胜负的，写胜负，打到几分只作补充", () => {
    const scores: [number, number] = [15, 15];
    const games = [{ scores, extra: null, winner: 0 as const }];
    expect(matchup({ sides: [side("甲"), side("乙")], games }).rows).toMatchObject([
      { score: null, points: 15, verdict: "胜" },
      { score: null, points: 15, verdict: "负" },
    ]);
  });

  it("没有打的写判谁胜谁负和原因；要写明哪一天的接在后面", () => {
    const shown = matchup(
      { sides: [side("甲"), side("乙", { status: "forfeit" })], day: "2026-02-04" },
      true
    );
    expect(shown).toMatchObject({ awarded: true, caption: "弃赛 · 2月4日" });
    expect(shown.rows.map(({ verdict }) => verdict)).toEqual(["胜", "负"]);
  });

  it("混战按得分排，开局自带的与扣回的都算在内；得分与加分都一样的并列", () => {
    const shown = matchup({
      up: 2,
      sides: [
        side("甲", { score: 25, adjust: 10 }),
        side("乙", { score: 40, adjust: -5 }),
        side("丙", { score: 9 }),
        side("丁", { status: "absent" }),
      ],
    });
    expect(shown.cut).toBe(2);
    expect(shown.rows.map(({ rank, score, won, verdict }) => [rank, score, won, verdict])).toEqual([
      [1, 35, true, null],
      [1, 35, true, null],
      [3, 9, false, null],
      [null, null, false, "缺席"],
    ]);
  });

  it("中途终止的与只留下名单的都没有名次", () => {
    const aborted = matchup({ up: 0, sides: [side("甲", { score: 9 }), side("乙"), side("丙")] });
    expect(aborted.cut).toBeNull();
    expect(aborted.rows.map(({ rank, won }) => [rank, won])).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect(
      matchup({ sides: [side("甲"), side("乙"), side("丙")] }).rows.map(({ rank }) => rank)
    ).toEqual([null, null, null]);
  });

  it("名字下面写明分是怎么来的", () => {
    const line = (
      changes: Partial<CEETournamentChronicleSide>,
      others = [side("乙"), side("丙")]
    ) => {
      const own = side("甲", changes);
      return chronicleLine(own, { sides: [own, ...others] }, entrants);
    };
    expect(line({ score: 95, adjust: 10 }).text).toBe("打出 95 分，开局 +10");
    expect(line({ score: 72, adjust: -8 }).text).toBe("打出 72 分，扣回 8");
    expect(line({ score: 47, carry: 33, bonus: 8 }).text).toBe(
      "累计 88（带入 33 + 本场 47 + 名次加分 8）"
    );
    // 第一轮没有带进来的；只留下名单的那一间，带进来的还在，没有得分可加。
    expect(line({ score: 29, bonus: 8 }).text).toBe("累计 37（本场 29 + 名次加分 8）");
    expect(line({ carry: 40, note: "补位出场" }).text).toBe("累计 40 · 补位出场");
    expect(line({ status: "direct", score: 30 }).text).toBe("直通决赛");
    expect(line({ lineup: ["丙", "丁"] })).toEqual({ text: "丙、丁", tag: null });
    // 混战的缺席写在得分那一列，一对一的单独挂在名字下面。
    expect(line({ status: "absent" })).toEqual({ text: "", tag: null });
    expect(line({ status: "absent" }, [side("乙")])).toEqual({ text: "", tag: "缺席" });
  });
});

describe("往届的一个阶段", () => {
  it("一对一的淘汰赛连成树，季军赛另占一格", () => {
    const [, playoffs] = stagesOf("league");
    if (playoffs!.board.kind !== "tree") throw new Error("应该画成树");
    const { cells, links } = playoffs!.board.layout;
    expect(cells.map(({ node }) => node.lane)).toEqual(["upper", "upper", "upper", "third"]);
    expect(links).toHaveLength(2);
    expect(playoffs!.days).toBe("2月6日 – 3月14日");
    expect(playoffs!.heats.every(({ dated }) => dated)).toBe(true);
  });

  it("循环赛一天一列，日子写在栏头上，卡片上不重复", () => {
    const [groups] = stagesOf("league");
    if (groups!.board.kind !== "rounds") throw new Error("应该一轮一列");
    const [{ title, columns }] = groups!.board.regions as [(typeof groups.board.regions)[number]];
    expect(title).toBeNull();
    expect(columns.map(({ title: round, note }) => [round, note]).slice(0, 2)).toEqual([
      ["第 1 天", "2月1日"],
      ["第 2 天", "2月2日"],
    ]);
    expect(groups!.days).toBe("");
    expect(groups!.heats.some(({ dated }) => dated)).toBe(false);
    expect(groups!.table!.rows).toHaveLength(5);
  });

  it("瑞士轮按开打前的战绩分格，打完就定下去向的写在下一列，最后另起一列", () => {
    const [swiss] = stagesOf("swiss");
    if (swiss!.board.kind !== "rounds") throw new Error("应该一轮一列");
    const { columns } = swiss!.board.regions[0]!;
    expect(columns.map(({ title }) => title)).toEqual([
      "第一轮",
      "第二轮",
      "第三轮",
      "第四轮",
      "第五轮",
      "去向",
    ]);
    expect(columns[2]!.pools.map(({ record }) => record)).toEqual([
      [2, 0],
      [1, 1],
      [0, 2],
    ]);
    expect(columns[2]!.exits).toEqual([]);
    expect(columns[3]!.exits.map(({ record, up }) => [record, up])).toEqual([
      [[3, 0], true],
      [[0, 3], false],
    ]);
    expect(columns[5]).toMatchObject({ pools: [] });
  });

  it("混战的双败分成两排，只有一轮的直接并排", () => {
    const [rooms, final] = stagesOf("rooms");
    if (rooms!.board.kind !== "rounds") throw new Error("应该一轮一列");
    expect(rooms!.board.regions.map(({ title }) => title)).toEqual(["胜者组", "败者组"]);
    // 分好了胜者组与败者组，轮次名里就不再写一遍。
    expect(rooms!.board.regions[1]!.columns.map(({ title }) => title)).toEqual([
      "第一轮",
      "第二轮",
    ]);
    expect(rooms!.heats[0]!.title).toBe("双败淘汰赛 · 胜者组第一轮 · A 组");
    expect(final!.board.kind).toBe("single");
    expect(final!.heats[0]!.title).toBe("决赛");
  });

  it("奖项按记录的次序分开列", () => {
    const view = chronicleView("trios");
    const stars = chronicleStars(view.chronicle!, tournamentEntrants(view));
    expect(stars.map(({ title, names }) => [title, names.length])).toEqual([
      ["MVP", 1],
      ["EVP", 5],
    ]);
  });
});
