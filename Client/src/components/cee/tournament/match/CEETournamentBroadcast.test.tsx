import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { matchScene, signedRulings, unsolved } from "@/stories/fixtures/CEETournament";
import { CEETournamentBroadcast } from "./CEETournamentBroadcast";
import { CEETournamentDesk } from "./CEETournamentDesk";

const show = (match: CEETournamentMatchView, staff: boolean) =>
  render(
    <MemoryRouter>
      <CEETournamentBroadcast
        match={match}
        desk={staff ? <CEETournamentDesk match={match} /> : undefined}
      />
    </MemoryRouter>
  );
it("一题结束时，得分的那一方分数旁飞出加了几分，没得分的没有", () => {
  const match = matchScene("settled");
  const before = {
    ...match,
    board: {
      ...match.board,
      rows: match.board.rows.map((row, index) => (index ? row : { ...row, score: row.score - 3 })),
    },
  };
  const view = (shown: CEETournamentMatchView) => (
    <MemoryRouter>
      <CEETournamentBroadcast match={shown} />
    </MemoryRouter>
  );
  const { container, rerender } = render(view(before));
  const gains = () =>
    [...container.querySelectorAll("[data-glyph^='+']")].map((node) =>
      node.getAttribute("data-glyph")
    );
  expect(gains()).toEqual([]);
  rerender(view(match));
  expect(gains()).toEqual(["+3"]);
});

it("打完的各局小分，打到加时的写总分与加时比分，状态条带上最后一题的结果", () => {
  const match = matchScene("finished");
  show(match, false);
  const board = screen.getByRole("region", { name: "比分" });
  const extras = match.result!.games.filter(({ extra }) => extra);
  expect(extras.length).toBeGreaterThan(0);
  for (const { extra, scores } of extras) {
    const totals = scores.map((score, side) => score + extra![side]!);
    expect(board).toHaveTextContent(
      new RegExp(`局 ?${totals.join(" ?: ?")} ?加时 ?${extra!.join(" ?: ?")}`)
    );
  }
  expect(board).toHaveTextContent(`第 ${match.question!.number} 题：`);
});

it("状态条念出来是一整句，每一方的结果自成一段", () => {
  const match = { ...matchScene("settled"), autoStartAt: null };
  const [left, right] = match.entrants;
  const { number } = match.question!;
  show(match, false);
  const status = screen
    .getAllByRole("status")
    .find((node) => node.textContent.startsWith(`第 ${number} 题`))!;
  const sides = [left!, right!].map(({ name }) => `${name}(第 \\d+ 次猜中 \\+3|没猜中)，`);
  expect(status.textContent).toMatch(
    new RegExp(`^第 ${number} 题：${sides.join("")}等裁判开始第 ${number + 1} 题$`)
  );
  for (const side of sides)
    expect(within(status).getByText(new RegExp(`^${side}$`))).toBeInTheDocument();
});

it("答题时不公开作答的场次，这一题结束就摆出作答；确实没人猜的说没有人作答", () => {
  const match = matchScene("overtime");
  const hidden = /作答在这一题结束后公开/;
  const { unmount } = show(match, false);
  expect(screen.getByText(hidden)).toBeInTheDocument();
  unmount();
  const over = unsolved(match, ["miss", "miss"]);
  const settled = show(over, false);
  expect(screen.queryByText(hidden)).toBeNull();
  expect(screen.getAllByRole("region", { name: "猜测反馈" }).length).toBeGreaterThan(0);
  settled.unmount();
  show({ ...over, question: { ...over.question!, guesses: [] } }, false);
  expect(screen.getByText("这一题没有人作答。")).toBeInTheDocument();
  expect(screen.queryByText(hidden)).toBeNull();
});

it("两边对着看的作答表列宽固定，混战的那一张照旧", () => {
  const tables = () => screen.getAllByRole("table").filter((table) => table.closest("[tabindex]"));
  const { unmount } = show(matchScene("xray"), false);
  for (const table of tables()) expect(table).toHaveAttribute("data-aligned");
  unmount();
  show(matchScene("brawl"), false);
  for (const table of tables()) expect(table).not.toHaveAttribute("data-aligned");
});

const rules = () => screen.getByRole("button", { name: "本场规则" });
const isAfter = (node: Element, earlier: Element) =>
  Boolean(earlier.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);

it("开题之前，主持的人规则先收着，操作排在规则前面；只来看的人规则直接摊开", () => {
  const { unmount } = show(matchScene("beforeReferee"), true);
  expect(rules()).toHaveAttribute("aria-expanded", "false");
  expect(isAfter(rules(), screen.getByRole("button", { name: "开始第 1 题" }))).toBe(true);
  unmount();
  show(matchScene("before"), false);
  expect(rules()).toHaveAttribute("aria-expanded", "true");
});

