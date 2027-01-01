import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { clearQueries } from "@/lib/QueryCache";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import {
  awardMatch,
  finishedStats,
  tournamentScene,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { CEETournamentMatchDialog } from "./CEETournamentMatchDialog";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));
const openMatch = vi.fn();
beforeEach(() => {
  send.mockReset();
  // 打完的一场一点开就去取数据，默认当作还没回来。
  send.mockReturnValue(new Promise(() => {}));
  openMatch.mockReset();
});

const idOf = (view: CEETournamentView, nodeId: string) =>
  view.matches.find((match) => match.nodeId === nodeId)!.id;

function Shown({
  view,
  matchId,
  role,
  admin = false,
}: {
  view: CEETournamentView;
  matchId: string;
  role: TournamentRole;
  admin?: boolean;
}) {
  const { self: viewer } = tournamentScene("finished", role);
  const self = viewer && { ...viewer, admin };
  return (
    <MemoryRouter>
      <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, openMatch)}>
        <CEETournamentMatchDialog
          open
          target={{ nodeId: null, matchId }}
          origin={null}
          onClose={() => {}}
        />
      </CEETournamentScopeContext.Provider>
    </MemoryRouter>
  );
}
const show = (
  view: CEETournamentView,
  nodeId: string,
  role: TournamentRole = "guest",
  admin = false
) => {
  render(<Shown view={view} matchId={idOf(view, nodeId)} role={role} admin={admin} />);
  return within(screen.getByRole("dialog"));
};

it("开赛后改成每题清空，已结束的详情仍按开赛时的作品 BP 和胜负条件显示", () => {
  const { view } = tournamentScene("finished");
  const nodeId = "p-u1-0";
  const bans = { every: null, onOvertime: false, betweenGames: false };
  const frozenRules = {
    ...view.rules,
    scoring: { ...view.rules.scoring, bans, win: { mode: "questions" as const, count: 17 } },
  };
  const current = { ...view.rules.scoring, bans: { ...bans, every: 1 } };
  const dialog = show(
    {
      ...view,
      rules: { ...view.rules, scoring: current },
      stages: view.stages.map((stage) => ({ ...stage, rules: {} })),
      matches: view.matches.map((match) =>
        match.nodeId === nodeId ? { ...match, begun: true, overrides: {}, frozenRules } : match
      ),
    },
    nodeId
  );
  expect(dialog.getByText("（开赛时规则）")).toBeInTheDocument();
  expect(dialog.getByText(/打满 17 题/)).toBeInTheDocument();
  expect(dialog.getByText(/猜到过的系列对本方锁住/)).toBeInTheDocument();
  expect(screen.getByRole("dialog")).not.toHaveTextContent("每 1 题");
});

describe("看得出谁赢", () => {
  const { view } = tournamentScene("finished");
  const names = (id: string) => view.teams.find((team) => team.id === id)!.name;

  it("裁定的写判谁胜与原因，比分的位置是胜与负，打到几比几另外小字写", () => {
    const awarded = awardMatch(view, idOf(view, "p-u1-0"), "对手中途退赛");
    const result = awarded.matches.find(({ nodeId }) => nodeId === "p-u1-0")!.result!;
    const dialog = show(awarded, "p-u1-0");
    expect(
      dialog.getByText(`判「${names(result.ranking[0]![0]!)}」胜：对手中途退赛`)
    ).toBeInTheDocument();
    expect(dialog.getByText("胜")).toBeInTheDocument();
    expect(dialog.getByText("负")).toBeInTheDocument();
    expect(dialog.getByText(`裁定时打到 ${result.wins.join(" : ")}`)).toBeInTheDocument();
  });

  it("正常打完的胜者也有不靠颜色的标记", () => {
    const { ranking } = view.matches.find(({ nodeId }) => nodeId === "p-u1-0")!.result!;
    const mark = show(view, "p-u1-0").getByText("获胜：");
    expect(mark.closest("div")).toHaveTextContent(names(ranking[0]![0]!));
  });
});

