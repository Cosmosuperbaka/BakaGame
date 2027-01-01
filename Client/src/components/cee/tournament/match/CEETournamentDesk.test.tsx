import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { matchScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentDesk } from "./CEETournamentDesk";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ pending: false });
});

const desk = (match: CEETournamentMatchView) => (
  <MemoryRouter>
    <CEETournamentDesk match={match} />
  </MemoryRouter>
);
const sent = () => send.mock.calls.map(([type, payload]) => [type, payload] as const);
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));

/** 一题刚结束、可以开下一题的裁判视角。 */
const ready = (patch: Partial<CEETournamentMatchView> = {}): CEETournamentMatchView => {
  const match = matchScene("referee");
  return {
    ...match,
    question: { ...match.question!, phase: "settled" },
    hold: null,
    startBlock: null,
    actions: { ...match.actions, start: true, void: true, award: true },
    ...patch,
  };
};

it("有人没到场时先问要不要等，确认后才带着「不等」再开一次题", async () => {
  const match = ready();
  const number = match.question!.number + 1;
  send.mockImplementationOnce(() =>
    rejectedProtocol({ code: "MATCH_WAITING", message: "阿绫不在场" })
  );
  render(desk(match));
  await press(`开始第 ${number} 题`);
  const asking = await screen.findByRole("dialog", { name: "不等他们了？" });
  expect(within(asking).getByText(/^阿绫不在场/)).toBeInTheDocument();
  expect(sent()).toEqual([
    ["cee.tournament.ruling", { ruling: { kind: "start", number, force: false } }],
  ]);
  await press("直接开题");
  expect(sent().at(-1)).toEqual([
    "cee.tournament.ruling",
    { ruling: { kind: "start", number, force: true } },
  ]);
});

describe("裁判出题的场次", () => {
  const search = [{ id: 401, name: "初音ミク", nameCn: "初音未来", imageUrl: null }];
  /** 点开出题，搜到并选中一个角色。 */
  async function choose() {
    await userEvent.click(screen.getByRole("button", { name: /^出第 \d+ 题$/ }));
    const dialog = within(await screen.findByRole("dialog"));
    const submit = dialog.getByRole("button", { name: /^出第 \d+ 题$/ });
    expect(submit).toBeDisabled();
    await userEvent.type(dialog.getByRole("combobox"), "初音");
    await userEvent.click(await screen.findByRole("option", { name: /初音未来/ }));
    await waitFor(() => expect(submit).toBeEnabled());
    return { dialog, submit };
  }
  const answering = (reply: () => unknown) =>
    send.mockImplementation((type: string) =>
      type === "cee.tournament.ruling" ? reply() : Promise.resolve({ results: search })
    );
  const rulings = () =>
    sent().flatMap(([type, payload]) => (type === "cee.tournament.ruling" ? [payload] : []));

  it("先选角色再开题，交上去的带着角色；没选之前不能提", async () => {
    answering(() => Promise.resolve({ pending: false }));
    const match = matchScene("picking");
    render(desk(match));
    const { submit } = await choose();
    await userEvent.click(submit);
    expect(rulings()).toEqual([
      {
        ruling: {
          kind: "start",
          number: (match.question?.number ?? 0) + 1,
          force: false,
          characterId: 401,
        },
      },
    ]);
  });

  it("有人没到场时留在原处，选好的角色不丢，可以不等直接出题", async () => {
    answering(() => rejectedProtocol({ code: "MATCH_WAITING", message: "阿绫不在场" }));
    render(desk(matchScene("picking")));
    const { dialog, submit } = await choose();
    await userEvent.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent("阿绫不在场");
    await userEvent.click(dialog.getByRole("button", { name: "不等了，直接出题" }));
    expect(rulings().at(-1)).toMatchObject({ ruling: { force: true, characterId: 401 } });
  });

  it("等着表态的那一项写明选的是谁，只有本场裁判的数据里才有", () => {
    const match = matchScene("pickMotion");
    const { pick } = match.motion!;
    render(desk(match));
    expect(screen.getByText(pick!.nameCn || pick!.name)).toBeInTheDocument();
    expect(screen.getByText("只有裁判看得到")).toBeInTheDocument();
  });
});

it("作废要先写原因，作废的是点开时的那一题", async () => {
  const match = ready();
  const { number } = match.question!;
  const { rerender } = render(desk(match));
  await press("作废本题");
  const submit = screen.getByRole("button", { name: "作废" });
  expect(submit).toBeDisabled();
  await userEvent.type(screen.getByRole("textbox", { name: "原因" }), " 资料有误 ");
  // 写原因的工夫，比赛已经到了下一题。
  rerender(desk({ ...match, question: { ...match.question!, number: number + 1 } }));
  await userEvent.click(submit);
  expect(sent()).toEqual([
    ["cee.tournament.ruling", { ruling: { kind: "void", number, note: "资料有误" } }],
  ]);
});

