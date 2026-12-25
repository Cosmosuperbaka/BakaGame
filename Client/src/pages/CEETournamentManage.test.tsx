import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CEETournamentSelfView,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_FORMATS } from "@bakagame/shared/values";
import { TooltipProvider } from "@/components/ui/Tooltip";
import {
  TOURNAMENT_LOBBY_PATH,
  tournamentManagePath,
  type TournamentManagePart,
} from "@/lib/tournament/Labels";
import { draftOf } from "@/lib/tournament/StageDraft";
import { useCEEStore } from "@/stores/UseCEEStore";
import {
  ceeTournamentDraftKey,
  useCEETournamentDraftStore,
} from "@/stores/UseCEETournamentDraftStore";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { deferred } from "@/test/Deferred";
import CEETournamentPage from "./CEETournamentPage";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

// 每条都是在整页上一步步点，机器忙的时候要好几秒。
vi.setConfig({ testTimeout: 20_000 });
// 管理页按需加载，先装好，不算进第一条用例的时间。
beforeAll(() => import("@/components/cee/tournament/manage/CEETournamentManageTab"), 60_000);

const original = useCEEStore.getState().showToast;
const visited = new Set<string>();
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
  visited.clear();
  useCEETournamentDraftStore.setState({ drafts: {} });
  useCEEStore.setState({ showToast: vi.fn() });
  return () => useCEEStore.setState({ showToast: original });
});

/** 每改写一次地址都换一个 key，数得出写了几次。 */
function Visits() {
  visited.add(useLocation().key);
  return null;
}

async function manage(
  moment: TournamentMoment,
  part: TournamentManagePart,
  alter: (view: CEETournamentView) => CEETournamentView = (view) => view,
  selfOf: (view: CEETournamentView, self: CEETournamentSelfView) => CEETournamentSelfView = (
    _view,
    self
  ) => self
) {
  const { view: base, self: manager } = tournamentScene(moment, "manager");
  const view = alter(base);
  const self = selfOf(view, manager);
  presetCEE({ connected: true });
  presetCEETournament({ tournament: watched(view), self });
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[tournamentManagePath(view.id, part)]}>
        <Visits />
        <Routes>
          <Route
            path={`${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`}
            element={<CEETournamentPage />}
          />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  await screen.findByRole("tablist", { name: "管理赛事" });
  return view;
}
const sent = (type: string) =>
  send.mock.calls.flatMap(([sentType, payload]) => (sentType === type ? [payload] : []));

describe("赛制图", () => {
  it("改名字时地址只写一次；保存把整张图连同看到的版本发出去", async () => {
    const view = await manage("signup", "format");
    const name = screen.getByRole("textbox", { name: "阶段名字" });
    const before = visited.size;
    await userEvent.clear(name);
    await userEvent.type(name, "预选赛 A");
    expect(visited.size - before).toBeLessThanOrEqual(1);
    await userEvent.click(screen.getByRole("button", { name: "保存赛制" }));
    const [first, ...rest] = draftOf(view.stages);
    expect(sent("cee.tournament.stages")).toEqual([
      {
        tournamentId: view.id,
        revision: view.revision,
        stages: [{ ...first, name: "预选赛 A" }, ...rest],
      },
    ]);
  });

  it("每场前几名胜出一改，凑不出来的「打到几强」换成最近的一档", async () => {
    // 十六人四人一场、两人晋级，打到剩八人；改成每场三人晋级后，第一轮就剩十二人。
    const solo = (stage: CEETournamentStageView): CEETournamentStageView => ({
      ...stage,
      entries: [{ kind: "seeds", count: 16, entrantIds: [] }],
      format: {
        kind: "single",
        size: 4,
        keep: 2,
        until: 8,
        bestOf: 1,
        finalBestOf: 1,
        thirdPlace: false,
      },
    });
    await manage("signup", "format", (view) => ({
      ...view,
      stages: view.stages.filter(({ unit }) => unit === "solo").map(solo),
    }));
    expect(screen.getByRole("combobox", { name: "打到哪里为止" })).toHaveTextContent("打到剩 8 强");
    await userEvent.click(screen.getByRole("button", { name: "增加每场前几名胜出" }));
    expect(screen.getByRole("combobox", { name: "打到哪里为止" })).toHaveTextContent("打到剩 9 强");
    expect(screen.getByRole("button", { name: "保存赛制" })).toBeEnabled();
  });
});

