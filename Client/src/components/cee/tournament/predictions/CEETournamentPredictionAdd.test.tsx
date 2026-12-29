import { send, sent } from "@/test/TournamentManageKit";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { toLocalDateTimeInput } from "@/lib/DateTimeInput";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { PREDICTION_KIND_TEXT } from "@/lib/tournament/PredictionDraft";
import { matchName, type PredictionKind } from "@/lib/tournament/Predictions";
import { METRIC_TEXT } from "@/lib/tournament/Stats";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { useCEEStore } from "@/stores/UseCEEStore";
import { chooseOption } from "@/test/ChooseOption";
import { CEETournamentPredictionAdd } from "./CEETournamentPredictionAdd";

const choose = (label: string, option: string) =>
  chooseOption(screen.getByRole("combobox", { name: label }), option);
const more = (label: string) =>
  userEvent.click(screen.getByRole("button", { name: `增加${label}` }));
const submit = () => screen.getByRole("button", { name: "开这一项" });
const line = () => screen.getByRole("textbox", { name: "以多少为界" });
/** 按「开这一项」，看发出去的是什么。 */
const opened = async () => {
  await userEvent.click(submit());
  return sent("cee.tournament.predictionCreate").at(-1).specs;
};

/** 打开「加一项预测」，选好猜什么。 */
async function adding(
  moment: TournamentMoment,
  kind: PredictionKind,
  alter: (view: CEETournamentView) => CEETournamentView = (view) => view
) {
  const { view: base, self } = tournamentScene(moment, "manager");
  const view = alter(base);
  const onClose = vi.fn();
  render(
    <CEETournamentStoryScope scene={{ view, self }}>
      <CEETournamentPredictionAdd open origin={null} onClose={onClose} />
    </CEETournamentStoryScope>
  );
  if (kind !== "winner") await choose("猜什么", PREDICTION_KIND_TEXT[kind]);
  const context = { view, entrants: tournamentEntrants(view) };
  return {
    view,
    onClose,
    matches: view.matches.filter(({ begun, result }) => !begun && !result),
    nameOf: (match: CEETournamentView["matches"][number]) => matchName(match, context),
    entrant: (id: string) => context.entrants.get(id)!.name,
  };
}
const lineupOf = ({ players }: CEETournamentView, entrantIds: readonly string[]) =>
  entrantIds.flatMap((side) => players.filter(({ teamId }) => teamId === side));