it("裁定赛果：选了谁赢、写了原因才能提，胜者排在前面", async () => {
  const match = ready();
  const [left, right] = match.entrants;
  render(desk(match));
  await press("裁定赛果");
  const submit = screen.getByRole("button", { name: "裁定" });
  expect(submit).toBeDisabled();
  await userEvent.click(screen.getByRole("radio", { name: new RegExp(`^${right!.name}胜`) }));
  expect(submit).toBeDisabled();
  await userEvent.type(screen.getByRole("textbox", { name: "原因" }), " 对方弃赛 ");
  await userEvent.click(submit);
  const ranking = [[right!.id], [left!.id]];
  expect(sent()).toEqual([
    ["cee.tournament.ruling", { ruling: { kind: "award", ranking, note: "对方弃赛" } }],
  ]);
});

it("清空已锁的系列先问一声，清的是点开时的那一题", async () => {
  const match = ready();
  const { number } = match.question!;
  const open = { ...match, actions: { ...match.actions, resetBans: true } };
  const { rerender } = render(desk(open));
  await press("清空已锁系列");
  await screen.findByRole("dialog", { name: "清空已锁的系列？" });
  expect(sent()).toEqual([]);
  rerender(desk({ ...open, question: { ...open.question!, number: number + 1 } }));
  await press("清空");
  expect(sent()).toEqual([["cee.tournament.ruling", { ruling: { kind: "resetBans", number } }]]);
});

it("打到一半换裁判：从现在这几位改起，只改这一场", async () => {
  const match = ready();
  const [kept, added] = match.staff.filter(({ roles }) => roles.includes("referee"));
  const crew = { refereeIds: [kept!.id], directorIds: null, pauseWithoutDirector: true };
  render(desk({ ...match, crew }));
  await press("换裁判与导播");
  const group = within(screen.getByRole("group", { name: "裁判" }));
  expect(group.getAllByRole("button", { pressed: true })).toHaveLength(1);
  await userEvent.click(group.getByRole("button", { name: added!.label }));
  await press("保存");
  expect(sent()).toEqual([
    [
      "cee.tournament.matchCrew",
      {
        tournamentId: match.tournamentId,
        matchId: match.id,
        crew: { ...crew, refereeIds: [kept!.id, added!.id] },
      },
    ],
  ]);
});

it("别的裁判提的裁决要自己表态，有结果之前不能提下一项", async () => {
  const match = matchScene("motion");
  const motionId = match.motion!.id;
  render(desk(match));
  expect(screen.getByRole("button", { name: /^开始第/ })).toBeDisabled();
  await press("同意");
  expect(sent()).toEqual([["cee.tournament.motionVote", { motionId, approve: true }]]);
});

it("自己提的可以撤回，不能替别人表态", async () => {
  const match = matchScene("motionAuthor");
  render(desk(match));
  expect(screen.queryByRole("button", { name: "同意" })).toBeNull();
  await press("撤回");
  expect(sent()).toEqual([["cee.tournament.motionWithdraw", { motionId: match.motion!.id }]]);
});

it("兼任导播的裁判能私下核题，切为仅导播立即移除，监看与执裁状态由服务端决定", () => {
  const scene = matchScene("referee");
  const answer = { ...matchScene("xray").question!.answer!, nameCn: "仅供裁判核对的角色" };
  const match: CEETournamentMatchView = {
    ...scene,
    duties: ["admin", "referee", "director"],
    refereeStandby: true,
    xray: false,
    question: { ...scene.question!, phase: "guessing", answer: null, refereeAnswer: answer },
  };
  const panel = (state: CEETournamentMatchView, directorOnly = false) => (
    <MemoryRouter>
      <CEETournamentDesk match={state} directorOnly={directorOnly} />
    </MemoryRouter>
  );
  const { rerender } = render(panel(match));
  const privateAnswer = screen.getByRole("region", { name: "裁判核题" });
  expect(privateAnswer).toHaveTextContent("仅裁判可见");
  expect(privateAnswer).toHaveTextContent(answer.nameCn);
  expect(screen.getByText(/监看时无需表态/)).toBeInTheDocument();
  rerender(panel({ ...match, refereeStandby: false }));
  expect(screen.getByText(/你已参与合议/)).toBeInTheDocument();
  rerender(panel(match, true));
  expect(screen.queryByText(answer.nameCn)).toBeNull();
  for (const patch of [
    { duties: ["director"] },
    { duties: ["admin"] },
    { seatId: match.seats[0]!.id },
    { xray: true },
    { question: { ...match.question!, phase: "settled" } },
  ] satisfies Partial<CEETournamentMatchView>[]) {
    rerender(panel({ ...match, ...patch }));
    expect(screen.queryByText(answer.nameCn)).toBeNull();
  }
  expect(sent()).toEqual([]);
});

