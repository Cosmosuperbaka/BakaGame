import { send, sent } from "@/test/TournamentManageKit";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { suggestedPredictions } from "@/lib/tournament/Predictions";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { useCEEStore } from "@/stores/UseCEEStore";
import { chooseOption } from "@/test/ChooseOption";
import { CEETournamentPredictionSuggest } from "./CEETournamentPredictionSuggest";

/** 三场还没开打的循环赛，每场推荐好几项。 */
function suggesting() {
  const scene = tournamentScene("league", "manager");
  const { view } = scene;
  const groups = suggestedPredictions({ view, entrants: tournamentEntrants(view) }, new Set());
  render(
    <CEETournamentStoryScope scene={scene}>
      <CEETournamentPredictionSuggest groups={groups} />
    </CEETournamentStoryScope>
  );
  return { view, groups };
}
const open = () => screen.getByRole("button", { name: /^开这 \d+ 项$|^一项都没选$/ });
const lineOfQuestions = () => screen.getByRole("textbox", { name: "一共会打几题：以多少为界" });

it("勾掉不要的、当场改界线，剩下的一次开好", async () => {
  const showToast = vi.fn();
  useCEEStore.setState({ showToast });
  const { view, groups } = suggesting();
  const { specs } = groups[0]!;
  expect(open()).toHaveTextContent(`开这 ${specs.length} 项`);
  await userEvent.click(screen.getByRole("checkbox", { name: /^谁会赢/ }));
  await userEvent.clear(lineOfQuestions());
  await userEvent.type(lineOfQuestions(), "12.25");
  await userEvent.click(open());
  const kept = specs
    .filter(({ kind }) => kind !== "winner")
    .map((spec) => (spec.kind === "questions" ? { ...spec, line: 12.25 } : spec));
  expect(kept).toHaveLength(specs.length - 1);
  expect(sent("cee.tournament.predictionCreate")).toEqual([{ tournamentId: view.id, specs: kept }]);
  expect(showToast).toHaveBeenCalledExactlyOnceWith(`开了 ${kept.length} 项预测`, "success");
});

it("界线填得不对先说明，开不了；改好，或者干脆不要这一项，就能开", async () => {
  suggesting();
  await userEvent.clear(lineOfQuestions());
  await userEvent.type(lineOfQuestions(), "十二");
  const problem = () => screen.queryByText("以多少为界要填一个数，最多两位小数。");
  expect(problem()).toBeInTheDocument();
  expect(lineOfQuestions()).toBeInvalid();
  expect(open()).toBeDisabled();
  const check = screen
    .getAllByRole("checkbox")
    .find((box) => box.closest("label")!.textContent.startsWith("一共会打几题"))!;
  await userEvent.click(check);
  expect(problem()).toBeNull();
  expect(open()).toBeEnabled();
  await userEvent.click(check);
  await userEvent.clear(lineOfQuestions());
  await userEvent.type(lineOfQuestions(), "12");
  expect(problem()).toBeNull();
  expect(open()).toBeEnabled();
});

it("全勾掉就没得开，再勾回来一项又能开", async () => {
  suggesting();
  const boxes = screen.getAllByRole("checkbox");
  for (const box of boxes) await userEvent.click(box);
  expect(open()).toHaveTextContent("一项都没选");
  expect(open()).toBeDisabled();
  await userEvent.click(boxes[0]!);
  expect(open()).toHaveTextContent("开这 1 项");
  expect(open()).toBeEnabled();
});

it("换一场推荐：上一场没开成的原因撤下，开的是换过去的那一场", async () => {
  const { groups } = suggesting();
  send.mockRejectedValueOnce(new Error("预测开得太多了"));
  await userEvent.click(open());
  expect(await screen.findByText("预测开得太多了")).toBeInTheDocument();
  const second = groups[1]!;
  await chooseOption(screen.getByRole("combobox", { name: "给哪里推荐" }), second.name);
  expect(screen.queryByText("预测开得太多了")).toBeNull();
  await userEvent.click(open());
  expect(sent("cee.tournament.predictionCreate")[1].specs).toEqual(second.specs);
  const list = within(screen.getByRole("region", { name: "推荐" }));
  expect(list.getAllByRole("checkbox")).toHaveLength(second.specs.length);
});
