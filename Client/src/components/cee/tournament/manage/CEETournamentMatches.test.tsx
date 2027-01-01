import { manage, send, sent } from "@/test/TournamentManageKit";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type {
  CEETournamentMatchDraft,
  CEETournamentMatchEntry,
  CEETournamentView,
} from "@bakagame/shared";
import { toLocalDateTimeInput } from "@/lib/DateTimeInput";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { nodeDraft, OPEN_CREW, PLAN_NOTICE } from "@/lib/tournament/Arrange";
import { locateMatch } from "@/lib/tournament/Locate";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { watched } from "@/stories/StorePresets";
import { chooseOption } from "@/test/ChooseOption";
import { deferred } from "@/test/Deferred";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const dialog = () => within(screen.getByRole("dialog"));
const press = (name: string | RegExp) => userEvent.click(dialog().getByRole("button", { name }));
/** 弹窗里换步带动画：下一步的标题出来之后，前一步还要一会儿才退场，两步上可能有同名的按钮。 */
async function step(name: string | RegExp) {
  const title = await screen.findByRole("heading", { name });
  await waitFor(() => expect(dialog().getAllByRole("heading", { level: 2 })).toHaveLength(1));
  return title;
}
const setTime = (label: RegExp, at: number) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value: toLocalDateTimeInput(at) } });
const pick = (label: string, option: string) =>
  chooseOption(dialog().getByRole("combobox", { name: label }), option);
/** 服务端回绝下一条命令，说这个原因；`matchId` 是挡着的那一场。 */
const refuse = (message: string, matchId?: string) =>
  send.mockImplementationOnce(() =>
    rejectedProtocol({ code: "INVALID_STATE", message, ...(matchId && { details: { matchId } }) })
  );
/** 点开对局页上的一行，等它的弹窗。 */
async function openRow(name: string | RegExp) {
  await userEvent.click(screen.getAllByRole("button", { name })[0]!);
  await screen.findByRole("dialog");
}
/** 打开对局页，点开第一场处在这个状态的，停在详情上。 */
async function openMatch(
  moment: TournamentMoment,
  status: CEETournamentMatchEntry["status"],
  alter?: (view: CEETournamentView) => CEETournamentView
) {
  const view = await manage(moment, "matches", alter);
  const match = view.matches.find((entry) => entry.status === status)!;
  const { title } = locateMatch(view, { nodeId: null, matchId: match.id })!;
  await openRow(new RegExp(`^${title}：`));
  return { view, match, title };
}
/** 整个赛制锁定之后才能安排赛程里的对局。 */
const locked = (view: CEETournamentView): CEETournamentView => ({ ...view, locked: true });
const membersOf = (view: CEETournamentView, team: string) => {
  const { id } = view.teams.find(({ name }) => name === team)!;
  return view.players.filter(({ teamId }) => teamId === id);
};