describe("手机上的赛制图", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    return () => vi.unstubAllGlobals();
  });
  const steps = () => within(screen.getByRole("list", { name: "正在编辑的赛制图" }));

  it("按先后竖着排，写明打完去哪；点加号在后面接一个", async () => {
    await manage("signup", "format");
    const exits = () => steps().getAllByText(/进「/);
    expect(exits().map(({ textContent }) => textContent)).toEqual([
      "前 4 名进「淘汰赛」",
      "前 4 名进「淘汰赛」",
    ]);
    const count = () => steps().getAllByRole("button", { name: /后面接一个阶段/ }).length;
    const before = count();
    await userEvent.click(steps().getByRole("button", { name: "在「淘汰赛」后面接一个阶段" }));
    // 接好就拉开新阶段的面板；面板开着时底下的列表读屏读不到，先关上。
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "关闭面板" })
    );
    await waitFor(() => expect(count()).toBe(before + 1));
    expect(exits()).toHaveLength(3);
  });
});

describe("提醒", () => {
  it("要处理的与提醒分开列，点哪条去哪个阶段；每一条都写在卡上", async () => {
    // 小组赛 B 的席位空一个，补齐才能开打；淘汰赛从小组第 2 名开始收：第 1 名没有去处，只是提醒。
    await manage("signup", "format", (view) => ({
      ...view,
      stages: view.stages.map((stage) => ({
        ...stage,
        entries: stage.entries.map((entry) =>
          entry.kind === "ranks"
            ? { ...entry, ranks: entry.ranks.slice(1) }
            : stage.name === "小组赛 B"
              ? { ...entry, entrantIds: entry.entrantIds.slice(1) }
              : entry
        ),
      })),
    }));
    const name = () => screen.getByRole("textbox", { name: "阶段名字" });
    expect(name()).toHaveValue("小组赛 A");
    const trigger = screen.getByRole("button", { name: /^1 处要处理\s*2 处提醒$/ });
    // 顶部清单说的是同一件事。
    expect(screen.getByRole("link", { name: /「小组赛 B」还差 1 支队伍/ })).toBeInTheDocument();
    await userEvent.click(trigger);
    const notes = within(await screen.findByRole("dialog"));
    const entries = () =>
      notes.getAllByRole("heading").map((heading) => [
        heading.textContent,
        ...within(heading.parentElement!)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ]);
    expect(entries()).toEqual([
      ["补齐才能开打", "小组赛 B还差 1 支队伍"],
      ["可以先不管", "小组赛 A第 1 名没有去处", "小组赛 B第 1 名没有去处"],
    ]);
    await userEvent.click(notes.getByRole("button", { name: /小组赛 B\s*第 1 名没有去处/ }));
    // 面板换成另一个阶段时有一段交替。
    await waitFor(() => expect(name()).toHaveValue("小组赛 B"));
    const chart = within(screen.getByRole("region", { name: "正在编辑的赛制图" }));
    expect(chart.getAllByText("第 1 名没有去处")).toHaveLength(2);
    expect(chart.getAllByText("还差 1 支队伍")).toHaveLength(1);
  });
});

describe("整张赛制图的问题", () => {
  it("总场数超了不归哪个阶段：写在图上方，不让存", async () => {
    // 两个三十二人的单循环，各四百九十六场。
    const league = (stage: CEETournamentStageView, index: number): CEETournamentStageView => ({
      ...stage,
      unit: "solo",
      pairing: "seeded",
      rules: {},
      entries: [{ kind: "seeds", count: 32, entrantIds: [] }],
      format: { ...CEE_TOURNAMENT_FORMATS.league },
      name: `循环 ${index + 1}`,
    });
    await manage("signup", "format", (view) => ({
      ...view,
      stages: view.stages.slice(0, 2).map(league),
    }));
    expect(screen.getByText(/超过了 512 场的上限/)).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "阶段名字" }), "甲");
    expect(screen.getByRole("button", { name: "保存赛制" })).toBeDisabled();
  });
});

