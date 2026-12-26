import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { CEECharacterMatch, CEETournamentMatchView } from "@bakagame/shared";
import { CEEDataSourceContext, type CEEDataSource } from "@/components/cee/CEEDataSource";
import type { ChannelFailure } from "@/lib/ChannelProof";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { freshQuestion, matchScene, seatedBefore } from "@/stories/fixtures/CEETournament";
import { stubMatchMedia } from "@/test/MatchMedia";
import { haltedMatch, type LiveLoss } from "@/lib/tournament/Live";
import { tournamentPath } from "@/lib/tournament/Labels";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { CEETournamentPlay } from "./CEETournamentPlay";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const reportChannelFailure = vi.hoisted(() => vi.fn());
const renewChannelProof = vi.hoisted(() => vi.fn<() => Promise<ChannelFailure | undefined>>());
vi.mock("@/lib/ChannelProof", () => ({ renewChannelProof, reportChannelFailure }));

const RYO: CEECharacterMatch = {
  id: 77,
  name: "山田リョウ",
  nameCn: "山田凉",
  // 带图片地址时角色图不走懒加载的 IntersectionObserver（jsdom 没有）。
  imageUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
};
const source = {
  searchCharacters: async () => [RYO],
  searchSubjects: async () => [],
  loadSubjectCharacters: async () => [],
  loadCharacterImage: async () => null,
} as unknown as CEEDataSource;
const page = (match: CEETournamentMatchView, loss: LiveLoss | null = null) => (
  <CEEDataSourceContext.Provider value={source}>
    <CEETournamentPlay match={match} loss={loss} />
  </CEEDataSourceContext.Provider>
);
const turn = () => screen.getByRole("group", { name: "这一次作答" });
/** 自己这一方改成这样。 */
const withOwn = (
  match: CEETournamentMatchView,
  change: Partial<CEETournamentMatchView["entrants"][number]>
): CEETournamentMatchView => {
  const { entrantId } = match.seats.find(({ id }) => id === match.seatId)!;
  return {
    ...match,
    entrants: match.entrants.map((entrant) =>
      entrant.id === entrantId ? { ...entrant, ...change } : entrant
    ),
  };
};
const input = () => screen.queryByRole("combobox", { name: "搜索角色" });

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
  reportChannelFailure.mockReset();
  renewChannelProof.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete window.__BAKA_CHANNEL__;
});

it("猜的是此刻这一题；没收下时搜索结果留着，可以换一个再猜", async () => {
  const match = matchScene("player");
  render(page(match));
  send.mockImplementationOnce(() =>
    rejectedProtocol({ code: "ALREADY_GUESSED", message: "这个角色猜过了" })
  );
  await userEvent.type(input()!, "山田");
  await userEvent.click(await screen.findByRole("option", { name: /山田凉/ }));
  expect(send.mock.calls.map(([type, payload]) => [type, payload])).toEqual([
    ["cee.tournament.guess", { number: match.question!.number, characterId: RYO.id }],
  ]);
  expect(input()).toHaveValue("山田");
  await userEvent.click(await screen.findByRole("option", { name: /山田凉/ }));
  expect(input()).toHaveValue("");
});

it("没用客户端打开时不给搜索框，说清楚要去客户端里打", () => {
  render(page(matchScene("web")));
  expect(input()).toBeNull();
  expect(screen.getByRole("region", { name: "要用客户端作答" })).toHaveTextContent(
    "这一场要在 BakaGame 客户端里打"
  );
});

it("这一题还没完、自己却不能猜时，说清在等什么", () => {
  const match = matchScene("player");
  const { entrantId } = match.seats.find(({ id }) => id === match.seatId)!;
  render(
    page({
      ...match,
      actions: { ...match.actions, guess: false },
      entrants: match.entrants.map((entrant) =>
        entrant.id === entrantId ? { ...entrant, status: "solved" } : entrant
      ),
    })
  );
  expect(input()).toBeDisabled();
  expect(screen.getByText("猜中了，等其他人答完")).toBeInTheDocument();
});

