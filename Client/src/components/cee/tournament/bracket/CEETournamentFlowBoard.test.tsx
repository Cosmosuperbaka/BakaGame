import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MotionConfig } from "framer-motion";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import {
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { stubMatchMedia } from "@/test/MatchMedia";
import {
  CEETournamentScopeContext,
  useCEETournamentScopeValue,
  type TournamentMatchTarget,
} from "../CEETournamentScope";
import { CEETournamentBracketTab } from "./CEETournamentBracketTab";

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderBracket(
  moment: TournamentMoment,
  {
    role = "guest",
    query = "",
    reducedMotion = "user",
    onOpenMatch = () => {},
  }: {
    role?: TournamentRole;
    query?: string;
    reducedMotion?: "always" | "never" | "user";
    onOpenMatch?: (target: TournamentMatchTarget) => void;
  } = {}
) {
  const scene = tournamentScene(moment, role);
  function Scope() {
    const scope = useCEETournamentScopeValue(scene.view, scene.self, onOpenMatch);
    return (
      <MotionConfig reducedMotion={reducedMotion}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[`/${query}`]}>
            <CEETournamentScopeContext.Provider value={scope}>
              <CEETournamentBracketTab />
            </CEETournamentScopeContext.Provider>
          </MemoryRouter>
        </TooltipProvider>
      </MotionConfig>
    );
  }
  return { scene, ...render(<Scope />) };
}