describe("安排待安排的一场", () => {
  /** 点开的是青空文库对纸飞机的那一场。 */
  const open = async () => {
    const view = await manage("signup", "matches", locked);
    await openRow(/^第 1 轮第 1 场：青空文库/);
    await step("安排「第 1 轮第 1 场」");
    return view;
  };
  const created = (): { match: CEETournamentMatchDraft; crew: unknown } =>
    sent("cee.tournament.matchCreate").at(-1)!.matches[0];

  it("一次定下时间、谁上场、打几局、谁执裁；挪开打时间，留的时长不变", async () => {
    const view = await open();
    const [first, ...others] = membersOf(view, "青空文库");
    const startAt = Math.floor(view.info.startAt / MINUTE) * MINUTE + 26 * HOUR;
    setTime(/^开打/, startAt);
    await press(first!.label);
    await pick("打几局", "BO3，先赢 2 局");
    await press("小岚");
    await press("阿树");
    await userEvent.click(dialog().getByRole("switch", { name: "没有导播在场就暂停" }));
    await press("安排这一场");
    const staff = (label: string) => view.staff.find((person) => person.label === label)!.id;
    const { match, crew } = created();
    expect(match).toMatchObject({ startAt, endAt: startAt + 3 * HOUR, bestOf: 3 });
    expect(match.contest).toEqual({
      mode: "node",
      nodeId: "a-r1-0",
      memberIds: [...others, ...membersOf(view, "纸飞机")].map(({ id }) => id),
    });
    expect(crew).toEqual({
      refereeIds: [staff("小岚")],
      directorIds: [staff("阿树")],
      pauseWithoutDirector: true,
    });
  });

  it("一队一个人都不上不让排；人又选满了，就记回全员", async () => {
    const view = await open();
    const team = membersOf(view, "青空文库");
    for (const { label } of team) await press(label);
    expect(dialog().getByText("「青空文库」至少要有一人上场")).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "安排这一场" })).toBeDisabled();
    for (const { label } of team) await press(label);
    await press("安排这一场");
    expect(created().match.contest).toMatchObject({ memberIds: null });
  });

  it("结束早于开打不让排", async () => {
    const view = await open();
    setTime(/^最晚打完/, view.info.startAt - 2 * HOUR);
    expect(dialog().getByText("结束时间要晚于开打时间")).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "安排这一场" })).toBeDisabled();
  });

  it("这一场的规则从它所在的阶段抄起，只记改过的那一段", async () => {
    const view = await open();
    await press("这一场的规则");
    await userEvent.click(await screen.findByRole("switch", { name: "得分与胜负" }));
    await press("增加猜中答案");
    await press("安排这一场");
    const { scoring } = view.rules;
    expect(created().match.rules).toEqual({
      scoring: { ...scoring, exactPoints: scoring.exactPoints + 1 },
    });
  });

  it("没排成时原因留在弹窗里，填过的都还在", async () => {
    await open();
    await pick("打几局", "BO5，先赢 3 局");
    refuse("这一场已经被别的管理员排好了");
    await press("安排这一场");
    expect(await dialog().findByText("这一场已经被别的管理员排好了")).toBeInTheDocument();
    await press("安排这一场");
    expect(created().match.bestOf).toBe(5);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("对阵待定时先预排", () => {
  const planned = (view: CEETournamentView) => {
    const stage = view.stages.find(({ id }) => id === "p")!;
    const node = stage.nodes.find(({ id }) => id === "p-f1-0")!;
    const draft = nodeDraft(node, stage, {
      startAt: Date.now() - 3 * HOUR,
      endAt: Date.now() - HOUR,
    });
    node.plan = {
      id: "reserved",
      title: "预排决赛",
      startAt: draft.startAt,
      endAt: draft.endAt,
      draft: { ...draft, title: "预排决赛", bestOf: 5 },
      crew: { ...OPEN_CREW, pauseWithoutDirector: true },
    };
    return view;
  };
  it("单场预排保留局数和指派，即使已知一方也不挑人", async () => {
    await manage("playoffs", "matches", (view) => {
      const node = view.stages.flatMap(({ nodes }) => nodes).find(({ id }) => id === "p-f1-0")!;
      node.slots[0]!.entrantId = view.teams[0]!.id;
      return view;
    });
    await openRow(/^总决赛：.*可预排/);
    await step("预排「总决赛」");
    expect(dialog().queryByText("出场选手")).toBeNull();
    expect(dialog().getByText(PLAN_NOTICE)).toBeInTheDocument();
    await pick("打几局", "BO3，先赢 2 局");
    await userEvent.click(dialog().getByRole("switch", { name: "没有导播在场就暂停" }));
    await press("预排这一场");
    expect(sent("cee.tournament.matchCreate").at(-1)!.matches).toMatchObject([
      {
        match: { contest: { mode: "node", nodeId: "p-f1-0", memberIds: null }, bestOf: 3 },
        crew: { pauseWithoutDirector: true },
      },
    ]);
  });
  it("待抽签和待晋级都能批量预排，名单始终留空", async () => {
    await manage("unplaced", "matches");
    await userEvent.click(screen.getByRole("button", { name: "选上全部 10 场" }));
    await userEvent.click(screen.getByRole("button", { name: "一起安排" }));
    await step("一起安排 10 场");
    expect(screen.getByRole("dialog")).toHaveTextContent(PLAN_NOTICE);
    await press("安排这 10 场");
    const { matches } = sent("cee.tournament.matchCreate").at(-1)!;
    expect(matches).toHaveLength(10);
    for (const { match } of matches)
      expect(match.contest).toMatchObject({ mode: "node", memberIds: null });
  });
  it("过期预排可改期，沿用原局数和指派，没有进场、替补、裁定或重复创建", async () => {
    const view = await manage("playoffs", "matches", planned);
    expect(screen.queryByRole("checkbox", { name: "选上「预排决赛」" })).toBeNull();
    await openRow(/^预排决赛：.*已预排/);
    expect(dialog().getByText("预排时间")).toBeInTheDocument();
    expect(dialog().getByText(/不在场就暂停/)).toBeInTheDocument();
    expect(dialog().queryByRole("button", { name: /进场|裁定|替补|延长/ })).toBeNull();
    await press("修改安排");
    await step("修改「预排决赛」");
    expect(dialog().getByText("结束时间已经过了")).toBeInTheDocument();
    expect(dialog().queryByText("出场选手")).toBeNull();
    const startAt = Math.floor(Date.now() / MINUTE) * MINUTE + 2 * HOUR;
    setTime(/^开打/, startAt);
    await press("保存");
    expect(sent("cee.tournament.matchUpdate")).toEqual([
      {
        tournamentId: view.id,
        matchId: "reserved",
        match: expect.objectContaining({
          startAt,
          endAt: startAt + 2 * HOUR,
          bestOf: 5,
          contest: { mode: "node", nodeId: "p-f1-0", memberIds: null },
        }),
      },
    ]);
    expect(sent("cee.tournament.matchCreate")).toHaveLength(0);
    expect(sent("cee.tournament.matchCrew")).toHaveLength(0);
  });
  it("可按预排编号重新指派和撤销，撤销前确认", async () => {
    const view = await manage("playoffs", "matches", planned);
    await openRow(/^预排决赛：/);
    await press("裁判与导播");
    await step("裁判与导播");
    const pause = dialog().getByRole("switch", { name: "没有导播在场就暂停" });
    expect(pause).toHaveAttribute("aria-checked", "true");
    await userEvent.click(pause);
    await press("保存");
    expect(sent("cee.tournament.matchCrew")).toEqual([
      { tournamentId: view.id, matchId: "reserved", crew: OPEN_CREW },
    ]);
    await screen.findByRole("group", { name: "管理这一场" });
    await press("撤销预排");
    const confirm = within(await screen.findByRole("dialog", { name: "撤销「预排决赛」的预排？" }));
    expect(sent("cee.tournament.matchRemove")).toHaveLength(0);
    await userEvent.click(confirm.getByRole("button", { name: "撤销预排" }));
    expect(sent("cee.tournament.matchRemove")).toEqual([
      { tournamentId: view.id, matchId: "reserved" },
    ]);
  });
  it("确认撤销期间自动生成正式对局，旧确认失效并切换到正式详情", async () => {
    await manage("playoffs", "matches", planned);
    await openRow(/^预排决赛：/);
    await press("撤销预排");
    const confirmation = { name: "撤销「预排决赛」的预排？" };
    await screen.findByRole("dialog", confirmation);
    const { view } = tournamentScene("finished", "manager");
    act(() => useCEETournamentStore.setState({ tournament: watched(view) }));
    await waitFor(() => expect(screen.queryByRole("dialog", confirmation)).toBeNull());
    expect(await screen.findByRole("button", { name: "改判" })).toBeInTheDocument();
    expect(sent("cee.tournament.matchRemove")).toHaveLength(0);
  });
});

describe("管理排好的一场", () => {
  it("改局数会退回猜比分的，保存前说清楚；存好回到详情", async () => {
    const { match, title } = await openMatch("league", "waiting");
    await press("修改安排");
    await step(`修改「${title}」`);
    expect(dialog().queryByText("改了局数，猜这一场比分的会退回")).toBeNull();
    await pick("打几局", "BO3，先赢 2 局");
    expect(dialog().getByText("改了局数，猜这一场比分的会退回")).toBeInTheDocument();
    await press("保存");
    expect(sent("cee.tournament.matchUpdate").at(-1)).toMatchObject({
      matchId: match.id,
      match: { ...match.draft, bestOf: 3 },
    });
    expect(await screen.findByRole("group", { name: "管理这一场" })).toBeInTheDocument();
  });

  it("改局数后又改回来，就不再说要退回；返回不保存", async () => {
    const { title } = await openMatch("league", "waiting");
    await press("修改安排");
    await step(`修改「${title}」`);
    await pick("打几局", "BO3，先赢 2 局");
    await pick("打几局", "照赛制的，BO1");
    expect(dialog().queryByText("改了局数，猜这一场比分的会退回")).toBeNull();
    await press("返回");
    await screen.findByRole("group", { name: "管理这一场" });
    expect(send).not.toHaveBeenCalled();
  });

  it("裁判与导播可以指定几位，全去掉就回到名单上的都可以", async () => {
    const { view, match } = await openMatch("groups", "live");
    await press("裁判与导播");
    await step("裁判与导播");
    const referees = within(dialog().getByRole("group", { name: "裁判" }));
    const toggle = (name: string) => userEvent.click(referees.getByRole("button", { name }));
    const anyone = referees.getByRole("button", { name: "名单上的都可以" });
    await toggle("小岚");
    expect(anyone).toHaveAttribute("aria-pressed", "false");
    await toggle("小岚");
    expect(anyone).toHaveAttribute("aria-pressed", "true");
    // 点人的先后不要紧，照名单的次序记。
    await toggle("周末");
    await toggle("小岚");
    await userEvent.click(
      within(dialog().getByRole("group", { name: "导播" })).getByRole("button", { name: "阿树" })
    );
    await press("保存");
    const ids = (...names: string[]) =>
      names.map((name) => view.staff.find(({ label }) => label === name)!.id);
    expect(sent("cee.tournament.matchCrew")).toEqual([
      {
        tournamentId: view.id,
        matchId: match.id,
        crew: {
          refereeIds: ids("小岚", "周末"),
          directorIds: ids("阿树"),
          pauseWithoutDirector: false,
        },
      },
    ]);
  });

  it("延长从原来的结束时间往后加，不能往前改", async () => {
    const { match } = await openMatch("groups", "live");
    await press("延长时间");
    await step("延长时间");
    setTime(/^最晚打完/, match.endAt - HOUR);
    expect(dialog().getByText("要晚于原来的时间和现在")).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "延长" })).toBeDisabled();
    await press("加 30 分钟");
    await press("延长");
    expect(sent("cee.tournament.matchExtend").at(-1)).toMatchObject({
      matchId: match.id,
      endAt: match.endAt + 30 * MINUTE,
    });
  });

  it("过了时间还没打完的，从现在起算", async () => {
    const before = Date.now();
    await openMatch("groups", "expired", (view) => ({
      ...view,
      matches: view.matches.map((match) =>
        match.status === "live"
          ? { ...match, status: "expired" as const, endAt: before - 5 * HOUR }
          : match
      ),
    }));
    await press("延长时间");
    await step("延长时间");
    await press("加 1 小时");
    await press("延长");
    const { endAt } = sent("cee.tournament.matchExtend").at(-1)!;
    expect(endAt).toBeGreaterThanOrEqual(before + HOUR);
    expect(endAt).toBeLessThanOrEqual(Date.now() + HOUR + MINUTE);
  });

  it("确认框打开后赛事失联，旧页面不能发删除命令，同一赛事重新同步后可重试", async () => {
    const { match, title } = await openMatch("league", "waiting");
    await press("删除");
    const confirm = within(await screen.findByRole("dialog", { name: `删除「${title}」？` }));
    const { tournament } = useCEETournamentStore.getState();
    act(() => useCEETournamentStore.setState({ tournament: { ...tournament, live: false } }));
    await userEvent.click(confirm.getByRole("button", { name: "删除" }));
    expect(sent("cee.tournament.matchRemove")).toEqual([]);
    expect(confirm.getByRole("button", { name: "取消" })).toBeEnabled();
    expect(await confirm.findByText(/重新同步/)).toBeVisible();
    act(() => useCEETournamentStore.setState({ tournament }));
    await userEvent.click(confirm.getByRole("button", { name: "删除" }));
    expect(sent("cee.tournament.matchRemove")).toEqual([
      { tournamentId: tournament.view!.id, matchId: match.id },
    ]);
  });

  it("删除先问一声；删不掉时原因留在确认框里，删掉了就关上", async () => {
    const { match, title } = await openMatch("league", "waiting");
    await press("删除");
    const confirm = within(await screen.findByRole("dialog", { name: `删除「${title}」？` }));
    expect(confirm.getByText(/会回到待安排/)).toBeInTheDocument();
    refuse("这一场已经开打");
    await userEvent.click(confirm.getByRole("button", { name: "删除" }));
    expect(await confirm.findByText("这一场已经开打")).toBeInTheDocument();
    await userEvent.click(confirm.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent("cee.tournament.matchRemove")).toEqual([
      { tournamentId: expect.any(String), matchId: match.id },
      { tournamentId: expect.any(String), matchId: match.id },
    ]);
  });
});