it("在客户端里却没带上证明：自动换一次连接，换不成可以再试，不叫人去下载客户端", async () => {
  window.__BAKA_CHANNEL__ = { clientType: "desktop", platform: "windows", clientVersion: "2.0.0" };
  const match = matchScene("web");
  const watched = (view: CEETournamentMatchView) =>
    useCEETournamentStore.setState((state) => ({ match: { ...state.match, view, live: true } }));
  watched(match);
  renewChannelProof.mockResolvedValueOnce("no_ticket").mockResolvedValueOnce(undefined);
  render(page(match));
  const region = screen.getByRole("region", { name: "确认客户端" });
  expect(region).toHaveTextContent("正在确认客户端");
  expect(screen.queryByRole("button", { name: "下载客户端" })).toBeNull();
  await userEvent.click(await screen.findByRole("button", { name: "再试一次" }));
  expect(reportChannelFailure.mock.calls).toEqual([["no_ticket", "cee.tournament.matchOpen"]]);
  expect(renewChannelProof).toHaveBeenCalledTimes(2);
  // 连上了、整场状态还没推来，仍算在确认；推来了还说没带上，就是服务端没认。
  expect(region).toHaveTextContent("正在确认客户端");
  act(() =>
    useCEETournamentStore.setState((state) => ({
      match: { ...state.match, view: { ...match }, live: false },
    }))
  );
  expect(region).toHaveTextContent("正在确认客户端");
  expect(reportChannelFailure).toHaveBeenCalledTimes(1);
  act(() => watched({ ...match }));
  expect(region).toHaveTextContent("还没认出这个客户端");
  act(() => watched({ ...match }));
  expect(reportChannelFailure.mock.calls).toEqual([
    ["no_ticket", "cee.tournament.matchOpen"],
    ["refused_after_retry", "cee.tournament.matchOpen"],
  ]);
  renewChannelProof.mockResolvedValueOnce(undefined);
  await userEvent.click(screen.getByRole("button", { name: "再试一次" }));
  expect(region).toHaveTextContent("正在确认客户端");
  act(() => watched({ ...match }));
  expect(reportChannelFailure).toHaveBeenCalledTimes(3);
  expect(reportChannelFailure).toHaveBeenLastCalledWith(
    "refused_after_retry",
    "cee.tournament.matchOpen"
  );
});

it("换证成功后服务端允许作答或要求升级，不记成通道拒绝", async () => {
  window.__BAKA_CHANNEL__ = { clientType: "desktop", platform: "windows", clientVersion: "2.0.0" };
  const match = matchScene("web");
  const publish = (view: CEETournamentMatchView) =>
    useCEETournamentStore.setState((state) => ({ match: { ...state.match, view, live: true } }));
  publish(match);
  renewChannelProof.mockResolvedValueOnce(undefined);
  await act(async () => {
    render(page(match));
  });
  act(() => publish({ ...match, id: "another-match" }));
  act(() => publish({ ...match, clientIssue: "outdated" }));
  act(() => publish({ ...match, clientIssue: null }));
  expect(reportChannelFailure).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "再试一次" })).toBeNull();
});

it("搜索框旁边常驻还剩多久、第几次；不到 5 秒换说法并标出来", () => {
  const match = matchScene("player");
  const { rerender } = render(
    page(withOwn(match, { attempts: 1, deadlineAt: Date.now() + 30_000 }))
  );
  const { maxAttempts } = match.rules.settings;
  expect(turn()).toHaveTextContent(new RegExp(`还剩(30|29)秒·第 2 / ${maxAttempts} 次`));
  expect(turn()).not.toHaveAttribute("data-urgent");
  rerender(page(withOwn(match, { attempts: 1, deadlineAt: Date.now() + 3_500 })));
  expect(turn()).toHaveTextContent(/只剩[34]秒/);
  expect(turn()).toHaveAttribute("data-urgent");
  // 不限时的只写次数。
  rerender(page(withOwn(match, { attempts: 0, deadlineAt: null, remainingMs: null })));
  expect(turn()).toHaveTextContent(new RegExp(`^第 1 / ${maxAttempts} 次$`));
});

it("断线时计时停住、搜索停用，打了一半的字留着；连上后一切照旧，不留提示", async () => {
  const match = withOwn(matchScene("player"), { deadlineAt: Date.now() + 40_000 });
  const { rerender } = render(page(match));
  await userEvent.type(input()!, "山田");
  const at = Date.now();
  const loss = { at, text: "和服务器断开了，正在重连" };
  rerender(page(haltedMatch(match, at), loss));
  expect(input()).toBeDisabled();
  expect(input()).toHaveValue("山田");
  expect(screen.getByText(loss.text)).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "比分" })).toHaveAttribute("data-lost");
  expect(screen.getByText("断线久了比赛会停下来等你，回来后由裁判继续。")).toBeInTheDocument();

  const { rules } = match;
  const strict = {
    ...match,
    rules: { ...rules, flow: { ...rules.flow, pauseOnDisconnect: false } },
  };
  rerender(page(haltedMatch(strict, at), loss));
  expect(screen.getByText("时间还在走，连上就能接着猜。")).toBeInTheDocument();
  expect(turn()).toHaveTextContent(/还剩(40|39)秒/);
  expect(input()).toBeDisabled();
  expect(screen.getByRole("region", { name: "比分" })).not.toHaveAttribute("data-lost");

  rerender(page(match));
  expect(input()).toBeEnabled();
  expect(input()).toHaveValue("山田");
  expect(screen.queryByText(/断开了|连上就能/)).toBeNull();
});

