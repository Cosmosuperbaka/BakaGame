import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CEE_TOURNAMENT_LIMITS } from "@bakagame/shared/values";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { slipFlip } from "@/lib/motion/NamedMoves";
import {
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { presetCEETournament, watched } from "@/stories/StorePresets";
import { CEETournamentBracketTab } from "../bracket/CEETournamentBracketTab";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Scene = ReturnType<typeof tournamentScene>;
function Page({ view, self, query = "?stage=d" }: Scene & { query?: string }) {
  const scope = useCEETournamentScopeValue(view, self, () => {});
  return (
    <TooltipProvider>
      <MemoryRouter initialEntries={[`/${query}`]}>
        <CEETournamentScopeContext.Provider value={scope}>
          <CEETournamentBracketTab />
        </CEETournamentScopeContext.Provider>
      </MemoryRouter>
    </TooltipProvider>
  );
}
function open(moment: TournamentMoment, role: TournamentRole, now?: number) {
  const scene = tournamentScene(moment, role, now);
  presetCEETournament({ tournament: watched(scene.view), self: scene.self });
  return { scene, ...render(<Page {...scene} />) };
}
const spot = (view: Scene["view"]) => ({ tournamentId: view.id, stageId: "d", round: "p1" });
const sent = () => send.mock.calls.map(([type, payload]) => [type, payload]);
/** 换掉分组阶段的某些字段。 */
const alterStage = (
  view: Scene["view"],
  alter: (stage: Scene["view"]["stages"][number]) => Partial<Scene["view"]["stages"][number]>
): Scene["view"] => ({
  ...view,
  stages: view.stages.map((stage) => (stage.id === "d" ? { ...stage, ...alter(stage) } : stage)),
});

it("主办方一签一签揭晓，带上此刻看到的第几签；观众没有这个按钮", async () => {
  const { scene, unmount } = open("drawing", "manager");
  await userEvent.click(screen.getByRole("button", { name: "揭晓下一签" }));
  expect(sent()).toEqual([["cee.tournament.drawReveal", { ...spot(scene.view), revealed: 5 }]]);
  unmount();
  open("drawing", "guest");
  expect(screen.queryByRole("button", { name: "揭晓下一签" })).toBeNull();
  expect(screen.queryByRole("region", { name: "安排抽签" })).toBeNull();
});

it("没到约好的时刻不能开始抽", () => {
  open("drawPlanned", "manager");
  expect(screen.getByRole("button", { name: "到点才能开始" })).toBeDisabled();
});

it("新揭晓的一签先在台上亮一会儿，再落进它的格子", () => {
  vi.useFakeTimers();
  const { scene, rerender } = open("drawing", "guest");
  const { view } = scene;
  const all = tournamentScene("drawn").view.stages.find(({ id }) => id === "d")!.draws[0]!;
  const id = all.groups[2]![1]!;
  const next = alterStage(view, ({ draws }) => ({
    draws: draws.map((draw) => ({
      ...draw,
      revealed: 6,
      groups: draw.groups.map((group, index) =>
        index === 2 ? group.map((entry, slot) => (slot === 1 ? id : entry)) : group
      ),
    })),
  }));
  const name = view.teams.find((team) => team.id === id)!.name;
  const group = () => screen.getByRole("heading", { name: "小组赛 C" }).closest("li")!;
  rerender(<Page {...scene} view={next} />);
  expect(within(group()).queryByText(name)).toBeNull();
  act(() => void vi.advanceTimersByTime(slipFlip.hold * 1000));
  expect(within(group()).getByText(name)).toBeInTheDocument();
});

it.each([
  ["地址里带着阶段", "?stage=d"],
  ["从页签点进来，地址里没有阶段", ""],
])("%s：看着抽完的，结果留在台上", (_, query) => {
  vi.useFakeTimers();
  const { scene, rerender } = open("drawing", "guest");
  rerender(<Page {...scene} query={query} key={query} />);
  const { stages } = tournamentScene("drawn").view;
  rerender(<Page {...scene} view={{ ...scene.view, stages }} query={query} key={query} />);
  act(() => void vi.advanceTimersByTime(slipFlip.hold * 1000));
  expect(screen.getByRole("region", { name: "分组抽签" })).toBeInTheDocument();
  expect(screen.getByText("全部揭晓")).toBeInTheDocument();
});

it("下一轮已经约好的，看着抽完的这一轮也先留着，换进来的人直接看下一轮", () => {
  vi.useFakeTimers();
  const { scene, rerender, unmount } = open("drawing", "guest");
  const [done] = tournamentScene("drawn").view.stages.find(({ id }) => id === "d")!.draws;
  const at = scene.view.info.endAt;
  const next = alterStage(scene.view, () => ({
    draws: [done!, { ...done!, round: "p2", status: "scheduled", revealed: 0, at }],
  }));
  rerender(<Page {...scene} view={next} />);
  act(() => void vi.advanceTimersByTime(slipFlip.hold * 1000));
  expect(screen.getByText("全部揭晓")).toBeInTheDocument();
  unmount();
  render(<Page {...scene} view={next} />);
  expect(screen.queryByText("全部揭晓")).toBeNull();
});

it("从等开始就开着页面的，第一签也念给读屏", () => {
  const { scene, rerender } = open("drawPlanned", "guest");
  const [all] = tournamentScene("drawn").view.stages.find(({ id }) => id === "d")!.draws;
  const first = all!.groups[0]![0]!;
  const next = alterStage(scene.view, ({ draws }) => ({
    draws: draws.map((draw) => ({
      ...draw,
      status: "drawing" as const,
      total: all!.total,
      revealed: 1,
      groups: all!.groups.map((group) => group.map((id) => (id === first ? id : null))),
    })),
  }));
  const spoken = () => document.querySelector(".cee-draw [aria-live=polite]")!;
  expect(spoken()).toHaveTextContent("");
  rerender(<Page {...scene} view={next} />);
  const name = scene.view.teams.find(({ id }) => id === first)!.name;
  expect(spoken()).toHaveTextContent(`${name}进小组赛 A`);
});

it("等开始时就写明共几签、由谁揭晓；抽着时写下一签去哪里、上一签是谁", () => {
  const { unmount } = open("drawPlanned", "guest");
  expect(screen.getByText("共 12 签，主办方逐个揭晓")).toBeInTheDocument();
  unmount();
  open("drawing", "guest");
  expect(screen.getByText("已揭晓 5 / 12")).toBeInTheDocument();
  expect(screen.getByText("等主办方揭下一签")).toBeInTheDocument();
  expect(screen.getByText("下一签进小组赛 C")).toBeInTheDocument();
  const [, second] = tournamentScene("drawing").view.stages.find(({ id }) => id === "d")!.draws[0]!
    .groups[1]!;
  const name = tournamentScene("drawing").view.teams.find(({ id }) => id === second)!.name;
  expect(screen.getByText(`上一签：${name}进小组赛 B`)).toBeInTheDocument();
});

it("自动揭晓时跟着读秒，两边的计数写法一样；主办方手动揭的只看按钮", () => {
  vi.useFakeTimers();
  const { scene, rerender, unmount } = open("drawing", "guest");
  const auto = (revealed: number, nextAt: number | null) =>
    alterStage(scene.view, ({ draws }) => ({
      draws: draws.map((draw) => ({ ...draw, reveal: "auto" as const, revealed, nextAt })),
    }));
  rerender(<Page {...scene} view={auto(5, Date.now() + CEE_TOURNAMENT_LIMITS.drawStepMs)} />);
  const line = () => screen.getByText(/^自动揭晓/);
  expect(screen.getByText("已揭晓 5 / 12")).toBeInTheDocument();
  expect(line()).toHaveTextContent("自动揭晓，4 秒后下一签");
  // 每秒都变的字不放进播报区。
  expect(line().closest("[aria-live], [role=status]")).toBeNull();
  act(() => void vi.advanceTimersByTime(2_000));
  expect(line()).toHaveTextContent("自动揭晓，2 秒后下一签");
  unmount();
  open("drawing", "manager");
  expect(screen.queryByText("等主办方揭下一签")).toBeNull();
  expect(screen.getByText("已揭晓 5 / 12")).toBeInTheDocument();
});

it("最后一签翻开后不再读秒，也不再等谁", () => {
  const { scene, rerender } = open("drawing", "guest");
  const [all] = tournamentScene("drawn").view.stages.find(({ id }) => id === "d")!.draws;
  const last = alterStage(scene.view, () => ({ draws: [{ ...all!, status: "done" as const }] }));
  rerender(<Page {...scene} view={last} />);
  expect(screen.queryByText(/^自动揭晓|下一签/)).toBeNull();
});

it("还没安排抽签时签位只写编号，和约好以后的空位一样", () => {
  const { scene, rerender } = open("drawPlanned", "guest");
  rerender(<Page {...scene} view={alterStage(scene.view, () => ({ draws: [] }))} />);
  const group = screen.getByRole("heading", { name: "小组赛 A" }).closest("section")!;
  expect(
    within(group)
      .getAllByRole("listitem")
      .map((slot) => slot.textContent.trim())
  ).toEqual(["1", "2", "3", "4"]);
});

it("窄屏上快开抽时先摆抽签台，赛制图让到后面；还早时照旧", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const { scene, rerender } = open("drawPlanned", "guest");
  const tableFirst = () =>
    screen
      .getByRole("region", { name: "分组抽签" })
      .compareDocumentPosition(screen.getByRole("region", { name: "赛制图" })) ===
    Node.DOCUMENT_POSITION_FOLLOWING;
  expect(tableFirst()).toBe(true);
  const later = alterStage(scene.view, ({ draws }) => ({
    draws: draws.map((draw) => ({ ...draw, at: draw.at! + 2 * 3_600_000 })),
  }));
  rerender(<Page {...scene} view={later} />);
  expect(tableFirst()).toBe(false);
});

