import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { chooseOption } from "@/test/ChooseOption";
import { deferred } from "@/test/Deferred";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentPairing } from "./CEETournamentPairing";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));
const openMatch = vi.fn();
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
  openMatch.mockReset();
});

function Shown({
  view,
  self,
  stageId,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView;
  stageId: string;
}) {
  return (
    <MemoryRouter>
      <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, openMatch)}>
        <CEETournamentPairing stage={view.stages.find(({ id }) => id === stageId)!} />
      </CEETournamentScopeContext.Provider>
    </MemoryRouter>
  );
}
function open(
  moment: TournamentMoment,
  stageId: string,
  { admin = false, alter = (view: CEETournamentView) => view } = {}
) {
  const scene = tournamentScene(moment, "manager");
  const view = alter(scene.view);
  const { rerender } = render(
    <Shown view={view} self={{ ...scene.self!, admin }} stageId={stageId} />
  );
  return {
    view,
    /** 服务端推来新的一份。 */
    push: (next: CEETournamentView) =>
      rerender(<Shown view={next} self={{ ...scene.self!, admin }} stageId={stageId} />),
  };
}
const sent = () => send.mock.calls.map(([type, payload]) => [type, payload]);
const button = (name: string) => screen.getByRole("button", { name });
const heats = () =>
  screen.getAllByRole("group").map((group) => ({
    title: group.querySelector("legend")!.textContent,
    names: within(group)
      .getAllByRole("combobox")
      .map((box) => box.getAttribute("aria-label")!.split("：")[1]),
  }));
const seat = (title: string, slot: number) =>
  screen.getByRole("combobox", { name: new RegExp(`^${title}第 ${slot} 个位置`) });
const spot = (view: CEETournamentView, round = "u1") => ({
  tournamentId: view.id,
  stageId: "o",
  round,
});

describe("主办方自己排对阵", () => {
  it("排好请求未回应时不能继续换位，失败后继续用原稿", async () => {
    const { view } = open("unplaced", "o");
    const response = deferred<object>();
    send.mockReturnValueOnce(response.promise);
    await chooseOption(seat("第 1 场", 1), new RegExp(`^${heats()[2]!.names[0]}`));
    const before = heats();
    await userEvent.click(button("排好"));
    expect(seat("第 1 场", 1)).toBeDisabled();
    await act(async () => response.reject({ code: "INVALID_STATE", message: "未保存" }));
    expect(seat("第 1 场", 1)).toBeEnabled();
    expect(heats()).toEqual(before);
    await userEvent.click(button("排好"));
    expect(sent()[1]).toEqual(sent()[0]);
    expect(sent()[1]![1]).toMatchObject(spot(view));
  });

  it("同一批人已在别处重新排过，不能把上次换位的草稿当作新一轮提交", async () => {
    const placed = (cup: CEETournamentView, flip = false) => ({
      ...cup,
      stages: cup.stages.map((stage) => ({
        ...stage,
        manual: stage.manual.map((round) => ({
          ...round,
          placed: true,
          groups: flip ? [...round.groups].reverse() : round.groups,
        })),
      })),
    });
    const { view, push } = open("unplaced", "o", { alter: placed });
    await userEvent.click(button("改对阵"));
    const before = heats();
    await chooseOption(seat("第 1 场", 1), new RegExp(`^${before[1]!.names[0]}`));
    expect(button("保存")).toBeEnabled();
    push(placed(view, true));
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    await userEvent.click(button("改对阵"));
    expect(heats()[0]!.names).toEqual(before[2]!.names);
    expect(button("保存")).toBeDisabled();
    expect(sent()).toEqual([]);
  });

  it("先摆一份按种子排的，换人就是两方对调，点「排好」才发出去", async () => {
    const { view } = open("unplaced", "o");
    const [draft] = view.stages[0]!.manual;
    expect(heats().map(({ title, names }) => [title, names.length])).toEqual([
      ["第 1 场", 3],
      ["第 2 场", 3],
      ["第 3 场", 3],
    ]);
    const before = heats();
    const incoming = before[2]!.names[0]!;
    await chooseOption(seat("第 1 场", 1), new RegExp(`^${incoming}`));
    await waitFor(() => expect(heats()[0]!.names[0]).toBe(incoming));
    expect(heats()[2]!.names[0]).toBe(before[0]!.names[0]);
    expect(send).not.toHaveBeenCalled();

    await userEvent.click(button("排好"));
    const groups = draft!.groups.map((ids) => [...ids]);
    [groups[0]![0], groups[2]![0]] = [groups[2]![0]!, groups[0]![0]!];
    expect(sent()).toEqual([["cee.tournament.drawPlace", { ...spot(view), groups }]]);
  });

  it.each([true, false])("自己收回后保留原对阵，推送先到 %s", async (pushFirst) => {
    const original = tournamentScene("unplaced", "manager").view;
    const { push } = open("unplaced", "o", {
      alter: (cup) => ({
        ...cup,
        stages: cup.stages.map((stage) => ({
          ...stage,
          manual: stage.manual.map((round) => ({
            ...round,
            placed: true,
            groups: [...round.groups].reverse(),
          })),
        })),
      }),
    });
    const reply = deferred<object>();
    send.mockReturnValueOnce(reply.promise);
    await userEvent.click(button("收回"));
    expect(button("改对阵")).toBeDisabled();
    if (pushFirst) push(original);
    await act(async () => reply.resolve({}));
    if (!pushFirst) push(original);
    await userEvent.click(button("排好"));
    expect(sent()[1]![1]).toMatchObject({
      groups: [...original.stages[0]!.manual[0]!.groups].reverse(),
    });
  });

  it("排好的能改、能收回；没改动时不能保存，改到一半可以不改了", async () => {
    const { view } = open("unplaced", "o", {
      alter: (cup) => ({
        ...cup,
        stages: cup.stages.map((stage) => ({
          ...stage,
          manual: stage.manual.map((round) => ({ ...round, placed: true })),
        })),
      }),
    });
    expect(screen.queryAllByRole("combobox")).toEqual([]);
    await userEvent.click(button("改对阵"));
    expect(button("保存")).toBeDisabled();
    const before = heats();
    await chooseOption(seat("第 2 场", 3), new RegExp(`^${before[1]!.names[0]}`));
    await waitFor(() => expect(button("保存")).toBeEnabled());
    await userEvent.click(button("不改了"));
    await userEvent.click(button("收回"));
    expect(sent()).toEqual([["cee.tournament.drawPlace", { ...spot(view), groups: null }]]);
  });

  it("被已经安排的对局挡住时写明原因，并能直接打开那一场", async () => {
    open("unplaced", "o");
    send.mockImplementationOnce(() =>
      rejectedProtocol({
        code: "TOURNAMENT_SCHEDULE_LOCKED",
        message: "「第 1 场」已经排好了，先把它删掉",
        details: { matchId: "blocking" },
      })
    );
    await userEvent.click(button("排好"));
    expect(await screen.findByRole("alert")).toHaveTextContent("先把它删掉");
    await userEvent.click(button("打开那一场"));
    expect(openMatch).toHaveBeenCalledWith(
      { nodeId: null, matchId: "blocking" },
      expect.anything()
    );
  });

  it("来的人变了，改到一半的不再留着", async () => {
    const { view, push } = open("unplaced", "o");
    const before = heats();
    await chooseOption(seat("第 1 场", 1), new RegExp(`^${before[2]!.names[0]}`));
    await waitFor(() => expect(heats()).not.toEqual(before));
    const other = view.teams.find(({ name }) => name === before[0]!.names[0])!.id;
    push({
      ...view,
      stages: view.stages.map((stage) =>
        stage.id === "o"
          ? {
              ...stage,
              manual: stage.manual.map((round) => ({
                ...round,
                groups: round.groups.map((ids) => ids.map((id) => (id === other ? "gone" : id))),
              })),
            }
          : stage
      ),
    });
    expect(heats()[0]!.names[0]).toBe("已离开");
    expect(heats()[2]!.names[0]).toBe(before[2]!.names[0]);
  });
});

