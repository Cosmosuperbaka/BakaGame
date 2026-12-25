import type { CEETournamentFormat, CEETournamentStage, CEETournamentUnit } from "@bakagame/shared";
import { CEE_TOURNAMENT_FORMATS as FORMATS } from "@bakagame/shared/values";
import { range } from "./Labels";
import type { StageDraft } from "./StageDraft";

// ==================== 常见赛制的起点 ====================
// 只给出一张能直接打的赛制图，之后每一处都能再改。

export interface StageTemplate {
  key: string;
  name: string;
  /** 适合什么场合，一句话。 */
  note: string;
  /** 至少几方才凑得起来。 */
  least: number;
  /** 最多几方：再多就超过一个赛事能排的场数。 */
  most?: number;
  build: (entrants: number, unit: CEETournamentUnit) => StageDraft;
}

const stage = (
  id: string,
  name: string,
  unit: CEETournamentUnit,
  format: CEETournamentFormat,
  entries: CEETournamentStage["entries"]
): CEETournamentStage => ({ id, name, unit, format, entries, pairing: "seeded", rules: {} });
const seeds = (count: number): CEETournamentStage["entries"] => [
  { kind: "seeds", count, entrantIds: [] },
];
const top = (stageId: string, count: number): CEETournamentStage["entries"][number] => ({
  kind: "ranks",
  stageId,
  ranks: range(1, count),
});
/** 出线名额取 2 的幂，淘汰赛不用轮空；最多占到一半。 */
const bracketOf = (entrants: number) => 2 ** Math.max(1, Math.floor(Math.log2(entrants / 2)));
const letter = (index: number) => String.fromCharCode(65 + index);

function groupStage(entrants: number, unit: CEETournamentUnit): StageDraft {
  const count = Math.max(2, Math.min(8, Math.round(entrants / 4)));
  let last = 0;
  const groups = range(0, count - 1).map((index) => {
    const size = Math.floor(entrants / count) + Number(index < entrants % count);
    const ranks = range(last + 1, (last += size));
    return stage(`s${index + 2}`, `小组赛 ${letter(index)}`, unit, { ...FORMATS.league }, [
      { kind: "ranks", stageId: "s1", ranks },
    ]);
  });
  return [
    stage("s1", "分组", unit, { kind: "split", groups: count }, seeds(entrants)),
    ...groups,
    stage(
      `s${count + 2}`,
      "淘汰赛",
      unit,
      { ...FORMATS.single, thirdPlace: true },
      groups.map(({ id }) => top(id, 2))
    ),
  ];
}

export const STAGE_TEMPLATES: readonly StageTemplate[] = [
  {
    key: "single",
    name: "单败淘汰",
    note: "输一场就出局，最快决出冠军",
    least: 2,
    build: (entrants, unit) => [
      stage(
        "s1",
        "淘汰赛",
        unit,
        { ...FORMATS.single, thirdPlace: entrants >= 4 },
        seeds(entrants)
      ),
    ],
  },
  {
    key: "double",
    name: "双败淘汰",
    note: "输了先掉进败者组，再输才出局",
    least: 4,
    build: (entrants, unit) => [
      stage("s1", "淘汰赛", unit, { ...FORMATS.double }, seeds(entrants)),
    ],
  },
  {
    key: "groups",
    name: "小组赛 + 淘汰赛",
    note: "各组同时打循环赛，前两名进淘汰赛",
    least: 6,
    build: groupStage,
  },
  {
    key: "swiss",
    name: "瑞士轮 + 淘汰赛",
    note: "同战绩的互相对阵，打满胜场晋级",
    least: 8,
    build: (entrants, unit) => {
      const long = entrants >= 12;
      return [
        stage(
          "s1",
          "瑞士轮",
          unit,
          { ...FORMATS.swiss, wins: long ? 3 : 2, losses: long ? 3 : 2 },
          seeds(entrants)
        ),
        stage("s2", "淘汰赛", unit, { ...FORMATS.single }, [top("s1", bracketOf(entrants))]),
      ];
    },
  },
  {
    key: "league",
    name: "循环赛",
    note: "每两方都交手，按积分排名",
    least: 3,
    most: 32,
    build: (entrants, unit) => [
      stage("s1", "循环赛", unit, { ...FORMATS.league }, seeds(entrants)),
    ],
  },
  {
    key: "brawl",
    name: "混战积分 + 决赛",
    note: "四方一场打几轮积分，前四名再打一场定冠军",
    least: 5,
    build: (entrants, unit) => [
      stage(
        "s1",
        "积分赛",
        unit,
        { ...FORMATS.league, size: 4, legs: 4, points: [3, 2, 1, 0] },
        seeds(entrants)
      ),
      stage("s2", "决赛", unit, { ...FORMATS.single, size: 4, keep: 1, bestOf: 1 }, [top("s1", 4)]),
    ],
  },
];