describe("人员", () => {
  it("管理员改自己那一行：管理员身份点不掉，也没有移出名单与改绑账号", async () => {
    const adminOf = (view: CEETournamentView) =>
      view.members.find(({ staff }) => staff.includes("admin"))!;
    const view = await manage("playoffs", "people", undefined, (current, self) => ({
      ...self,
      own: false,
      member: adminOf(current),
    }));
    const { label } = adminOf(view);
    const row = within(screen.getByText(label, { selector: "li *" }).closest("li")!);
    expect(row.getByText("管理员")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `修改「${label}」` }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "管理员" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "裁判" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "移出名单" })).toBeNull();
    expect(within(dialog).queryByRole("textbox", { name: "绑定的 QQ 号" })).toBeNull();
  });

  it("别的管理员点开创建者那一行：没有移出名单与改绑账号", async () => {
    const view = await manage("playoffs", "people", undefined, (current, self) => ({
      ...self,
      own: false,
      member: current.members.find(({ creator, staff }) => !creator && staff.length > 0)!,
    }));
    const { label } = view.members.find(({ creator }) => creator)!;
    await userEvent.click(screen.getByRole("button", { name: `修改「${label}」` }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("textbox", { name: "参赛名" })).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "移出名单" })).toBeNull();
    expect(dialog.queryByRole("textbox", { name: "绑定的 QQ 号" })).toBeNull();
  });

  it("一次加好几个人：先说差什么，有错的行单独列在前面，改好才能加", async () => {
    const view = await manage("signup", "people");
    await userEvent.click(screen.getByRole("button", { name: "加人" }));
    const dialog = within(await screen.findByRole("dialog"));
    const submit = () => dialog.getByRole("button", { name: /^加入/ });
    expect(dialog.getByText("先填至少一个人")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    const names = dialog.getByRole("textbox", { name: "名单" });
    await userEvent.type(names, "700001 一号{enter}700002");
    expect(dialog.getByText("还有 1 行要改")).toBeInTheDocument();
    expect(within(dialog.getByRole("list", { name: "要改的" })).getAllByRole("listitem")).toEqual([
      expect.objectContaining({ textContent: expect.stringContaining("700002") }),
    ]);
    await userEvent.type(names, " 二号");
    expect(dialog.queryByRole("list", { name: "要改的" })).toBeNull();
    await userEvent.click(submit());
    expect(sent("cee.tournament.rosterAdd")).toEqual([
      {
        tournamentId: view.id,
        entries: [
          expect.objectContaining({ qqNumber: "700001", label: "一号" }),
          expect.objectContaining({ qqNumber: "700002", label: "二号" }),
        ],
      },
    ]);
  });

  it("通过报名时，想去的队伍已经有了就直接分进去", async () => {
    const view = await manage("signup", "people");
    const pending = view.members.find(({ player, teamWish }) => player === "pending" && teamWish)!;
    const list = within(screen.getByRole("region", { name: "待审核的报名" }));
    const row = within(list.getByText(pending.label).closest("li")!);
    expect(row.getByText(`想去「${pending.teamWish}」，通过后直接分进去`)).toBeInTheDocument();
    await userEvent.click(row.getByRole("button", { name: "通过" }));
    expect(sent("cee.tournament.member")).toEqual([
      expect.objectContaining({
        memberId: pending.id,
        player: "approved",
        teamId: view.teams.find(({ name }) => name === pending.teamWish)!.id,
      }),
    ]);
  });
});

describe("对局", () => {
  it("每一行都念得到比分、打到哪和状态", async () => {
    await manage("playoffs", "matches");
    const rows = screen
      .getAllByRole("button", { name: /，正在打/ })
      .map((row) => row.getAttribute("aria-label"));
    expect(rows.length).toBeGreaterThan(0);
    for (const label of rows) expect(label).toMatch(/ \d+.*，第 \d+ (局|题)/);
  });

  it("勾上几场一起排：依次隔开，指定的裁判每一场都带上", async () => {
    const view = await manage("drawn", "matches");
    await userEvent.click(screen.getAllByRole("button", { name: /^选上「.+」的 \d+ 场$/ })[0]!);
    await userEvent.click(await screen.findByRole("button", { name: "一起安排" }));
    const dialog = within(await screen.findByRole("dialog"));
    const referee = view.staff.find(({ roles }) => roles.includes("referee"))!;
    await userEvent.click(dialog.getAllByRole("button", { name: referee.label })[0]!);
    await userEvent.click(dialog.getByRole("button", { name: /安排这 \d+ 场/ }));
    await waitFor(() => expect(sent("cee.tournament.matchCreate")).toHaveLength(1));
    const { matches } = sent("cee.tournament.matchCreate")[0];
    expect(matches.length).toBeGreaterThan(1);
    const starts = matches.map(({ match }: { match: { startAt: number } }) => match.startAt);
    expect(starts.slice(1).map((at: number, index: number) => at - starts[index]!)).toEqual(
      starts.slice(1).map(() => 60 * 60_000)
    );
    for (const { crew } of matches) expect(crew.refereeIds).toEqual([referee.id]);
  });
});