describe("开打以后", () => {
  it("开过题的一轮主办方不再看到", () => {
    open("placed", "o");
    expect(screen.queryByRole("region", { name: "排对阵" })).toBeNull();
  });

  it("站点管理员作废重来：服务端给出清单，点头了才带着强行再交一次", async () => {
    const { view } = open("placed", "o", { admin: true });
    expect(screen.queryByRole("button", { name: "改对阵" })).toBeNull();
    const [match] = view.matches;
    send.mockImplementationOnce(() =>
      rejectedProtocol({
        code: "FORCE_REQUIRED",
        message: "会作废已经定下的赛程",
        details: { draws: [{ stageId: "w", round: "u1" }], matchIds: [match!.id] },
      })
    );
    await userEvent.click(button("作废重来"));
    const dialog = within(await screen.findByRole("dialog", { name: "作废第 1 轮对阵？" }));
    expect(dialog.getAllByRole("listitem")).toHaveLength(2);
    await userEvent.click(dialog.getByRole("button", { name: "作废" }));
    expect(sent()).toEqual([
      ["cee.tournament.drawVoid", { ...spot(view), force: undefined }],
      ["cee.tournament.drawVoid", { ...spot(view), force: true }],
    ]);
  });
});

it("整个赛制锁定之前不能定对阵，写明去哪里锁定；按种子排的什么都不用做", () => {
  const { view, push } = open("unplaced", "o", { alter: (cup) => ({ ...cup, locked: false }) });
  expect(screen.getByText("整个赛制锁定之后才能排对阵。")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "去锁定赛制" })).toHaveAttribute(
    "href",
    tournamentManagePath(view.id, "format")
  );
  const pairing = (kind: "draw" | "seeded") =>
    push({ ...view, stages: view.stages.map((stage) => ({ ...stage, pairing: kind })) });
  pairing("draw");
  expect(screen.getByText("整个赛制锁定之后才能抽签。")).toBeInTheDocument();
  pairing("seeded");
  expect(screen.queryByRole("link")).toBeNull();
});