describe("裁定与改判", () => {
  it("一对一先选谁赢、写原因才能裁定；被后面的一场挡住时，给个直达", async () => {
    const { view, match } = await openMatch("groups", "live");
    await press("裁定赛果");
    await step("裁定赛果");
    expect(dialog().getByText("先选谁赢")).toBeInTheDocument();
    const [loser, winner] = match.entrantIds;
    const name = view.teams.find(({ id }) => id === winner)!.name;
    await userEvent.click(dialog().getByRole("radio", { name: new RegExp(`^${name}胜`) }));
    expect(dialog().getByText("写一下原因")).toBeInTheDocument();
    await userEvent.type(dialog().getByRole("textbox", { name: "原因" }), " 对方没有到场 ");
    const other = view.matches.find(({ id }) => id !== match.id)!;
    refuse("后面的对局已经开打", other.id);
    await press("裁定");
    await dialog().findByText("后面的对局已经开打");
    expect(sent("cee.tournament.matchAward")).toEqual([
      {
        tournamentId: view.id,
        matchId: match.id,
        ranking: [[winner], [loser]],
        note: "对方没有到场",
      },
    ]);
    await press("打开那一场");
    expect(await step(locateMatch(view, { nodeId: null, matchId: other.id })!.title)).toBeVisible();
  });

  it("混战改判从现在的名次改起：能换次序、能并列，晋级线两边要分出先后", async () => {
    const view = await manage("groups", "matches", (base) => ({
      ...base,
      stages: base.stages.map((stage) => ({
        ...stage,
        // 决赛还没打，前一轮的赛果才能改判。
        nodes: stage.nodes.map((node) =>
          node.id === "s-u2-0" ? { ...node, matchId: null, status: "ready" as const } : node
        ),
      })),
      matches: base.matches.filter(({ nodeId }) => nodeId !== "s-u2-0"),
    }));
    const match = view.matches.find(({ nodeId }) => nodeId === "s-u1-0")!;
    const nameOf = (id: string) => view.players.find((player) => player.id === id)!.label;
    const [first, second, third, last] = match.result!.ranking.flat();
    await userEvent.click(screen.getByRole("radio", { name: /^已打完/ }));
    await openRow(new RegExp(`：${nameOf(first!)} \\d+，`));
    await press("改判");
    await step("改判");
    // 前两名晋级，线上的两边不能并列。
    expect(dialog().getAllByRole("button", { name: "与上一名并列" })).toHaveLength(2);
    dialog()
      .getByRole("button", { name: new RegExp(`^调整「${nameOf(second!)}」的次序`) })
      .focus();
    await userEvent.keyboard("{ArrowUp}");
    await userEvent.click(dialog().getAllByRole("button", { name: "与上一名并列" })[1]!);
    await userEvent.type(dialog().getByRole("textbox", { name: "原因" }), "计分有误");
    await press("改判");
    expect(sent("cee.tournament.matchAward").at(-1)).toMatchObject({
      matchId: match.id,
      ranking: [[second], [first], [third, last]],
      note: "计分有误",
    });
  });
});