describe("CEETournamentFlowBoard", () => {
  it("完整流程里参赛方到齐、尚未开打的第一阶段仍显示未开始", () => {
    const { scene } = renderBracket("unplaced");
    expect(scene.view.stages[0]?.status).toBe("running");
    const flow = within(screen.getByRole("region", { name: "完整对阵流程图" }));
    expect(flow.getByText("第一阶段").closest("button")).toHaveTextContent("未开始");
    expect(flow.queryByText("进行中")).toBeNull();
  });

  it("第一阶段打完后，第二阶段只把已经开题的那一组标为进行中", () => {
    renderBracket("placed");
    const flow = within(screen.getByRole("region", { name: "完整对阵流程图" }));
    expect(flow.getByText("第一阶段").closest("button")).toHaveTextContent("已结束");
    expect(flow.getByText("第二阶段·胜者组").closest("button")).toHaveTextContent("进行中");
    expect(flow.getByText("第二阶段·0-1").closest("button")).toHaveTextContent("未开始");
  });

  it("按下后移到图外松手，再移回不会误拖；丢失捕获后也停止平移", () => {
    renderBracket("unplaced");
    const board = screen.getByRole("region", { name: "完整对阵流程图" });
    Object.defineProperties(board, { scrollWidth: { value: 960 }, clientWidth: { value: 360 } });
    const mouse = { pointerType: "mouse", pointerId: 1, button: 0 };
    const start = { ...mouse, buttons: 1, clientX: 160 };
    const drag = { ...mouse, buttons: 1, clientX: 100 };

    // 垂直移出时尚未越过横向拖动阈值，图板没有捕获这次松手。
    fireEvent.pointerDown(board, start);
    fireEvent.pointerUp(document.body, { ...start, buttons: 0 });
    fireEvent.pointerMove(board, { ...drag, buttons: 0 });
    expect(board.scrollLeft).toBe(0);
    expect(board).not.toHaveAttribute("data-panning");

    fireEvent.pointerDown(board, start);
    fireEvent.pointerMove(board, drag);
    expect(board.scrollLeft).toBe(60);
    expect(board).toHaveAttribute("data-panning");
    fireEvent.lostPointerCapture(board, drag);
    expect(board).not.toHaveAttribute("data-panning");
    fireEvent.pointerMove(board, { ...drag, clientX: 40 });
    expect(board.scrollLeft).toBe(60);
  });

  it("五阶段未开打时完整展示所有阶段、场次卡、席位来源与跨阶段晋级标签", () => {
    renderBracket("unplaced");
    const flowRoot = screen.getByRole("region", { name: "完整对阵流程图" });
    const flow = within(flowRoot);
    for (const [id, name] of [
      ["o", "第一阶段"],
      ["w", "第二阶段·胜者组"],
      ["l", "第二阶段·0-1"],
      ["t", "第三阶段·1-1"],
      ["f", "决赛"],
    ] as const) {
      const zone = flowRoot.querySelector<HTMLElement>(`[data-flow-stage="${id}"]`)!;
      expect(zone.querySelector("button")).toHaveTextContent(name);
    }
    // 五个阶段共 3 + 1 + 3 + 2 + 1 = 10 场对局卡片。
    const matchCards = flow
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-label")?.includes("："));
    expect(matchCards).toHaveLength(10);

    // 决赛卡片明确写出三个上游名次来源。
    const finalBox = within(flowRoot.querySelector<HTMLElement>('[data-flow-stage="f"]')!);
    expect(finalBox.getByText("第二阶段·胜者组第 1 名")).toBeInTheDocument();
    expect(finalBox.getByText("第三阶段·1-1 第 1 名")).toBeInTheDocument();
    expect(finalBox.getByText("第三阶段·1-1 第 2 名")).toBeInTheDocument();

    // 跨阶段连线名次标签与带分提示（第一阶段→胜者组、第二阶段·0-1→第三阶段·1-1 均为前 3 名）。
    expect(flow.getAllByText("前 3 名")).toHaveLength(2);
    expect(flow.getByText("第 4–9 名")).toBeInTheDocument();
    expect(flow.getByText("第 1 名")).toBeInTheDocument();
    expect(flow.getByText("· 带 10 分")).toBeInTheDocument();
    expect(flow.getByText("第 2–3 名")).toBeInTheDocument();
    expect(flow.getByText("前 2 名")).toBeInTheDocument();
  });

  it("首轮打完后显示已入围待排队伍，悬停队伍可跨阶段聚光场次与连线", () => {
    const onOpenMatch = vi.fn();
    const { scene } = renderBracket("placed", { onOpenMatch });
    const flowRoot = screen.getByRole("region", { name: "完整对阵流程图" });
    const losersZone = flowRoot.querySelector<HTMLElement>('[data-flow-stage="l"]')!;
    expect(within(losersZone).getByText(/^已入围待排 · 6/)).toBeInTheDocument();

    // 找一支晋级到第二阶段·胜者组的队伍，悬停它在流程图里的席位。
    const winnersStage = scene.view.stages.find(({ id }) => id === "w")!;
    const teamId = winnersStage.seats[0]!.entrantId!;
    const entrantEl = flowRoot.querySelector<HTMLElement>(`[data-entrant="${teamId}"]`)!;
    fireEvent.pointerOver(entrantEl);
    const litLinks = flowRoot.querySelectorAll(`[data-entrants~="${teamId}"][data-lit]`);
    expect(litLinks.length).toBeGreaterThan(0);
    const litEntrants = flowRoot.querySelectorAll(`[data-entrant="${teamId}"][data-lit]`);
    expect(litEntrants.length).toBeGreaterThanOrEqual(2);

    // 点场次卡触发 openMatch。
    const matchBtn = within(flowRoot.querySelector<HTMLElement>('[data-flow-stage="w"]')!)
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-label")?.includes("："))!;
    fireEvent.click(matchBtn);
    expect(onOpenMatch).toHaveBeenCalledTimes(1);
  });

  it("点击待排队伍可锁定跨阶段聚光，再次点击、按 Escape 或点清除高亮均可解除", async () => {
    const { scene } = renderBracket("placed");
    const flowRoot = screen.getByRole("region", { name: "完整对阵流程图" });
    const losersStage = scene.view.stages.find(({ id }) => id === "l")!;
    const teamId = losersStage.seats[0]!.entrantId!;
    const losersZone = within(flowRoot.querySelector<HTMLElement>('[data-flow-stage="l"]')!);
    const chip = losersZone.getAllByRole("button", { pressed: false })[0]!;
    const pinnedId = chip.dataset.entrant!;

    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(
      flowRoot.querySelectorAll(`[data-entrants~="${pinnedId}"][data-lit]`).length
    ).toBeGreaterThan(0);
    expect(
      flowRoot.querySelectorAll(`[data-entrant="${pinnedId}"][data-lit]`).length
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: /^清除高亮/ })).toBeInTheDocument();

    // 悬停别处后移开，锁定高亮仍在。
    fireEvent.pointerLeave(flowRoot.firstElementChild!);
    expect(
      flowRoot.querySelectorAll(`[data-entrant="${pinnedId}"][data-lit]`).length
    ).toBeGreaterThanOrEqual(2);

    // 按 Escape 解除锁定。
    await userEvent.keyboard("{Escape}");
    expect(chip).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(screen.queryByRole("button", { name: /^清除高亮/ })).toBeNull());
    expect(flowRoot.querySelectorAll("[data-lit]")).toHaveLength(0);

    // 再次锁定后点「清除高亮」解除。
    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: /^清除高亮/ }));
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(flowRoot.querySelectorAll(`[data-entrant="${teamId}"][data-lit]`)).toHaveLength(0);

    // 再次点击同一个队伍按钮也可切换解除。
    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "false");
  });

  it("点击流程图阶段头切换当前阶段，分段控件在完整流程与仅当前阶段间平滑切换", async () => {
    renderBracket("unplaced");
    const flowRoot = screen.getByRole("region", { name: "完整对阵流程图" });
    const finalStageBtn = flowRoot.querySelector<HTMLButtonElement>(
      '[data-flow-stage="f"] button'
    )!;
    await userEvent.click(finalStageBtn);
    expect(screen.getByRole("heading", { level: 2, name: "决赛" })).toBeInTheDocument();

    const modeGroup = within(screen.getByRole("radiogroup", { name: "对阵视图" }));
    await userEvent.click(modeGroup.getByRole("radio", { name: "仅当前阶段" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "完整对阵流程图" })).toBeNull()
    );
    await userEvent.click(modeGroup.getByRole("radio", { name: "完整流程" }));
    expect(await screen.findByRole("region", { name: "完整对阵流程图" })).toBeInTheDocument();
  });

  it("窄屏应用 cee-flow-narrow 并展示上一/下一阶段导航按钮", async () => {
    stubMatchMedia(false);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderBracket("unplaced");
    const flowRoot = screen.getByRole("region", { name: "完整对阵流程图" });
    expect(flowRoot).toHaveClass("cee-flow-narrow");
    expect(scrollIntoView).not.toHaveBeenCalled();

    const nav = within(screen.getByRole("toolbar", { name: "流程图导航" }));
    const prevBtn = nav.getByRole("button", { name: "上一阶段" });
    const nextBtn = nav.getByRole("button", { name: "下一阶段" });
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(nav.getByText("1 / 5 · 第一阶段")).toBeInTheDocument();

    await userEvent.click(nextBtn);
    expect(nav.getByText("2 / 5 · 第二阶段·胜者组")).toBeInTheDocument();
    expect(prevBtn).toBeEnabled();
    expect(scrollIntoView).not.toHaveBeenCalled();

    await userEvent.click(prevBtn);
    expect(nav.getByText("1 / 5 · 第一阶段")).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("减弱动效下阶段切换、锁定聚光与视图切换仍完整可用", async () => {
    renderBracket("placed", { reducedMotion: "always" });
    const flowRoot = screen.getByRole("region", { name: "完整对阵流程图" });
    const losersZone = within(flowRoot.querySelector<HTMLElement>('[data-flow-stage="l"]')!);
    const chip = losersZone.getAllByRole("button", { pressed: false })[0]!;

    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "false");

    const modeGroup = within(screen.getByRole("radiogroup", { name: "对阵视图" }));
    await userEvent.click(modeGroup.getByRole("radio", { name: "仅当前阶段" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "完整对阵流程图" })).toBeNull()
    );
    await userEvent.click(modeGroup.getByRole("radio", { name: "完整流程" }));
    expect(await screen.findByRole("region", { name: "完整对阵流程图" })).toBeInTheDocument();
  });

  it("独立单阶段赛道不显示对阵视图切换控件也不渲染流程图", () => {
    renderBracket("playoffs", { query: "?stage=s" });
    expect(screen.queryByRole("radiogroup", { name: "对阵视图" })).toBeNull();
    expect(screen.queryByRole("region", { name: "完整对阵流程图" })).toBeNull();
  });
});