describe("本场数据", () => {
  const { view } = tournamentScene("finished");
  const matchId = idOf(view, "p-u3-0");
  const reply = { stats: finishedStats()[matchId] };
  const open = (nodeId = "p-u3-0", shown = view) =>
    within(show(shown, nodeId).getByRole("region", { name: "本场数据" }));

  it("打完的一场点开就取各人的数据，打了几局就能分几局看；再点开不重复取", async () => {
    send.mockResolvedValue(reply);
    const stats = open();
    expect(stats.getByRole("status", { name: "正在取这一场的数据" })).toBeInTheDocument();
    expect(await stats.findByRole("radio", { name: "第 3 局" })).toBeInTheDocument();
    expect(send).toHaveBeenCalledExactlyOnceWith("cee.tournament.matchStats", {
      tournamentId: view.id,
      matchId,
    });
    cleanup();
    expect(open().getByRole("radio", { name: "第 3 局" })).toBeInTheDocument();
    expect(send).toHaveBeenCalledOnce();
  });

  it("开着的时候缓存被清空（换了账号），自己再取一次", async () => {
    send.mockResolvedValue(reply);
    const stats = open();
    await stats.findByRole("radio", { name: "第 3 局" });
    act(clearQueries);
    expect(await stats.findByRole("radio", { name: "第 3 局" })).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("没取到的写明原因，点重试再取一次", async () => {
    send.mockImplementationOnce(() =>
      rejectedProtocol({ code: "CONNECTION_LOST", message: "和服务器断开了" })
    );
    const stats = open();
    expect(await stats.findByText(/没能取到数据：和服务器断开了/)).toBeInTheDocument();
    send.mockResolvedValue(reply);
    await userEvent.click(stats.getByRole("button", { name: "重试" }));
    expect(await stats.findByRole("radiogroup", { name: "看哪一局" })).toBeInTheDocument();
  });

  it("没有数据的一场直接说明", async () => {
    send.mockResolvedValue({ stats: null });
    expect(await open().findByText("这一场没有选手数据。")).toBeInTheDocument();
  });

  it("还在打的、没开打就裁定的都不取", () => {
    const { view: playing } = tournamentScene("playoffs");
    const live = playing.matches.find(({ status }) => status === "live")!;
    render(<Shown view={playing} matchId={live.id} role="guest" />);
    expect(screen.queryByRole("region", { name: "本场数据" })).toBeNull();
    cleanup();
    const matches = view.matches.map((match) =>
      match.id === matchId ? { ...match, begun: false } : match
    );
    show(awardMatch({ ...view, matches }, matchId, "对手缺席"), "p-u3-0");
    expect(screen.queryByRole("region", { name: "本场数据" })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("删除", () => {
  const { view } = tournamentScene("finished", "manager");

  it("开过题的主办方删不了；站点管理员能删，先列出会跟着作废的", async () => {
    expect(show(view, "p-u1-0", "manager").queryByRole("button", { name: "删除" })).toBeNull();
    cleanup();
    const matchId = idOf(view, "p-u1-0");
    const later = idOf(view, "p-u2-0");
    const dialog = show(view, "p-u1-0", "manager", true);
    send.mockImplementation((type: string, payload: { force?: true }) =>
      type === "cee.tournament.matchRemove" && !payload.force
        ? rejectedProtocol({
            code: "FORCE_REQUIRED",
            message: "后面已经开打",
            details: { draws: [], matchIds: [later] },
          })
        : Promise.resolve({})
    );
    await userEvent.click(dialog.getByRole("button", { name: "删除" }));
    const asking = within(await screen.findByRole("dialog", { name: /^强行删除/ }));
    expect(asking.getAllByRole("listitem")).toHaveLength(1);
    await userEvent.click(asking.getByRole("button", { name: "强行删除" }));
    const removals = send.mock.calls.filter(([type]) => type === "cee.tournament.matchRemove");
    const base = { tournamentId: view.id, matchId };
    expect(removals.map(([, payload]) => payload)).toEqual([
      { ...base, force: undefined },
      { ...base, force: true },
    ]);
  });
});

describe("改判", () => {
  it("后面已经开打的不给改判，说明是哪一场并能直接打开", async () => {
    const { view } = tournamentScene("finished", "manager");
    const dialog = show(view, "p-u1-0", "manager");
    expect(dialog.queryByRole("button", { name: "改判" })).toBeNull();
    expect(dialog.getByText(/已经按这个赛果开打，这一场不能再改判/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "打开那一场" }));
    const next = view.stages
      .flatMap(({ nodes }) => nodes)
      .find(({ slots }) =>
        slots.some(({ source }) => source && "node" in source && source.node === "p-u1-0")
      )!;
    expect(openMatch).toHaveBeenCalledWith(
      { nodeId: null, matchId: next.matchId },
      expect.anything()
    );
  });

  it("站点管理员能强行改判：先列出后面要重来的，点头了才带着强行再交一次", async () => {
    const { view } = tournamentScene("finished", "manager");
    const dialog = show(view, "p-u1-0", "manager", true);
    await userEvent.click(dialog.getByRole("button", { name: "改判" }));
    await userEvent.type(await dialog.findByRole("textbox"), "录像复核");
    const next = idOf(view, "p-u2-0");
    send.mockImplementation((_type, payload: { force?: true }) =>
      payload.force
        ? Promise.resolve({})
        : rejectedProtocol({
            code: "FORCE_REQUIRED",
            message: "后面已经开打",
            details: { draws: [], matchIds: [next] },
          })
    );
    const form = dialog.getByRole("textbox").closest("form")!;
    await userEvent.click(within(form).getByRole("button", { name: "改判" }));
    const asking = within(await screen.findByRole("dialog", { name: "强行改判？" }));
    expect(asking.getAllByRole("listitem")).toHaveLength(1);
    await userEvent.click(asking.getByRole("button", { name: "强行改判" }));
    const awards = send.mock.calls.filter(([type]) => type === "cee.tournament.matchAward");
    expect(awards.map(([, payload]) => (payload as { force?: true }).force)).toEqual([
      undefined,
      true,
    ]);
  });

  it("被服务端拒绝时，错误旁边能直接打开挡路的那一场", async () => {
    const { view } = tournamentScene("finished", "manager");
    const last = view.stages
      .find(({ id }) => id === "p")!
      .nodes.findLast(({ matchId }) => matchId)!;
    const dialog = show(view, last.id, "manager");
    await userEvent.click(dialog.getByRole("button", { name: "改判" }));
    await userEvent.type(await dialog.findByRole("textbox"), "录像复核");
    expect(dialog.getByText(/押了这一场的会跟着重算/)).toBeInTheDocument();
    send.mockImplementation(() =>
      rejectedProtocol({
        code: "TOURNAMENT_SCHEDULE_LOCKED",
        message: "「半决赛第 1 场」已经按这个赛果排好了，先把它删掉再改判",
        details: { matchId: "blocking" },
      })
    );
    // 换步的动画里上一步的「改判」还没退场，从表单里找提交的那一个。
    const form = dialog.getByRole("textbox").closest("form")!;
    await userEvent.click(within(form).getByRole("button", { name: "改判" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("先把它删掉再改判");
    await userEvent.click(dialog.getByRole("button", { name: "打开那一场" }));
    expect(openMatch).toHaveBeenCalledWith(
      { nodeId: null, matchId: "blocking" },
      expect.anything()
    );
  });
});

describe("场次与对局操作", () => {
  function DialogHost({
    view,
    self,
    target,
  }: {
    view: CEETournamentView;
    self: ReturnType<typeof tournamentScene>["self"];
    target: { nodeId: string | null; matchId: string | null };
  }) {
    return (
      <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, openMatch)}>
        <CEETournamentMatchDialog open target={target} origin={null} onClose={() => {}} />
      </CEETournamentScopeContext.Provider>
    );
  }

  it.each([
    { byNode: false, gap: false },
    { byNode: false, gap: true },
    { byNode: true, gap: false },
  ])("替换对局不继承旧删除确认（按场次 $byNode，经过空场 $gap）", async ({ byNode, gap }) => {
    const { view, self } = tournamentScene("playoffs", "manager");
    const original = view.matches.find((match) => match.nodeId && match.status === "live")!;
    const target = { nodeId: original.nodeId, matchId: byNode ? null : original.id };
    const scene = (id: string | null) => {
      const snapshot = {
        ...view,
        stages: view.stages.map((stage) => ({
          ...stage,
          nodes: stage.nodes.map((n) => (n.id === target.nodeId ? { ...n, matchId: id } : n)),
        })),
        matches: view.matches.flatMap((m) =>
          m !== original ? [m] : id ? [{ ...m, id, status: "waiting" as const, begun: false }] : []
        ),
      };
      return (
        <MemoryRouter>
          <DialogHost view={snapshot} self={self} target={target} />
        </MemoryRouter>
      );
    };
    const { rerender } = render(scene(original.id));
    await userEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: /^删除「/ })).toBeVisible());
    if (gap) rerender(scene(null));
    rerender(scene("replacement"));
    expect(screen.queryByRole("dialog", { name: /^删除「/ })).toBeNull();
    if (byNode) expect(screen.getByRole("button", { name: "删除" })).toBeVisible();
    else expect(screen.getByText("这场对局已经被删除")).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  });

  it("失去管理身份后关闭站点管理员的强删确认，恢复权限也不能沿用", async () => {
    const { view, self } = tournamentScene("finished", "manager");
    const nodeId = "p-u1-0";
    const target = { nodeId, matchId: idOf(view, nodeId) };
    const scene = (admin: boolean) => (
      <MemoryRouter>
        <DialogHost view={view} self={{ ...self!, admin, manage: admin }} target={target} />
      </MemoryRouter>
    );
    const { rerender } = render(scene(true));
    send.mockImplementation((type: string) =>
      type === "cee.tournament.matchRemove"
        ? rejectedProtocol({
            code: "FORCE_REQUIRED",
            message: "请确认",
            details: { draws: [], matchIds: [] },
          })
        : Promise.resolve({ stats: null })
    );
    await userEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: /^强行删除/ })).toBeVisible());
    rerender(scene(false));
    expect(screen.queryByRole("dialog", { name: /^强行删除/ })).toBeNull();
    rerender(scene(true));
    expect(screen.queryByRole("dialog", { name: /^强行删除/ })).toBeNull();
    expect(send.mock.calls.filter(([type]) => type === "cee.tournament.matchRemove")).toHaveLength(
      1
    );
  });

  function openTarget(
    moment: Parameters<typeof tournamentScene>[0],
    role: TournamentRole,
    target: { nodeId: string | null; matchId: string | null }
  ) {
    const { view, self } = tournamentScene(moment, role);
    render(
      <MemoryRouter initialEntries={["/dialog"]}>
        <Routes>
          <Route path="/dialog" element={<DialogHost view={view} self={self} target={target} />} />
          <Route path={tournamentMatchPath(view.id, ":matchId")} element={<p>已进入练习房</p>} />
        </Routes>
      </MemoryRouter>
    );
    return { view, dialog: within(screen.getByRole("dialog")) };
  }

  it("对局详情与安排步骤不再各自挂开练习房按钮", () => {
    const { view } = tournamentScene("playoffs", "manager");
    const live = view.matches.find(({ status }) => status === "live")!;
    const { dialog } = openTarget("playoffs", "manager", { nodeId: live.nodeId, matchId: live.id });
    expect(dialog.queryByRole("button", { name: "开练习房" })).toBeNull();

    cleanup();
    const ready = view.stages
      .flatMap(({ nodes }) => nodes)
      .find(({ status }) => status === "ready")!;
    const { dialog: arrange } = openTarget("playoffs", "manager", {
      nodeId: ready.id,
      matchId: null,
    });
    expect(arrange.getByRole("heading", { name: "安排「败者组第 3 轮」" })).toBeInTheDocument();
    expect(arrange.queryByRole("button", { name: "开练习房" })).toBeNull();
  });

  it("未开题场次管理员可点替补进入单场替补管理", async () => {
    const { view } = tournamentScene("playoffs", "manager");
    const waiting = view.matches.find((match) => !match.begun && !match.result)!;
    const { dialog } = openTarget("playoffs", "manager", {
      nodeId: waiting.nodeId,
      matchId: waiting.id,
    });
    await userEvent.click(dialog.getByRole("button", { name: "替补" }));
    expect(await dialog.findByRole("heading", { name: "单场替补" })).toBeInTheDocument();
  });
});