describe("猜一场对局", () => {
  it("谁会赢：换一场再开，开好就关上弹窗", async () => {
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    const { view, matches, nameOf, onClose } = await adding("league", "winner");
    await choose("哪一场", nameOf(matches[1]!));
    await userEvent.click(submit());
    expect(sent("cee.tournament.predictionCreate")).toEqual([
      { tournamentId: view.id, specs: [{ kind: "winner", matchId: matches[1]!.id }] },
    ]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(showToast).toHaveBeenCalledExactlyOnceWith("预测已经开了", "success");
  });

  it("没开成：原因留在弹窗里，弹窗不关", async () => {
    const { onClose } = await adding("league", "winner");
    send.mockRejectedValueOnce(new Error("这一项已经开过了"));
    await userEvent.click(submit());
    expect(await screen.findByText("这一项已经开过了")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("没有还没开打的对局：说明先去安排，开不了", async () => {
    await adding("league", "winner", (view) => ({ ...view, matches: [] }));
    expect(screen.getByText("眼下没有能猜的对局，先去安排一场")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "哪一场" })).toBeNull();
    expect(submit()).toBeDisabled();
  });

  it("比分：打一局的能改赢多少分算大胜", async () => {
    const { matches } = await adding("league", "score");
    await more("赢多少分算大胜");
    expect(await opened()).toEqual([{ kind: "score", matchId: matches[0]!.id, margin: 6 }]);
  });

  it("比分：打好几局的猜局分，不问大胜", async () => {
    const { matches } = await adding("major", "score");
    expect(matches[0]!.bestOf).toBeGreaterThan(1);
    expect(screen.getByRole("combobox", { name: "哪一场" })).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton", { name: "赢多少分算大胜" })).toBeNull();
  });

  it("能不能进前几名：选猜哪一方、前几名，最多到倒数第二", async () => {
    // 夹具里的混战都打完了，拿第一场退回没开打的样子。
    const { matches, entrant } = await adding("brawls", "place", (view) => ({
      ...view,
      matches: view.matches
        .slice(0, 1)
        .map((match) => ({ ...match, begun: false, status: "waiting", result: null })),
    }));
    const { id, entrantIds } = matches[0]!;
    expect(entrantIds).toHaveLength(4);
    await choose("猜哪一方", entrant(entrantIds[2]!));
    await more("能不能进前几名");
    await more("能不能进前几名");
    expect(screen.getByRole("button", { name: "增加能不能进前几名" })).toBeDisabled();
    expect(await opened()).toEqual([
      { kind: "place", matchId: id, entrantId: entrantIds[2], top: 3 },
    ]);
  });

  it("一共打几题：没填界线不能开，填错了写在那一格", async () => {
    const { matches } = await adding("league", "questions");
    expect(submit()).toBeDisabled();
    expect(line()).toBeValid();
    await userEvent.type(line(), "12.555");
    expect(line()).toBeInvalid();
    expect(screen.getByText("填一个数，最多两位小数")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    await userEvent.clear(line());
    await userEvent.type(line(), "12.5");
    expect(await opened()).toEqual([{ kind: "questions", matchId: matches[0]!.id, line: 12.5 }]);
  });
});

describe("猜选手的数据", () => {
  it("一名选手这一场的：选哪一项、谁的、以多少为界；能选的只有上场的人", async () => {
    const { view, matches } = await adding("league", "statLine");
    const { id, entrantIds } = matches[0]!;
    const lineup = lineupOf(view, entrantIds);
    await userEvent.click(screen.getByRole("combobox", { name: "谁的" }));
    const options = await screen.findAllByRole("option");
    expect(options.map(({ textContent }) => textContent)).toEqual(lineup.map((one) => one.label));
    await userEvent.click(options[2]!);
    await choose("哪一项数据", METRIC_TEXT.assists);
    await userEvent.type(line(), "3.5");
    expect(await opened()).toEqual([
      { kind: "statLine", matchId: id, metric: "assists", memberId: lineup[2]!.id, line: 3.5 },
    ]);
  });

  it("这一场谁最高：上场的先都选上，可以去掉；换了一场重新都选上", async () => {
    const { view, matches, nameOf } = await adding("league", "statTop");
    const group = () => within(screen.getByRole("group", { name: "从哪几个人里猜" }));
    const pressed = () =>
      group()
        .getAllByRole("button", { pressed: true })
        .map(({ textContent }) => textContent);
    const [first, second] = matches.map(({ entrantIds }) => lineupOf(view, entrantIds));
    expect(pressed()).toEqual(first!.map(({ label }) => label));
    await userEvent.click(group().getByRole("button", { name: first![0]!.label }));
    expect(await opened()).toEqual([
      {
        kind: "statTop",
        matchId: matches[0]!.id,
        metric: "hits",
        memberIds: first!.slice(1).map(({ id }) => id),
      },
    ]);
    await choose("哪一场", nameOf(matches[1]!));
    expect(pressed()).toEqual(second!.map(({ label }) => label));
  });

  it("整个赛事谁最高：人太多时一个都不先选，至少选两名", async () => {
    const { view } = await adding("league", "totalTop");
    expect(view.players.length).toBeGreaterThan(LIMITS.predictionOptions);
    const [first, second] = view.players;
    const count = (chosen: number) =>
      screen.getByText(`选了 ${chosen} 人，最多 ${LIMITS.predictionOptions} 人`);
    expect(count(0)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: second!.label }));
    expect(screen.getByText("至少选两名选手")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: first!.label }));
    expect(count(2)).toBeInTheDocument();
    expect(await opened()).toEqual([
      { kind: "totalTop", metric: "hits", memberIds: [first!.id, second!.id] },
    ]);
  });
});

describe("猜一个阶段", () => {
  it("谁拿第一：默认选中最终阶段并展示最终冠军说明", async () => {
    const { view } = await adding("league", "champion");
    const last = view.stages.at(-1)!;
    expect(screen.getByText("最终冠军预测")).toBeInTheDocument();
    await choose("哪个阶段", last.name);
    expect(await opened()).toEqual([{ kind: "champion", stageId: last.id }]);
  });

  it("没有能猜的阶段：不列空的下拉，说明原因", async () => {
    await adding("league", "champion", (view) => ({ ...view, stages: [] }));
    expect(screen.getByText("眼下没有能猜的阶段")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "哪个阶段" })).toBeNull();
    expect(submit()).toBeDisabled();
  });
});

