import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import {
  predictionDraft,
  predictionChoices,
  type PredictionDraft,
} from "@/lib/tournament/PredictionDraft";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { panelScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentBetResults } from "./CEETournamentBetResults";
import { CEETournamentMarket } from "./CEETournamentMarket";
import { CEETournamentPredictionAnswer } from "./CEETournamentPredictionAnswer";
import { CEETournamentPredictionFields } from "./CEETournamentPredictionFields";
import { CEETournamentPredictionList } from "./CEETournamentPredictionList";

it("公布结果：选中的写进按钮，改主意选「都不算」就换成退回", async () => {
  const custom = panelScene("betting").predictions.predictions.find(
    ({ spec }) => spec.kind === "custom"
  )!;
  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
      <CEETournamentPredictionAnswer open origin={null} prediction={custom} onClose={() => {}} />
    </CEETournamentStoryScope>
  );
  const pressed = () =>
    screen.getAllByRole("button", { pressed: true }).map(({ textContent }) => textContent);
  const answer = (name: RegExp) => screen.getByRole("button", { name });
  expect(answer(/^会/)).toHaveFocus();
  expect(answer(/^公布结果/)).toBeDisabled();
  await userEvent.click(answer(/^不会/));
  expect(pressed()).toEqual(["不会"]);
  expect(answer(/^公布：不会/)).toBeEnabled();
  await userEvent.click(answer(/^会/));
  expect(answer(/^公布：这 2 个/)).toBeEnabled();
  await userEvent.click(answer(/^都不算/));
  expect(pressed()).toEqual(["都不算，押的全部退回"]);
  expect(answer(/^全部退回/)).toBeEnabled();
});

it("同一场的几项写着同一句说明时，只在这一组开头写一次", () => {
  const { predictions, wallet } = panelScene("finished");
  const note = "这一场改判了";
  const spec = predictions!.predictions.map(({ spec }) => spec).find((entry) => "matchId" in entry);
  const matchId = spec && "matchId" in spec ? spec.matchId : "";
  const rows = predictions!.predictions
    .filter((entry) => "matchId" in entry.spec && entry.spec.matchId === matchId)
    .map((entry) => ({ ...entry, note }));
  expect(rows.length).toBeGreaterThan(1);
  render(
    <CEETournamentStoryScope scene={tournamentScene("finished")}>
      <CEETournamentBetResults predictions={rows} wallet={wallet} />
    </CEETournamentStoryScope>
  );
  expect(screen.getAllByText(note)).toHaveLength(1);
});

it("押过的一项同时写着押了多少和几个人押", () => {
  const { predictions, wallet } = panelScene("betting");
  const winner = predictions!.predictions.find(
    ({ id, spec }) =>
      spec.kind === "winner" && wallet!.bets.some(({ predictionId }) => predictionId === id)
  )!;
  const bet = wallet!.bets.find(({ predictionId }) => predictionId === winner.id)!;
  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentMarket prediction={winner} wallet={wallet} closing={false} late={false} />
    </CEETournamentStoryScope>
  );
  const mine = screen
    .getAllByRole("button")
    .find(({ textContent }) => textContent.includes(`押了 ${bet.stake}`))!;
  expect(mine).toHaveTextContent(/倍\d+ 人押/);
});

it("管理列表里还没人押的不写押了多少", () => {
  const { predictions } = panelScene("betting").predictions!;
  const winner = predictions.find(
    ({ spec, status }) => spec.kind === "winner" && status === "open"
  )!;
  const options = winner.options.map((option) => ({ ...option, pool: 100, backers: 0 }));
  const { container } = render(
    <TooltipProvider>
      <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
        <CEETournamentPredictionList
          predictions={[{ ...winner, options, backers: 0 }]}
          suggest={null}
        />
      </CEETournamentStoryScope>
    </TooltipProvider>
  );
  expect(container).toHaveTextContent("还没有人参加");
  expect(container).not.toHaveTextContent("一共押了");
});

it("等着公布结果的排在推荐前面，其余在推荐后面", () => {
  const { predictions } = panelScene("betting").predictions!;
  const custom = predictions.find(({ spec }) => spec.kind === "custom")!;
  const shown = [custom, { ...custom, id: "answer", status: "closed" as const }];
  const { container } = render(
    <TooltipProvider>
      <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
        <CEETournamentPredictionList predictions={shown} suggest={<p>推荐的几项</p>} />
      </CEETournamentStoryScope>
    </TooltipProvider>
  );
  const text = container.textContent;
  expect(text.indexOf("等你公布结果")).toBeGreaterThanOrEqual(0);
  expect(text.indexOf("等你公布结果")).toBeLessThan(text.indexOf("推荐的几项"));
  expect(text.indexOf("推荐的几项")).toBeLessThan(text.indexOf("正开着"));
});

it("出线竞猜改了名额，提醒这个阶段实际出线几方", () => {
  const scene = tournamentScene("drawn", "manager");
  const context = { view: scene.view, entrants: tournamentEntrants(scene.view) };
  const onChange = vi.fn();
  function Fields({ cut }: Pick<PredictionDraft, "cut">) {
    const [draft] = useState<PredictionDraft>(() => ({
      ...predictionDraft(Date.now()),
      kind: "pickem",
      cut,
    }));
    return (
      <CEETournamentPredictionFields
        draft={draft}
        choices={predictionChoices(draft, context)}
        onChange={onChange}
      />
    );
  }
  const show = (cut: number | null) =>
    render(
      <MemoryRouter>
        <TooltipProvider>
          <CEETournamentStoryScope scene={scene}>
            <Fields cut={cut} />
          </CEETournamentStoryScope>
        </TooltipProvider>
      </MemoryRouter>
    );
  const { unmount } = show(null);
  expect(screen.queryByRole("status")).toBeNull();
  unmount();
  show(3);
  expect(screen.getByRole("status")).toHaveTextContent(
    "这个阶段实际出线 2 方，这样开的话按前 3 名算猜对。"
  );
});