it("约直播抽签要填晚于现在的时间，选好怎么揭晓", async () => {
  const { scene } = open("drawPlanned", "manager");
  await userEvent.click(screen.getByRole("button", { name: "改时间" }));
  const dialog = await screen.findByRole("dialog", { name: "改分组抽签" });
  await userEvent.click(within(dialog).getByRole("radio", { name: /无人值守/ }));
  await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));
  const at = scene.view.stages.find(({ id }) => id === "d")!.draws[0]!.at;
  expect(sent()).toEqual([
    ["cee.tournament.drawPlan", { ...spot(scene.view), live: { at, reveal: "auto" } }],
  ]);
});

it("直接抽要再确认一次；约好的可以取消", async () => {
  const { scene } = open("drawPlanned", "manager");
  await userEvent.click(screen.getByRole("button", { name: "不直播，直接抽" }));
  const dialog = await screen.findByRole("dialog", { name: "现在就分组抽签？" });
  expect(sent()).toEqual([]);
  await userEvent.click(within(dialog).getByRole("button", { name: "直接抽" }));
  await userEvent.click(await screen.findByRole("button", { name: "取消约定" }));
  expect(sent()).toEqual([
    ["cee.tournament.drawNow", spot(scene.view)],
    ["cee.tournament.drawPlan", { ...spot(scene.view), live: null }],
  ]);
});
