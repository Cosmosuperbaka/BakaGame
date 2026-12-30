import { expect, it } from "vitest";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import {
  draftCards,
  exitTexts,
  freeSeatsText,
  openingCard,
  stageCards,
  stageSteps,
} from "./StageCards";

const cardsOf = (moment: TournamentMoment) => {
  const { view } = tournamentScene(moment);
  return stageCards(view, tournamentEntrants(view));
};

it("打开时先看正在打的阶段，其次是接下来要打的，都打完了看决出冠军的最后一个", () => {
  const nameAt = (moment: TournamentMoment) => openingCard(cardsOf(moment))?.name;
  expect(nameAt("signup")).toBe("小组赛 A");
  expect(nameAt("groups")).toBe("小组赛 B");
  expect(nameAt("playoffs")).toBe("淘汰赛");
  expect(nameAt("league")).toBe("小组赛 C");
  expect(nameAt("finished")).toBe("淘汰赛");
});

it("已公布对阵、三场都排到明天的阶段要等正式对局开打", () => {
  const { view } = tournamentScene("placed");
  const opening = view.stages[0]!;
  const tomorrow = Date.now() + 86_400_000;
  const nodes = opening.nodes.map((node) => ({ ...node, status: "scheduled" as const }));
  const matches = view.matches
    .filter((match) => nodes.some((node) => node.id === match.nodeId))
    .map((match) => ({
      ...match,
      startAt: tomorrow,
      endAt: tomorrow + 3_600_000,
      status: "waiting" as const,
      begun: false,
      result: null,
      live: null,
    }));
  expect(matches).toHaveLength(3);
  const stages = [{ ...opening, status: "running" as const, nodes }];
  const current = { ...view, stages, matches, boards: [] };
  const status = () => stageCards(current, tournamentEntrants(view))[0]!.progress?.status;
  expect(status()).toBe("waiting");
  matches[0]!.begun = true;
  expect(status()).toBe("running");
});

it("先建了淘汰赛、后补小组赛的，仍先看要先打的小组赛", () => {
  const [first, second, final, ...rest] = cardsOf("signup");
  expect(final!.name).toBe("淘汰赛");
  expect(openingCard([final!, second!, first!, ...rest])?.name).toBe("小组赛 B");
});

it("编辑中的草稿还没有进度，从头看", () => {
  expect(openingCard(draftCards(tournamentScene("finished").view.stages))).toBeUndefined();
});

it("竖着排时一条赛程接一条，同时打的归在一档", () => {
  const steps = (moment: TournamentMoment) =>
    stageSteps(draftCards(tournamentScene(moment).view.stages)).map((step) =>
      step.map(({ name }) => name)
    );
  expect(steps("signup")).toEqual([["小组赛 A", "小组赛 B"], ["淘汰赛"], ["个人混战赛"]]);
  expect(steps("drawing")[0]).toEqual(["分组抽签"]);
});

it("打完去哪一处写一句，分组阶段写分到哪几组，到此为止的不写", () => {
  const { stages } = tournamentScene("signup").view;
  const exits = (name: string) =>
    exitTexts(
      stages.find((stage) => stage.name === name)!,
      stages
    );
  expect(exits("小组赛 A")).toEqual(["前 4 名进「淘汰赛」"]);
  expect(exits("淘汰赛")).toEqual([]);
  const drawn = tournamentScene("drawing").view.stages;
  expect(exitTexts(drawn[0]!, drawn)).toEqual([expect.stringMatching(/^分到「.+」「.+」$/)]);
});

it("名额还差多少写明是队伍还是人，满了不写", () => {
  const entries = [{ kind: "seeds" as const, count: 4, entrantIds: ["x"] }];
  expect(freeSeatsText({ unit: "team", entries })).toBe("还差 3 支队伍");
  expect(freeSeatsText({ unit: "solo", entries })).toBe("还差 3 人");
  expect(freeSeatsText({ unit: "solo", entries: [{ ...entries[0]!, count: 1 }] })).toBeNull();
});