describe("规则", () => {
  it("没保存的切走再回来还在；放弃要先确认，放弃后回到原样", async () => {
    const view = await manage("signup", "rules");
    const { win } = view.rules.scoring;
    const target = win.mode === "matchPoint" ? win.target : NaN;
    const field = () => screen.getByRole("spinbutton", { name: /^赛点/ });
    expect(field()).toHaveValue(String(target));
    await userEvent.click(screen.getByRole("button", { name: "增加赛点" }));
    await userEvent.click(screen.getByRole("tab", { name: /人员/ }));
    await userEvent.click(screen.getByRole("tab", { name: /规则/ }));
    expect(field()).toHaveValue(String(target + 1));
    await userEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    const confirm = within(await screen.findByRole("dialog", { name: "放弃这些修改？" }));
    await userEvent.click(confirm.getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(field()).toHaveValue(String(target)));
    expect(screen.getByRole("button", { name: "保存规则" })).toBeDisabled();
    expect(send).not.toHaveBeenCalledWith("cee.tournament.rules", expect.anything());
  });

  const startSync = async () => {
    const synced = deferred<object>();
    send.mockImplementation((type: string) =>
      type === "cee.tournament.directoryImport" ? synced.promise : Promise.resolve({})
    );
    await userEvent.click(screen.getByRole("switch", { name: "使用 Bangumi 目录" }));
    await userEvent.type(screen.getByRole("textbox", { name: "目录编号" }), "321");
    await userEvent.click(screen.getByRole("button", { name: "同步目录" }));
    return () => act(async () => synced.resolve({ subjectIds: [1, 2], missingSubjectIds: [] }));
  };

  it("目录要同步上一阵：期间改的照样留着，好了再换上", async () => {
    const view = await manage("signup", "rules");
    const { maxAttempts } = view.rules.settings;
    const finish = await startSync();
    await userEvent.click(screen.getByRole("button", { name: "增加猜测次数" }));
    await finish();
    expect(screen.getByText("已同步 2 部作品")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存规则" }));
    expect(sent("cee.tournament.rules")[0].rules.settings).toMatchObject({
      useIndex: true,
      indexId: 321,
      maxAttempts: maxAttempts + 1,
    });
  });

  it("目录同步好时已经切去看别的：不替他换上，说一声回去再点", async () => {
    const view = await manage("signup", "rules");
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    const finish = await startSync();
    await userEvent.click(screen.getByRole("tab", { name: /人员/ }));
    await finish();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("目录 321 同步好了"),
      "info"
    );
    const { drafts } = useCEETournamentDraftStore.getState();
    const { list, at } = drafts[ceeTournamentDraftKey(view.id, "rules")]!;
    expect(list[at]!.value).toMatchObject({ settings: { indexId: view.rules.settings.indexId } });
  });
});

describe("信息", () => {
  it("邀请码的页签只数还没用掉的，在哪个页签都一样", async () => {
    const view = await manage("signup", "people", (base) => ({
      ...base,
      invites: base.invites.map((invite, index) =>
        index ? invite : { ...invite, memberId: base.players[0]!.id }
      ),
    }));
    const left = view.invites.length - 1;
    const option = () => screen.getByRole("radio", { name: `邀请码${left}` });
    expect(option()).not.toBeChecked();
    await userEvent.click(option());
    expect(option()).toBeChecked();
  });

  it("改成不收报名后，收起来的截止时间不再拦着保存", async () => {
    const view = await manage("signup", "info", ({ info, ...view }) => ({
      ...view,
      info: { ...info, registration: { ...info.registration, mode: "open" } },
    }));
    const { startAt } = view.info;
    const { put } = useCEETournamentDraftStore.getState();
    const registration = { ...view.info.registration, mode: "closed", until: startAt + 1 };
    act(() =>
      put(ceeTournamentDraftKey(view.id, "info"), {
        list: [{ value: view.info }, { value: { ...view.info, registration } }],
        at: 1,
        base: JSON.stringify(view.info),
        revision: view.revision,
        stored: null,
        refused: false,
        dirty: true,
      })
    );
    await userEvent.click(screen.getByRole("button", { name: "保存信息" }));
    expect(sent("cee.tournament.info")[0].info.registration).toMatchObject({
      mode: "closed",
      until: null,
    });
  });

  it("带着没保存的修改把赛事删掉：草稿一起丢，不再拦着关页面", async () => {
    await manage("signup", "rules", (view) => ({ ...view, matches: [] }));
    await userEvent.click(screen.getByRole("button", { name: "增加赛点" }));
    await userEvent.click(screen.getByRole("tab", { name: /信息/ }));
    await userEvent.click(screen.getByRole("button", { name: "删除这个赛事" }));
    const confirm = within(await screen.findByRole("dialog", { name: /^删除「/ }));
    await userEvent.click(confirm.getByRole("button", { name: "删除赛事" }));
    await waitFor(() => expect(useCEETournamentDraftStore.getState().drafts).toEqual({}));
  });
});