describe("自己出题", () => {
  it("填题目、选项与截止时刻；还差什么一直写着，填好了说明结果由自己公布", async () => {
    await adding("league", "custom");
    expect(screen.getByText("写下要猜什么")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "题目" }), "决赛会加时吗");
    const options = screen.getByRole("textbox", { name: "选项" });
    await userEvent.type(options, "会");
    expect(screen.getByText("至少要有两个选项")).toBeInTheDocument();
    await userEvent.type(options, "{enter}不会");
    expect(screen.getByText("到点自动截止，结果由你来公布。")).toBeInTheDocument();
    const closeAt = screen.getByLabelText(/^几点截止/);
    const at = (days: number) => Math.floor(Date.now() / 60_000) * 60_000 + days * 86_400_000;
    const fill = (time: number) =>
      fireEvent.change(closeAt, { target: { value: toLocalDateTimeInput(time) } });
    fill(at(-1));
    expect(screen.getByText("截止时刻要晚于现在")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    const tomorrow = at(1);
    fill(tomorrow);
    expect(await opened()).toEqual([
      {
        kind: "custom",
        selection: "single",
        title: "决赛会加时吗",
        options: ["会", "不会"],
        closeAt: tomorrow,
      },
    ]);
  });

  it("自己出题支持多选与判断，判断固定两项且可通过模板填入", async () => {
    const { view } = await adding("league", "custom");
    const at = Math.floor(Date.now() / 60_000) * 60_000 + 86_400_000;
    const fillTime = () =>
      fireEvent.change(screen.getByLabelText(/^几点截止/), {
        target: { value: toLocalDateTimeInput(at) },
      });

    // 判断题
    await userEvent.click(screen.getByRole("radio", { name: "判断" }));
    await userEvent.type(screen.getByRole("textbox", { name: "题目" }), "决赛会打满吗");
    await userEvent.click(await screen.findByRole("button", { name: "会 / 不会" }));
    expect(screen.getByRole("textbox", { name: "选项一" })).toHaveValue("会");
    expect(screen.getByRole("textbox", { name: "选项二" })).toHaveValue("不会");
    fillTime();
    expect(await opened()).toEqual([
      {
        kind: "custom",
        selection: "boolean",
        title: "决赛会打满吗",
        options: ["会", "不会"],
        closeAt: at,
      },
    ]);

    // 多选题
    await userEvent.click(screen.getByRole("radio", { name: "多选" }));
    const options = await screen.findByRole("textbox", { name: "选项" });
    expect(screen.getByText(/全部选对且不多选才算中/)).toBeInTheDocument();
    await userEvent.type(options, "甲队{enter}乙队{enter}丙队");
    expect(await opened()).toEqual([
      {
        kind: "custom",
        selection: "multiple",
        title: "决赛会打满吗",
        options: ["甲队", "乙队", "丙队"],
        closeAt: at,
      },
    ]);

    // 切回单选并验证最终冠军模板（若参赛队伍不超过上限）
    await userEvent.click(screen.getByRole("radio", { name: "单选" }));
    if (view.teams.length >= 2 && view.teams.length <= LIMITS.predictionOptions) {
      await userEvent.clear(screen.getByRole("textbox", { name: "题目" }));
      await userEvent.click(screen.getByRole("button", { name: "最终冠军模板" }));
      expect(screen.getByRole("textbox", { name: "题目" })).toHaveValue("哪支队会是最终冠军");
      expect(screen.getByRole("textbox", { name: "选项" })).toHaveValue(
        view.teams.map(({ name }) => name).join("\n")
      );
    }
  });

  it("换一种再换回来，题目与选项都还在；界线不带到别的种类去", async () => {
    await adding("league", "questions");
    await userEvent.type(line(), "12.5");
    await choose("猜什么", PREDICTION_KIND_TEXT.custom);
    await userEvent.type(screen.getByRole("textbox", { name: "题目" }), "决赛会加时吗");
    await choose("猜什么", PREDICTION_KIND_TEXT.totalLine);
    expect(line()).toHaveValue("");
    await choose("猜什么", PREDICTION_KIND_TEXT.custom);
    expect(screen.getByRole("textbox", { name: "题目" })).toHaveValue("决赛会加时吗");
  });
});
