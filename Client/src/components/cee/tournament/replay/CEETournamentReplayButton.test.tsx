import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { useCEEStore } from "@/stores/UseCEEStore";
import { deferred } from "@/test/Deferred";
import { stubMatchMedia } from "@/test/MatchMedia";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { siteOrigin } from "@/lib/SiteOrigin";
import { tournamentMatchPath, tournamentPath, tournamentReplayPath } from "@/lib/tournament/Labels";
import { matchNameText, matchViewName } from "@/lib/tournament/Locate";
import { replayScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentReplayButton } from "./CEETournamentReplayButton";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const { log, questions } = replayScene("duel");
const target = { tournamentId: log.match.tournamentId, matchId: log.match.id };
const showToast = vi.fn();
const original = useCEEStore.getState().showToast;
const button = () => screen.getByRole("button", { name: "看回放" });
const own = tournamentMatchPath(target.tournamentId, target.matchId);
function Address() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}
const page = (route: string, source = target) => (
  <MemoryRouter initialEntries={[route]}>
    <CEETournamentReplayButton {...source} />
    <Address />
  </MemoryRouter>
);
const show = (route = tournamentPath(target.tournamentId, "bracket")) => render(page(route));
const address = () => document.querySelector("output")!.textContent;
const at = (number: number) => tournamentReplayPath(target.tournamentId, target.matchId, number);
const theater = async () => {
  // 照链接打开时先显示遮罩，等播放器真正挂上后再操作。
  const dialog = await screen.findByRole("dialog", { name: "对局回放" });
  await within(dialog).findByRole("combobox", { name: "选择题" });
  return dialog;
};

beforeEach(() => {
  stubMatchMedia(true);
  showToast.mockReset();
  useCEEStore.setState({ showToast });
  send.mockReset().mockImplementation(async (type: string, payload: { number?: number }) => {
    if (type === "cee.tournament.matchLog") return log;
    if (type === "cee.tournament.matchQuestion")
      return questions.find(({ number }) => number === payload.number);
    return { imageUrl: undefined };
  });
});
afterEach(() => {
  useCEEStore.setState({ showToast: original });
  vi.unstubAllGlobals();
});

it("从第一题开场，只取眼前与下一题；合上后焦点回到按钮", async () => {
  show();
  fireEvent.click(button());
  const shown = await theater();
  expect(within(shown).getByRole("combobox", { name: "选择题" })).toHaveTextContent("第 1 题");
  const asked = () =>
    send.mock.calls.flatMap(([type, payload]) =>
      type === "cee.tournament.matchQuestion" ? [payload] : []
    );
  await waitFor(() => expect(asked()).toHaveLength(2));
  expect(asked()).toEqual([
    { ...target, number: 1 },
    { ...target, number: 2 },
  ]);
  // 底下是别的页面，不动它的地址。
  expect(address()).toBe(tournamentPath(target.tournamentId, "bracket"));
  fireEvent.click(within(shown).getByRole("button", { name: "退出回放" }));
  // 等放映层退场演完，机器忙时会慢。
  await waitFor(() => expect(button()).toHaveFocus(), { timeout: 4000 });
});