describe("表演赛", () => {
  it("选手和工作人员混编，几方都行；一个人只站一边，去掉一方人就空出来", async () => {
    const view = await manage("signup", "matches", locked);
    await userEvent.click(screen.getByRole("button", { name: "加一场表演赛" }));
    await step("加一场表演赛");
    const side = (nth: number) => within(dialog().getByRole("group", { name: `第 ${nth} 方` }));
    const put = (nth: number, name: string) =>
      userEvent.click(side(nth).getByRole("button", { name }));
    expect(dialog().getByText("给这场表演赛起个标题")).toBeInTheDocument();
    await userEvent.type(dialog().getByRole("textbox", { name: "标题" }), " 开幕赛 ");
    await pick("挂在哪个阶段旁边", "淘汰赛");
    await userEvent.type(side(1).getByRole("textbox", { name: "第 1 方的名字" }), "选手席");
    expect(dialog().getByText("每一方都要有名字")).toBeInTheDocument();
    await press("再加一方");
    expect(dialog().queryByRole("combobox", { name: "打几局" })).toBeNull();
    await userEvent.type(side(2).getByRole("textbox", { name: "第 2 方的名字" }), "凑数");
    await userEvent.type(side(3).getByRole("textbox", { name: "第 3 方的名字" }), "裁判席");
    const [player, extra] = view.players;
    await put(1, player!.label);
    await put(1, extra!.label);
    // 站到第 1 方的人，另外两边都不再列出来。
    expect(side(2).queryByRole("button", { name: extra!.label })).toBeNull();
    await userEvent.click(
      side(1).getByRole("button", { name: `把「${extra!.label}」从第 1 方拿掉` })
    );
    await put(2, extra!.label);
    expect(dialog().getByText("「裁判席」还没有人")).toBeInTheDocument();
    await press("去掉第 2 方");
    // 人多时按名字找；找不到会说一声。
    const search = side(2).getByRole("textbox", { name: "给第 2 方找人" });
    await userEvent.type(search, "没有这个人");
    expect(side(2).getByText("没有找到这样的人。")).toBeInTheDocument();
    await userEvent.clear(search);
    const referee = view.staff.find(({ label }) => label === "小岚")!;
    await userEvent.type(search, referee.label);
    await put(2, referee.label);
    await put(2, extra!.label);
    await press("加上这一场");
    const { match } = sent("cee.tournament.matchCreate").at(-1)!.matches[0];
    expect(match.title).toBe("开幕赛");
    expect(match.contest).toEqual({
      mode: "exhibition",
      stageId: "p",
      sides: [
        { name: "选手席", memberIds: [player!.id] },
        { name: "裁判席", memberIds: [referee.id, extra!.id] },
      ],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("对局列表", () => {
  it("能一次选上全部，也能逐场去掉；都不选时底下那条收起来", async () => {
    await manage("signup", "matches", locked);
    await userEvent.click(screen.getByRole("button", { name: "选上全部 21 场" }));
    expect(screen.getByText("选了 21 场")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("checkbox", { name: "选上「第 1 轮第 1 场」" })[0]!);
    expect(screen.getByText("选了 20 场")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "不选「小组赛 B · 第 1 轮」的 2 场" })
    );
    expect(screen.getByText("选了 18 场")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "不选了" }));
    await waitFor(() => expect(screen.queryByText(/^选了/)).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "选上全部 21 场" }));
    await userEvent.click(screen.getByRole("button", { name: "都不选" }));
    await waitFor(() => expect(screen.queryByText(/^选了/)).toBeNull());
  });

  it("一起排时可以改间隔与每场多久；间隔设成 0 就是同时开打", async () => {
    const view = await manage("signup", "matches", locked);
    await userEvent.click(
      screen.getByRole("button", { name: "选上「小组赛 A · 第 1 轮」的 2 场" })
    );
    await userEvent.click(screen.getByRole("button", { name: "一起安排" }));
    await step("一起安排 2 场");
    const startAt = Math.floor(view.info.startAt / MINUTE) * MINUTE + 30 * HOUR;
    setTime(/^第一场开打/, startAt);
    const every = dialog().getByRole("spinbutton", { name: /^每场隔多久/ });
    await userEvent.clear(every);
    await userEvent.type(every, "0{Enter}");
    await press("增加每场最多打多久");
    const minutes = Number(
      dialog().getByRole<HTMLInputElement>("spinbutton", { name: /^每场最多打多久/ }).value
    );
    await press("安排这 2 场");
    const { matches } = sent("cee.tournament.matchCreate").at(-1)!;
    expect(matches.map(({ match }: { match: CEETournamentMatchDraft }) => match)).toEqual(
      ["a-r1-0", "a-r1-1"].map((nodeId) =>
        expect.objectContaining({
          startAt,
          endAt: startAt + minutes * MINUTE,
          contest: { mode: "node", nodeId, memberIds: null },
        })
      )
    );
    await waitFor(() => expect(screen.queryByText(/^选了/)).toBeNull());
  });

  async function openBatch() {
    const view = await manage("signup", "matches", locked);
    await userEvent.click(
      screen.getByRole("button", { name: "选上「小组赛 A · 第 1 轮」的 2 场" })
    );
    await userEvent.click(screen.getByRole("button", { name: "一起安排" }));
    await step("一起安排 2 场");
    const arranged = tournamentScene("groups", "manager").view.matches.filter(
      ({ nodeId }) => nodeId === "a-r1-0" || nodeId === "a-r1-1"
    );
    return (count: number) =>
      act(() => {
        useCEETournamentStore.setState({
          tournament: watched({ ...view, matches: [...view.matches, ...arranged.slice(0, count)] }),
        });
      });
  }

  it("批量安排期间别的管理员排完所选场次，不能再提交空列表", async () => {
    const push = await openBatch();
    push(1);
    expect(dialog().getByRole("button", { name: "安排这 1 场" })).toBeEnabled();
    push(2);
    expect(dialog().queryByRole("button", { name: /安排这/ })).toBeNull();
    expect(dialog().getByText(/所选场次已变化/)).toBeInTheDocument();
    await press("返回列表");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent("cee.tournament.matchCreate")).toHaveLength(0);
  });

  it("批量安排先收到新赛况时等待自己的回执，不误报场次变化", async () => {
    const push = await openBatch();
    const done = deferred<{ matchIds: string[] }>();
    send.mockReturnValueOnce(done.promise);
    await press("安排这 2 场");
    push(2);
    expect(dialog().getByRole("heading", { name: "正在安排对局" })).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "返回列表" })).toBeDisabled();
    await act(async () => done.resolve({ matchIds: ["first", "second"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent("cee.tournament.matchCreate")).toHaveLength(1);
  });

  it("还没排赛制时，指个去处", async () => {
    await manage("signup", "matches", (view) => ({ ...view, stages: [], matches: [] }));
    expect(screen.getByText("排好赛制后才能安排对局。")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "去排赛制" }));
    expect(await screen.findByText("都不合适，自己从头搭")).toBeInTheDocument();
  });

  it("管理列表各行不再重复摆放开练习房按钮", async () => {
    await manage("signup", "matches", locked);
    expect(screen.queryByRole("button", { name: /开练习房/ })).toBeNull();
  });
});