it("用鼠标时，轮到自己与新一题开出都把焦点放进搜索框", () => {
  stubMatchMedia(true);
  const match = freshQuestion(matchScene("player"));
  const wait = { ...match, actions: { ...match.actions, guess: false } };
  const { rerender } = render(page(wait));
  expect(input()).not.toHaveFocus();
  rerender(page(match));
  expect(input()).toHaveFocus();
  const { number } = match.question!;
  rerender(page({ ...match, question: { ...match.question!, number: number + 1 } }));
  expect(input()).toHaveFocus();
});

it("触屏不替人聚焦；正在别处打字、或开着弹窗时也不抢", () => {
  const match = freshQuestion(matchScene("player"));
  stubMatchMedia(false);
  render(page(match)).unmount();
  const touch = render(page(match));
  expect(input()).not.toHaveFocus();
  touch.unmount();

  stubMatchMedia(true);
  const typing = render(
    <>
      <input aria-label="聊天" autoFocus />
      {page(match)}
    </>
  );
  expect(screen.getByRole("textbox", { name: "聊天" })).toHaveFocus();
  typing.unmount();

  render(
    <>
      <div role="dialog" aria-label="设置" />
      {page(match)}
    </>
  );
  expect(input()).not.toHaveFocus();
});

it("开打前比分板下面先说自己到场没有、在等谁，规则排在后面", () => {
  // 过了多久按整分钟走，钟点钉住才不会刚好跨过一分钟。
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 26, 6) });
  onTestFinished(() => void vi.useRealTimers());
  const match = { ...seatedBefore([0]), startAt: Date.now() - 6 * 60_000 };
  const { rerender } = render(page(match));
  const [, rival] = match.entrants;
  const card = () => screen.getByRole("region", { name: "我到场了吗" });
  expect(card()).toHaveTextContent("你已到场");
  expect(card()).toHaveTextContent(/原定.*\d{2}:\d{2}，已经过了 6 分钟/);
  expect(card()).toHaveTextContent(`等${rival!.name}到场。`);
  expect(card()).toHaveTextContent("由裁判决定继续等，还是判弃赛");
  // 不说本场是谁，只指去主页；另开一页，这边照样算在场。
  expect(card()).toHaveTextContent("本届裁判的名字在赛事主页。");
  const home = within(card()).getByRole("link", { name: "赛事主页" });
  expect(home).toHaveAttribute("href", tournamentPath(match.tournamentId, "home"));
  expect(home).toHaveAttribute("target", "_blank");
  // 移动端开不出第二个页面，点了就等于离场：只写字。
  vi.stubGlobal("__BAKA_CHANNEL__", { clientType: "mobile" });
  onTestFinished(() => void vi.unstubAllGlobals());
  rerender(page({ ...match }));
  expect(card()).toHaveTextContent("本届裁判的名字在赛事主页。");
  expect(within(card()).queryByRole("link")).toBeNull();
  const rules = screen.getByRole("button", { name: "本场规则" });
  expect(card().compareDocumentPosition(rules)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  rerender(page({ ...match, refereesListed: false }));
  expect(card()).toHaveTextContent("一直不来");
  expect(card()).not.toHaveTextContent("赛事主页");

  rerender(page({ ...seatedBefore([0, 1]), startAt: Date.now() + 60_000 }));
  expect(card()).toHaveTextContent("你已到场等裁判开始第 1 题。");
  expect(card()).not.toHaveTextContent("一直不来");
  // 开了题就不再占地方。
  rerender(page(matchScene("player")));
  expect(screen.queryByRole("region", { name: "我到场了吗" })).toBeNull();
});

it("用网页打开的，开打前先说还没到场；比分板上到场的打勾、没到的写出来", () => {
  const match: CEETournamentMatchView = { ...seatedBefore([1]), clientIssue: "required" };
  render(page(match));
  const issue = screen.getByRole("region", { name: "要用客户端作答" });
  expect(issue).toHaveTextContent("你还没到场：这一场要在 BakaGame 客户端里打");
  expect(screen.getByRole("button", { name: "下载客户端" })).toBeInTheDocument();
  const board = screen.getByRole("region", { name: "比分" });
  expect(board).toHaveTextContent("你还没到场");
  const [away, here] = match.entrants.map(({ id }) =>
    match.seats.filter((s) => s.entrantId === id)
  );
  for (const { label } of away!) expect(board).toHaveTextContent(`${label}还没到场`);
  for (const { label } of here!) expect(board).toHaveTextContent(`${label}已到场`);
});

it("一题结束后没猜的说自己没猜，对手的说清什么时候公开", () => {
  const match = matchScene("player");
  render(
    page({
      ...match,
      question: { ...match.question!, phase: "settled", guesses: [], outcomes: [] },
      actions: { ...match.actions, guess: false },
    })
  );
  expect(screen.getByText("你们这一题没有猜")).toBeInTheDocument();
  expect(screen.getByText("对手猜了什么，打完整场才公开。")).toBeInTheDocument();
  expect(screen.queryByText(/没有人作答/)).toBeNull();
});