it("取不到时照服务端的说法提示，按钮恢复可点", async () => {
  send.mockImplementation(() =>
    rejectedProtocol({ code: "RATE_LIMITED", message: "操作太频繁，请稍后再试" })
  );
  show();
  fireEvent.click(button());
  await waitFor(() => expect(showToast).toHaveBeenCalledWith("操作太频繁，请稍后再试", "error"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button()).toBeEnabled();
});

it("对局页的地址带着题号就直接打开停在那一题，换题跟着变，退出就去掉", async () => {
  show(at(2));
  const shown = await theater();
  expect(within(shown).getByRole("combobox", { name: "选择题" })).toHaveTextContent("第 2 题");
  expect(within(shown).getByRole("button", { name: "播放" })).toBeInTheDocument();
  expect(address()).toBe(at(2));
  fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
  await waitFor(() => expect(address()).toBe(at(3)));
  fireEvent.click(within(shown).getByRole("button", { name: "退出回放" }));
  await waitFor(() => expect(address()).toBe(own));
});

it("照链接打开的第一帧就盖严，取齐了原地换成放映：底下的赛果不会先露出来", async () => {
  let arrive = () => {};
  const respond = send.getMockImplementation()!;
  send.mockImplementation((type: string, payload: { number?: number }) =>
    type === "cee.tournament.matchLog"
      ? new Promise((resolve) => {
          arrive = () => resolve(log);
        })
      : respond(type, payload)
  );
  show(at(2));
  const cover = screen.getByRole("dialog", { name: "对局回放" });
  expect(cover.style.opacity).not.toBe("0");
  expect(within(cover).getByRole("status")).toBeInTheDocument();
  arrive();
  expect(await within(cover).findByRole("combobox", { name: "选择题" })).toHaveTextContent(
    "第 2 题"
  );
});

it("照链接打开却取不到：撤掉盖着的那层，说明原因，按钮还能再试", async () => {
  send.mockImplementation(() =>
    rejectedProtocol({ code: "RATE_LIMITED", message: "操作太频繁，请稍后再试" })
  );
  show(at(2));
  expect(screen.getByRole("dialog", { name: "对局回放" })).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 4000 });
  expect(showToast).toHaveBeenCalledWith("操作太频繁，请稍后再试", "error");
  expect(button()).toBeEnabled();
  // 题号还在地址上，刷新就能再试。
  expect(address()).toBe(at(2));
});

async function leaveWhileLoading() {
  // 只挂起取题接口，确保它返回时不再等播放器模块。
  await import("./CEETournamentReplayTheater");
  const reply = deferred<typeof log>();
  send.mockReturnValueOnce(reply.promise);
  show(at(2));
  const cover = screen.getByRole("dialog", { name: "对局回放" });
  expect(within(cover).getByRole("status")).toBeInTheDocument();
  fireEvent.keyDown(cover, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 4000 });
  expect(address()).toBe(own);
  return reply;
}

it.each(["成功", "失败"])("直链加载时退出，旧请求%s后不再打开放映或报错", async (outcome) => {
  const reply = await leaveWhileLoading();
  await act(async () => {
    if (outcome === "成功") reply.resolve(log);
    else reply.reject(new Error("过期的失败"));
  });
  expect(showToast).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(address()).toBe(own);
  expect(button()).toBeEnabled();
});

it("退出后立即重开，前一次应答不能结束新的加载", async () => {
  const old = await leaveWhileLoading();
  const current = deferred<typeof log>();
  send.mockReturnValueOnce(current.promise);
  expect(button()).toBeEnabled();
  fireEvent.click(button());
  await act(async () => old.resolve(log));
  expect(button()).toBeDisabled();
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => current.resolve(log));
  const dialog = await theater();
  expect(within(dialog).getByRole("combobox", { name: "选择题" })).toHaveTextContent("第 1 题");
});

it("还在取上一场回放时切到别的赛事，同编号的对局也要重新取", async () => {
  const route = tournamentPath(target.tournamentId, "bracket");
  const { rerender } = show(route);
  const old = deferred<typeof log>();
  send.mockReturnValueOnce(old.promise);
  fireEvent.click(button());
  const next = { ...target, tournamentId: "other" };
  rerender(page(route, next));
  expect(button()).toBeEnabled();
  await act(async () => old.resolve(log));
  expect(screen.queryByRole("dialog")).toBeNull();
  send.mockResolvedValueOnce({ ...log, match: { ...log.match, tournamentId: next.tournamentId } });
  fireEvent.click(button());
  await theater();
  expect(send).toHaveBeenCalledWith("cee.tournament.matchLog", next);
});

it("已取到的本场可以直接重看，换对局要重新取回放", async () => {
  const route = tournamentPath(target.tournamentId, "bracket");
  const { rerender } = show(route);
  const close = async () => {
    fireEvent.click(within(await theater()).getByRole("button", { name: "退出回放" }));
    await waitFor(() => expect(button()).toHaveFocus(), { timeout: 4000 });
  };
  const requests = () =>
    send.mock.calls.flatMap(([type, payload]) =>
      type === "cee.tournament.matchLog" ? [payload] : []
    );
  fireEvent.click(button());
  await close();
  fireEvent.click(button());
  await close();
  expect(requests()).toEqual([target]);
  const next = { ...target, matchId: "another" };
  rerender(page(route, next));
  send.mockResolvedValueOnce({ ...log, match: { ...log.match, id: next.matchId } });
  fireEvent.click(button());
  await theater();
  expect(requests()).toEqual([target, next]);
});

