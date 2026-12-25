import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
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

it("没执裁的管理员能换裁判，不能开题", () => {
  render(desk(ready({ duties: ["admin"] })));
  expect(screen.getByRole("button", { name: "换裁判与导播" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^开始第/ })).toBeNull();
});

it("X 光关着时先写观众此刻看不看得到答案，再写打开会怎样", () => {
  const match = matchScene("director");
  const { rerender } = render(desk(match));
  const note = () => screen.getByRole("switch", { name: /X 光/ });
  expect(note()).toHaveAccessibleDescription(/^观众现在看不到答案，打开后马上看得到，双方的作答/);
  // 答案已经公开的那一题不能还说看不到；约好由导播公布的，结束了也没公开。
  const over = { ...match, question: { ...match.question!, phase: "settled" as const } };
  rerender(desk(over));
  expect(note()).toHaveAccessibleDescription(/^这一题的答案已经公开/);
  const flow = { ...match.rules.flow, reveal: "director" as const };
  rerender(desk({ ...over, rules: { ...match.rules, flow } }));
  expect(note()).toHaveAccessibleDescription(/^观众现在看不到答案/);
});

it("导播开 X 光；只有导播身份的人没有裁判操作", async () => {
  render(desk(matchScene("director")));
  expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
  await userEvent.click(screen.getByRole("switch", { name: /X 光/ }));
  expect(sent()).toEqual([["cee.tournament.xray", { on: true }]]);
});
