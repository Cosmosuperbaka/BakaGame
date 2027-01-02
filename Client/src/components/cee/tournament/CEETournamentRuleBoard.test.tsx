import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CEETournamentMatchRules } from "@bakagame/shared";
import { CEE_TOURNAMENT_CLUES } from "@bakagame/shared/values";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentRuleBoard } from "./CEETournamentRuleBoard";

const { rules: base } = tournamentScene("playoffs").view;
const show = (rules: CEETournamentMatchRules) =>
  render(<CEETournamentRuleBoard rules={rules} contest="duel" heading="h3" />);
const chips = (name: string) =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);
const figure = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

describe("规则板", () => {
  it("怎么算赢只写在最上面，几分、几次、几秒单独摆成数", () => {
    const { container } = show({
      ...base,
      scoring: {
        ...base.scoring,
        exactPoints: 3,
        franchisePoints: 1,
        win: { mode: "questions", count: 12 },
      },
      settings: { ...base.settings, maxAttempts: 8, timeLimit: 45 },
    });
    expect(container.textContent!.match(/打满 12 题，分高者胜/g)).toHaveLength(1);
    expect(["猜中", "猜到同系列", "每题最多猜", "每次限时"].map(figure)).toEqual([
      "3分",
      "1分",
      "8次",
      "45秒",
    ]);
  });

  it("同系列不给分、不限时的，不摆一个 0 出来", () => {
    show({
      ...base,
      scoring: { ...base.scoring, franchisePoints: 0 },
      settings: { ...base.settings, timeLimit: 0 },
    });
    expect(screen.queryByText("猜到同系列")).toBeNull();
    expect(screen.queryByText("每次限时")).toBeNull();
    expect(screen.getByText("不限时")).toBeInTheDocument();
  });

  it("人气区间写在「题目」里，不限与裁判出题时不写", () => {
    const limited = {
      ...base,
      settings: { ...base.settings, answerMode: "random" as const },
      answerPopularity: { min: 100, max: 500 },
    };
    const { container, unmount } = show(limited);
    expect(container.querySelector('[data-section="settings"]')).toHaveTextContent(
      "角色人气 100–500"
    );
    expect(screen.queryByRole("heading", { name: "题目人气" })).toBeNull();
    unmount();
    const manual = { ...limited.settings, answerMode: "manual" as const };
    show({ ...limited, settings: manual });
    show({ ...limited, answerPopularity: { min: null, max: null } });
    expect(screen.queryByText(/角色人气/)).toBeNull();
  });

  it("线索分成告诉与不告诉两排，全都不给时说明白", () => {
    const { unmount } = show({ ...base, clues: ["gender", "year"] });
    expect(chips("猜错后告诉选手")).toEqual(["性别", "登场年份"]);
    expect(chips("不告诉")).toHaveLength(CEE_TOURNAMENT_CLUES.length - 2);
    unmount();
    show({ ...base, clues: [] });
    expect(screen.queryByRole("list", { name: "猜错后告诉选手" })).toBeNull();
    expect(chips("一样都不告诉")).toHaveLength(CEE_TOURNAMENT_CLUES.length);
  });
});