it("混战也一样：操作不排在规则与作答后面", () => {
  const match = matchScene("brawl");
  show({ ...match, duties: ["referee"] }, true);
  expect(isAfter(rules(), screen.getByRole("region", { name: "裁判操作" }))).toBe(true);
});

it("裁过什么收在「裁判记录」里：原因谁都看得到，是谁裁的只有工作人员看得到；没裁过就没有这一项", async () => {
  const toggle = () => screen.queryByRole("button", { name: /^裁判记录/ });
  const { unmount } = show(matchScene("settled"), false);
  expect(toggle()).toBeNull();
  unmount();

  const match = matchScene("finished");
  const guest = show(match, false);
  expect(toggle()).toHaveTextContent(`裁判记录 ${match.rulings.length}`);
  await userEvent.click(toggle()!);
  const rows = () =>
    within(screen.getByRole("list", { name: "裁判记录" })).getAllByRole("listitem");
  const voided = () => rows().find((row) => row.textContent.includes("题作废"))!;
  expect(voided()).toHaveTextContent("题目里的角色有两个名字，不公平");
  expect(voided()).not.toHaveTextContent("同意");
  guest.unmount();

  show(signedRulings(match), false);
  await userEvent.click(toggle()!);
  expect(voided()).toHaveTextContent("小岚 提出，周末 同意");
});

it("X 光开着时裁判区与导播区都写明，关着或打完了不写", () => {
  const match = matchScene("xray");
  const on = () => screen.queryByText("X 光开启，仅本场裁判和导播可提前看答案");
  for (const duty of ["referee", "director"] as const) {
    const { unmount } = show({ ...match, duties: [duty] }, true);
    expect(on()).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "X 光看到的答案" })).toBeInTheDocument();
    unmount();
  }
  show({ ...match, duties: ["director"], xray: false }, true);
  expect(on()).toBeNull();
});

it("切换为按队伍或按个人精简视角时渲染竖排猜测列", async () => {
  const match = matchScene("xray");
  const { rerender } = render(
    <MemoryRouter>
      <CEETournamentBroadcast match={match} guessView="classic" />
    </MemoryRouter>
  );
  expect(screen.getAllByRole("table").length).toBeGreaterThan(0);

  rerender(
    <MemoryRouter>
      <CEETournamentBroadcast match={match} guessView="team" />
    </MemoryRouter>
  );
  await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
  expect(document.querySelector("[data-compact-view='team']")).not.toBeNull();

  rerender(
    <MemoryRouter>
      <CEETournamentBroadcast match={match} guessView="player" />
    </MemoryRouter>
  );
  await waitFor(() =>
    expect(document.querySelector("[data-compact-view='player']")).not.toBeNull()
  );
});

it("观众能分清 X 光开关，结题才看到答案，实时猜测表始终保留", () => {
  const open = matchScene("xray");
  const closed = {
    ...open,
    xray: false,
    seatId: null,
    duties: [],
    question: { ...open.question!, answer: null },
  };
  const view = (match: CEETournamentMatchView) => (
    <MemoryRouter>
      <CEETournamentBroadcast match={match} />
    </MemoryRouter>
  );
  const { rerender } = render(view(closed));
  expect(screen.getByText("X 光关闭")).toBeInTheDocument();
  expect(screen.getByText("本题结束后公布答案")).toBeInTheDocument();
  expect(screen.getAllByRole("table").length).toBeGreaterThan(0);
  rerender(view({ ...closed, xray: true }));
  expect(screen.queryByText("X 光关闭")).toBeNull();
  expect(screen.getByText("X 光开启")).toBeInTheDocument();
  expect(screen.getByText("仅裁判和导播可提前查看")).toBeInTheDocument();
  expect(screen.getByText("本题结束后公布答案")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "X 光看到的答案" })).toBeNull();
  expect(screen.getAllByRole("table").length).toBeGreaterThan(0);
  const settled = matchScene("settled");
  rerender(view({ ...settled, xray: true, seatId: null, duties: [] }));
  expect(screen.queryByText("本题结束后公布答案")).toBeNull();
  expect(
    screen.getByRole("region", { name: `第 ${settled.question!.number} 题的答案` })
  ).toBeInTheDocument();
});

it("开 X 光不改变观众延迟查看作答的设置", () => {
  show({ ...matchScene("overtime"), xray: true, seatId: null, duties: [] }, false);
  expect(screen.getByText("X 光开启")).toBeInTheDocument();
  expect(screen.getByText(/作答在这一题结束后公开/)).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "猜测反馈" })).toBeNull();
});