it("题号超出去的停在最后一题，写得不对的不打开", async () => {
  const { unmount } = show(at(999));
  const label = `第 ${log.questions.at(-1)!.number} 题`;
  expect(within(await theater()).getByRole("combobox", { name: "选择题" })).toHaveTextContent(
    label
  );
  unmount();
  send.mockClear();
  show(`${own}?replay=abc`);
  expect(send).not.toHaveBeenCalled();
});

it("别处打开的回放，复制出来的也是对局页的地址", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  show();
  fireEvent.click(button());
  const shown = await theater();
  fireEvent.click(within(shown).getByRole("button", { name: "复制这一题的链接" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${siteOrigin()}${at(1)}`));
});

it("选题的菜单只写第几题，打开「X 光」才写第几局与比分", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView"));
  show(at(2));
  const shown = await theater();
  const { number, game, scores } = log.questions[1]!;
  const option = async () => {
    fireEvent.keyDown(within(shown).getByRole("combobox", { name: "选择题" }), { key: "Enter" });
    return screen.findByRole("option", { name: new RegExp(`^第 ${number} 题`) });
  };
  const sealed = await option();
  expect(sealed.textContent).toBe(`第 ${number} 题`);
  fireEvent.keyDown(sealed, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  fireEvent.click(within(shown).getByRole("button", { name: "X 光" }));
  expect(await option()).toHaveTextContent(`第 ${game} 局 · ${scores.join(" : ")}`);
});

it("比分先不说：打开「X 光」，开场才写第几局与打完后的比分", async () => {
  show(at(2));
  const shown = await theater();
  const score = log.questions[1]!.scores.join(" : ");
  expect(within(shown).queryByText(new RegExp(`${score}$`))).toBeNull();
  fireEvent.click(within(shown).getByRole("button", { name: "X 光" }));
  expect(await within(shown).findByText(new RegExp(`${score}$`))).toBeInTheDocument();
});

it("时间从第一题开始算起，顶栏写第几题、一共几题", async () => {
  show(at(2));
  const shown = await theater();
  const [first, second] = log.questions;
  const seconds = Math.floor((second!.startedAt - first!.startedAt) / 1000);
  expect(within(shown).getByTestId("replay-clock")).toHaveTextContent(
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
  );
  expect(
    within(shown).getByText(`第 ${second!.number} / ${log.questions.length} 题`)
  ).toBeInTheDocument();
});

it("一题放完，「接着看」排在放映条里，不浮在作答表上", async () => {
  show(at(1));
  const shown = await theater();
  const bar = within(shown).getByRole("region", { name: "放映控制" });
  await waitFor(() => expect(within(bar).getByText("揭晓")).toBeInTheDocument());
  fireEvent.keyDown(window, { key: "End" });
  const next = await within(bar).findByRole("button", { name: "接着看第 2 题" });
  expect(next.closest(".absolute")).toBeNull();
  // 放完了刻度的说明让位。
  expect(within(bar).queryByText("猜中")).toBeNull();
});

it("窄屏上顶栏写出对局名，「回放」跟在旁边，游戏区不套框", async () => {
  stubMatchMedia(false);
  show(at(1));
  const shown = await theater();
  const tag = within(shown).getByText("回放");
  expect(tag.previousElementSibling).toHaveTextContent(matchNameText(matchViewName(log.match)));
  expect(tag.previousElementSibling).not.toHaveClass("hidden");
  expect(within(shown).getByRole("main")).not.toHaveClass("border");
});

it("进度条上的记号写明意思，只写这一题里有的", async () => {
  const solved = questions.find(({ question }) =>
    question.outcomes.some(({ kind }) => kind === "exact")
  )!;
  show(at(solved.number));
  const shown = await theater();
  await waitFor(() => expect(within(shown).getByText("揭晓")).toBeInTheDocument());
  expect(within(shown).getByText("猜中")).toBeInTheDocument();
  expect(within(shown).queryByText("不计分")).toBeNull();
});