it("正式对局每页先监看，收到身份推送才执裁，切到导播立即收起核题和合议", async () => {
  const source = matchScene("motion");
  const answer = { ...matchScene("xray").question!.answer!, nameCn: "核题专用角色" };
  const match: CEETournamentMatchView = {
    ...source,
    duties: ["admin", "referee", "director"],
    xray: false,
    refereeStandby: true,
    question: {
      ...matchScene("referee").question!,
      phase: "guessing",
      answer: null,
      refereeAnswer: answer,
    },
  };
  const page = (staffRole: NonNullable<CEETournamentMatchView["staffRole"]>) =>
    desk({ ...match, staffRole });
  const { rerender } = render(page("standby"));
  const role = (name: string) => screen.getByRole("radio", { name });
  const closed = () => {
    expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
    expect(screen.queryByRole("region", { name: "等裁判表态" })).toBeNull();
    expect(screen.queryByText(answer.nameCn)).toBeNull();
  };
  expect(role("裁判")).not.toBeChecked();
  expect(role("导播")).not.toBeChecked();
  expect(screen.getByText("X 光关闭")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "导播操作" })).toBeNull();
  expect(sent()).toEqual([]);
  closed();
  await userEvent.click(role("裁判"));
  expect(sent()).toEqual([["cee.tournament.matchRole", { matchId: match.id, role: "referee" }]]);
  closed();
  rerender(page("referee"));
  expect(role("裁判")).toBeChecked();
  expect(screen.getByText(answer.nameCn)).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "等裁判表态" })).toBeInTheDocument();
  expect(screen.queryByText(/监看时无需表态/)).toBeNull();
  await userEvent.click(role("导播"));
  expect(sent().at(-1)).toEqual([
    "cee.tournament.matchRole",
    { matchId: match.id, role: "director" },
  ]);
  rerender(page("director"));
  expect(role("导播")).toBeChecked();
  closed();
  expect(screen.getByRole("region", { name: "导播操作" })).toBeInTheDocument();
  rerender(desk({ ...match, xray: true, staffRole: "director" }));
  expect(screen.getByText("X 光开启，仅本场裁判和导播可提前看答案")).toBeInTheDocument();
  expect(screen.queryByText("X 光关闭")).toBeNull();
});

it("本场另行指定裁判时未获指派的管理员能换裁判，不能开题", () => {
  render(desk(ready({ duties: ["admin"] })));
  expect(screen.getByRole("button", { name: "换裁判与导播" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^开始第/ })).toBeNull();
});

it("X 光关着时先写观众此刻看不看得到答案，再写打开会怎样", () => {
  const match = matchScene("director");
  const { rerender } = render(desk(match));
  const note = () => screen.getByRole("switch", { name: /X 光/ });
  expect(note()).toHaveAccessibleDescription(
    /^现在 ?观众看不到答案 ?打开后 ?仅本场裁判和导播可提前看答案/
  );
  rerender(desk({ ...match, xray: true }));
  expect(note()).toHaveAccessibleDescription(/直播画面会显示答案.*观众在本题结束后看到答案/);
  // 即使旧规则里指定过导播公布，题目结束后也已经公开。
  const over = { ...match, question: { ...match.question!, phase: "settled" as const } };
  rerender(desk(over));
  expect(note()).toHaveAccessibleDescription(
    /^现在 ?这一题的答案已经公开 ?打开后 ?从下一题起，仅本场裁判和导播可提前看答案/
  );
  const flow = { ...match.rules.flow, reveal: "director" as const };
  rerender(desk({ ...over, rules: { ...match.rules, flow } }));
  expect(note()).toHaveAccessibleDescription(/^现在 ?这一题的答案已经公开/);
});

it("导播开 X 光；只有导播身份的人没有裁判操作", async () => {
  render(desk(matchScene("director")));
  expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
  await userEvent.click(screen.getByRole("switch", { name: /X 光/ }));
  expect(sent()).toEqual([["cee.tournament.xray", { on: true }]]);
});

it("仅当导播时隐藏裁判操作台与合议卡片，只保留导播台", () => {
  render(
    <MemoryRouter>
      <CEETournamentDesk match={matchScene("motion")} directorOnly />
    </MemoryRouter>
  );
  expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
  expect(screen.queryByRole("button", { name: "同意" })).toBeNull();
  expect(screen.getByRole("region", { name: "导播操作" })).toBeInTheDocument();
});
