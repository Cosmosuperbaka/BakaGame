import { useEffect } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type NavigateFunction,
} from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CEETournamentPredictionsView,
  CEETournamentStatsView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS, unpackCEETournamentLines } from "@bakagame/shared/values";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import {
  TOURNAMENT_LOBBY_PATH,
  tournamentMatchPath,
  tournamentPath,
  tournamentWatchPath,
  type TournamentTab,
} from "@/lib/tournament/Labels";
import {
  metricOf,
  playerRows,
  RATING_INDICES,
  statMatches,
  weightText,
} from "@/lib/tournament/Stats";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { defaultPracticeSetup } from "@/lib/tournament/PracticeSetup";
import { stubMatchMedia } from "@/test/MatchMedia";
import { deferred } from "@/test/Deferred";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentStore, type CEETournamentStore } from "@/stores/UseCEETournamentStore";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  panelScene,
  rating11View,
  tournamentScene,
  type PanelMoment,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentPage from "./CEETournamentPage";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const showToast = vi.fn();
const original = useCEEStore.getState().showToast;
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
  showToast.mockReset();
  useCEETournamentDraftStore.setState({ drafts: {} });
  return () => useCEEStore.setState({ showToast: original });
});
let navigateTo: NavigateFunction;
function Address() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    navigateTo = navigate;
  }, [navigate]);
  return <output data-testid="address">{pathname + search}</output>;
}
const address = () => screen.getByTestId("address").textContent;
const sent = () => send.mock.calls.map(([type, payload]) => [type, payload]);

function open(
  moment: TournamentMoment,
  panel: PanelMoment,
  tab: TournamentTab,
  wallet: (own: CEETournamentWalletView) => CEETournamentWalletView | null = (own) => own,
  {
    query = "",
    role,
    watchMatch,
    predictions = (own) => own,
    stats = (own) => own,
  }: {
    query?: string;
    role?: TournamentRole;
    watchMatch?: CEETournamentStore["watchMatch"];
    predictions?: (own: CEETournamentPredictionsView) => CEETournamentPredictionsView;
    stats?: (own: CEETournamentStatsView) => CEETournamentStatsView;
  } = {}
) {
  const { view, self } = tournamentScene(moment, role);
  const scene = panelScene(panel);
  presetCEE({ connected: true });
  useCEEStore.setState({ showToast });
  presetCEETournament({
    tournament: watched(view),
    self,
    ...scene,
    predictions: scene.predictions && predictions(scene.predictions),
    stats: scene.stats && stats(scene.stats),
    wallet: wallet(scene.wallet!),
  });
  if (watchMatch) useCEETournamentStore.setState({ watchMatch });
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[`${tournamentPath(view.id, tab)}${query}`]}>
        <Address />
        <Routes>
          <Route
            path={tournamentMatchPath(":tournamentId", ":matchId")}
            element={<p>已到达对局页</p>}
          />
          <Route
            path={`${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`}
            element={<CEETournamentPage />}
          />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  return { view, scene };
}

const tournament = (moment: TournamentMoment & PanelMoment) => ({
  view: tournamentScene(moment).view,
  scene: panelScene(moment),
});
describe("数据", () => {
  const names = () =>
    screen
      .getAllByRole("button", { name: /的详细数据$/ })
      .map((button) => button.getAttribute("aria-label")!.replace(/的详细数据$/, ""));
  const counts = () => userEvent.click(screen.getByRole("radio", { name: "累计次数" }));

  it("点表头按那一项重排，点名字看这位选手每一场打得怎么样", async () => {
    const { view, scene } = open("finished", "finished", "stats");
    const rows = playerRows(statMatches(view, scene.stats!), tournamentEntrants(view), view);
    const best = (metric: "rating" | "hits") =>
      Math.max(...rows.map((row) => metricOf(row, metric)));
    const holds = (metric: "rating" | "hits") =>
      rows.filter((row) => metricOf(row, metric) === best(metric)).map(({ name }) => name);
    const crown = () => document.querySelector("td .lucide-crown");
    expect(holds("rating")).toContain(names()[0]);
    expect(crown()).not.toBeNull();
    await counts();
    // 表上方跟着写明这一项是什么；皇冠只给总的 Rating。
    expect(await screen.findByRole("table", { name: "猜中数：自己猜中了几题" })).toBeVisible();
    await waitFor(() => expect(crown()).toBeNull());
    expect(holds("hits")).toContain(names()[0]);

    const [first] = names();
    await userEvent.click(screen.getAllByRole("button", { name: `${first}的详细数据` })[0]!);
    const dialog = await screen.findByRole("dialog", { name: new RegExp(first!) });
    const played = rows.find(({ name }) => name === first)!.matches;
    expect(within(dialog).getAllByRole("listitem").length).toBeGreaterThanOrEqual(played);
  });

  it("带新版数据的整页换成 Rating1.1：领跑、榜、算法说明和选手弹窗都不再用旧五项", async () => {
    open("finished", "finished", "stats", undefined, { query: "?sort=swing", stats: rating11View });
    // 旧链接按摆动排，新版的榜上没有，落回 Rating。
    expect(screen.getByRole("table", { name: /^Rating1\.1：/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Rating1.1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "线索" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "摆动" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "数据怎么算" }));
    const weights = within(await screen.findByLabelText("Rating1.1 的比重"));
    expect(weights.getAllByRole("term").map(({ textContent }) => textContent)).toEqual(
      RATING_INDICES.map(({ name, weight }) => `${weightText(weight)}%${name}`)
    );
    expect(screen.queryByText(/五项/)).toBeNull();
    expect(screen.getByText(/照结算那时的数据定/)).toBeInTheDocument();

    const [first] = names();
    await userEvent.click(screen.getAllByRole("button", { name: `${first}的详细数据` })[0]!);
    const dialog = within(await screen.findByRole("dialog", { name: new RegExp(first!) }));
    const parts = within(dialog.getByRole("region", { name: "Rating1.1 的四项构成" }));
    expect(parts.getAllByRole("term").map(({ textContent }) => textContent)).toEqual(
      RATING_INDICES.map(({ name }) => name)
    );
    expect(dialog.queryByText(/五项/)).toBeNull();
  });

  it.each([
    ["有机会的写合计", [5, 8, 2], ["可铺垫 5 题", "无新增线索的范围冲突 2 / 8 题"]],
    ["没机会的直说没有", [0, 0, 0], ["没有可铺垫的题", "没有可比范围的题"]],
    ["旧快照写没有记录", [], ["这份数据没有记录可铺垫和范围冲突的题数。"]],
  ])("选手弹窗的团队协作：%s", async (_, counts, texts) => {
    open("finished", "finished", "stats", undefined, {
      stats: (all) => {
        const view = rating11View(all);
        // 只留一场，合计就是这一场；末尾三个数是协作的题数。
        const [match] = view.matches;
        const lines = match!.lines.map((line): typeof line => {
          const [memberId, entrantId, ...values] = line;
          return [memberId, entrantId, ...values.slice(0, -3), ...counts];
        });
        return { ...view, matches: [{ ...match!, lines }] };
      },
    });
    await userEvent.click(screen.getAllByRole("button", { name: /的详细数据$/ })[0]!);
    const parts = within(await screen.findByRole("region", { name: "Rating1.1 的四项构成" }));
    for (const text of texts) expect(parts.getByText(text)).toBeInTheDocument();
    if (!counts[1]) expect(parts.queryByText(/范围冲突 \d/)).toBeNull();
  });

  it.each([
    // 每人每场都是 8 题可比、2 题冲突，队伍按人次相加。
    ["有机会的写合计人题", [5, 8, 2], (lines: number) => `${2 * lines} / ${8 * lines} 人题`],
    ["没机会的直说没有", [0, 0, 0], () => "没有可比的题"],
    ["旧快照写没有记录", [], () => "没有记录"],
  ])("新版队伍榜在队名下写范围冲突：%s", (_, counts, textOf) => {
    const { view, scene } = open("finished", "finished", "stats", undefined, {
      query: "?board=team",
      stats: (all) => {
        const modern = rating11View(all);
        const matches = modern.matches.map((match) => ({
          ...match,
          lines: match.lines.map((line): typeof line => {
            const [memberId, entrantId, ...values] = line;
            return [memberId, entrantId, ...values.slice(0, -3), ...counts];
          }),
        }));
        return { ...modern, matches };
      },
    });
    const table = within(screen.getByRole("table", { name: /^Rating1\.1：/ }));
    expect(table.queryByRole("button", { name: "协作" })).toBeNull();
    const lines = scene.stats!.matches.flatMap((match) => match.lines);
    for (const { id, name } of view.teams) {
      const own = lines.filter(([, entrantId]) => entrantId === id).length;
      expect(table.getByText(name).closest("th")).toHaveTextContent(`范围冲突 ${textOf(own)}`);
    }
  });

  it("旧版队伍榜不提范围冲突", () => {
    open("finished", "finished", "stats", undefined, { query: "?board=team" });
    expect(screen.getByRole("table", { name: /^Rating：/ })).toBeInTheDocument();
    expect(screen.queryByText("范围冲突")).toBeNull();
  });

  it("旧数据照旧写五项，不提新版本", async () => {
    open("finished", "finished", "stats");
    await userEvent.click(screen.getByRole("button", { name: "数据怎么算" }));
    const weights = within(await screen.findByLabelText("Rating 的比重"));
    expect(weights.getAllByRole("term")).toHaveLength(5);
    expect(screen.queryByText(/Rating1\.1/)).toBeNull();
  });

  it("只打了其中几局的，逐场里写的是他自己打的题数", async () => {
    const { view, scene } = tournament("finished");
    const [match] = scene.stats!.matches;
    const [own] = unpackCEETournamentLines(match!.lines);
    // 整场比他打的多出几题：另外几局他没上。
    open("finished", "finished", "stats", undefined, {
      stats: (all) => ({ ...all, matches: [{ ...match!, questions: match!.questions + 9 }] }),
    });
    const { name } = tournamentEntrants(view).get(own!.memberId)!;
    await userEvent.click(screen.getAllByRole("button", { name: `${name}的详细数据` })[0]!);
    const dialog = await screen.findByRole("dialog", { name: new RegExp(name) });
    expect(within(dialog).getByText(`${own!.questions} 题猜中 ${own!.hits}`)).toBeInTheDocument();
  });

  it("排序写进地址，刷新与分享都还是这一项；默认的 Rating 不写", async () => {
    const { view } = open("finished", "finished", "stats", undefined, { query: "?sort=hits" });
    const sorted = () => document.querySelector("th[aria-sort='descending']")!.textContent;
    expect(sorted()).toBe("猜中");
    await userEvent.click(screen.getByRole("button", { name: "首中" }));
    expect(address()).toBe(`${tournamentPath(view.id, "stats")}?sort=firsts`);
    await userEvent.click(screen.getByRole("button", { name: "Rating" }));
    expect(address()).toBe(tournamentPath(view.id, "stats"));
    expect(sorted()).toBe("Rating");
  });

  it("题数不够的单独在后面，不给名次；按次数排时照常有名次", async () => {
    const { view, scene } = tournament("finished");
    const rows = playerRows(statMatches(view, scene.stats!), tournamentEntrants(view), view);
    // 只留他打得最短的一场：数据再好看也不作准。
    const [star] = rows.toSorted((a, b) => b.rating - a.rating);
    const own = scene.stats!.matches.filter(({ lines }) => lines.some(([id]) => id === star!.id));
    const shortest = own.toSorted((a, b) => a.questions - b.questions)[0]!;
    open("finished", "finished", "stats", undefined, {
      stats: (all) => ({
        ...all,
        matches: all.matches.map((match) =>
          match.matchId === shortest.matchId
            ? match
            : { ...match, lines: match.lines.filter(([id]) => id !== star!.id) }
        ),
      }),
    });
    const heading = screen.getByText(/^题数不到 \d+，只作参考$/);
    const button = () => screen.getAllByRole("button", { name: `${star!.name}的详细数据` }).at(-1)!;
    const unranked = screen.getAllByText("不排名次").length;
    expect(names().slice(-unranked)).toContain(star!.name);
    expect(heading.compareDocumentPosition(button())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(button().closest("tr")!).getByText("不排名次")).toBeInTheDocument();
    await counts();
    await waitFor(() => expect(screen.queryByText(/只作参考/)).toBeNull());
    expect(within(button().closest("tr")!).queryByText("不排名次")).toBeNull();
  });
});

describe("立刻捡钱", () => {
  const market = (name: string) => screen.getByRole("group", { name });

  it("没登录也看得到行情，点了选项先请人登录", async () => {
    open("playoffs", "betting", "predictions", () => null);
    const before = useCEEStore.getState().requestLoginAt;
    await userEvent.click(within(market("谁会赢")).getAllByRole("button")[0]!);
    expect(useCEEStore.getState().requestLoginAt).not.toBe(before);
    expect(screen.queryByRole("button", { name: "押下" })).toBeNull();
    expect(sent()).toEqual([]);
  });

  it("选一项填个数押下去；没收下时填的还在", async () => {
    const { view, scene } = open("playoffs", "betting", "predictions", (own) => ({
      ...own,
      bets: [],
    }));
    const winner = scene.predictions!.predictions.find(
      ({ spec, status }) => spec.kind === "winner" && status === "open"
    )!;
    await userEvent.click(within(market("谁会赢")).getAllByRole("button")[1]!);
    const amount = screen.getByRole("textbox", { name: "押" });
    await userEvent.clear(amount);
    await userEvent.type(amount, "5");
    expect(screen.getByRole("button", { name: "押下" })).toBeDisabled();
    await userEvent.clear(amount);
    await userEvent.type(amount, "60");
    const form = amount.closest("form")!;
    const [, odds, payout] = /押下后约 ([\d.]+) 倍，押中拿回约 (\d+)/.exec(form.textContent)!;
    expect(Number(odds)).toBeCloseTo(Number(payout) / 60, 1);
    send.mockImplementationOnce(() =>
      rejectedProtocol({ code: "BALANCE_SHORT", message: "余额不够" })
    );
    await userEvent.click(screen.getByRole("button", { name: "押下" }));
    expect(amount).toHaveValue("60");
    await userEvent.click(screen.getByRole("button", { name: "押下" }));
    const bet = {
      tournamentId: view.id,
      predictionId: winner.id,
      option: winner.options[1]!.id,
      stake: 60,
    };
    expect(sent()).toEqual([
      ["cee.tournament.bet", bet],
      ["cee.tournament.bet", bet],
    ]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "押下" })).toBeNull());
  });

  it("快捷金额点一下就填上：只给押得起的，「全部」填到余额为止", async () => {
    open("playoffs", "betting", "predictions", (own) => ({ ...own, balance: 87, bets: [] }));
    await userEvent.click(within(market("谁会赢")).getAllByRole("button")[0]!);
    const amount = screen.getByRole("textbox", { name: "押" });
    const presets = within(screen.getByRole("group", { name: "快捷金额" }));
    expect(presets.getAllByRole("button").map(({ textContent }) => textContent)).toEqual([
      "10",
      "50",
      "全部",
    ]);
    await userEvent.click(presets.getByRole("button", { name: "50" }));
    expect(amount).toHaveValue("50");
    await userEvent.click(presets.getByRole("button", { name: "全部" }));
    expect(amount).toHaveValue("87");
    expect(presets.getByRole("button", { pressed: true })).toHaveTextContent("全部");
  });

  it("押过的只能在同一项上加注", () => {
    open("playoffs", "betting", "predictions");
    const options = within(market("谁会赢")).getAllByRole("button");
    const [held, ...others] = options.toSorted(
      (a, b) => Number(b.textContent.includes("押了")) - Number(a.textContent.includes("押了"))
    );
    expect(held).toHaveTextContent("押了");
    expect(held).toBeEnabled();
    for (const other of others) expect(other).toBeDisabled();
  });

  it("财富榜标出自己那一行；名字一样、名次不同的不算", () => {
    const { scene } = open("finished", "finished", "predictions");
    const { rank, name } = scene.wallet!;
    const current = () => screen.getAllByRole("listitem", { current: true });
    expect(current()).toHaveLength(1);
    expect(current()[0]).toHaveTextContent(name!);
    expect(within(current()[0]!).getByRole("img")).toHaveAccessibleName(`第 ${rank} 名`);
  });

  it("同名并列或并列者未全部下发时不猜哪行是本人，钱包仍显示真实名次", () => {
    const { scene } = open("finished", "finished", "predictions");
    const predictions = scene.predictions!;
    const wallet = { ...scene.wallet!, name: "同名", rank: 1 };
    const tied = {
      ...predictions.board[0]!,
      name: wallet.name,
      rank: 1,
      worth: wallet.balance + wallet.staked,
    };
    const board = Array.from({ length: CEE_TOURNAMENT_LIMITS.purseBoard }, (_, index) =>
      index ? { ...tied, name: `并列${index}` } : tied
    );
    const push = (rows: typeof board, gamblers = rows.length) =>
      act(() =>
        useCEETournamentStore.setState({
          predictions: { ...predictions, board: rows, gamblers },
          wallet,
        })
      );
    const current = () => screen.queryByRole("listitem", { current: true });
    push([tied, { ...tied }]);
    expect(current()).toBeNull();
    push(board, board.length + 1);
    expect(current()).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "我的钱包" })).getByText("第 1 名")
    ).toBeInTheDocument();
    push(board);
    expect(current()).toHaveTextContent("同名");
  });

  it("斩杀线画在第一个比它少的人上面，没人比它少就在最后；钱包写明离它多远", () => {
    const { scene } = open("finished", "finished", "predictions");
    const { board, killLine } = scene.predictions!;
    const above = board.filter(({ worth }) => worth >= killLine).length;
    expect(above).toBeGreaterThan(0);
    const rows = () =>
      within(screen.getByRole("list", { name: "财富榜" })).getAllByRole("listitem");
    const lineAt = () => rows().findIndex(({ textContent }) => textContent.startsWith("斩杀线"));
    expect(lineAt()).toBe(above);
    expect(rows()[lineAt()]).toHaveTextContent(String(killLine));
    expect(rows()[lineAt() - 1]).not.toHaveTextContent("已被斩杀");
    expect(rows()[lineAt() + 1]).toHaveTextContent("已被斩杀");
    const mine = within(screen.getByRole("region", { name: "我的钱包" }));
    act(() =>
      useCEETournamentStore.setState({
        wallet: { ...scene.wallet!, balance: killLine - 30, staked: 0 },
      })
    );
    expect(mine.getByText("已被斩杀，差 30")).toBeInTheDocument();
    act(() =>
      useCEETournamentStore.setState({
        predictions: { ...scene.predictions!, killLine: 1, board: board.slice(0, 3) },
      })
    );
    expect(lineAt()).toBe(3);
    expect(screen.queryByText(/已被斩杀/)).toBeNull();
    expect(mine.getByText(`高出 ${killLine - 31}`)).toBeInTheDocument();
  });

  it("有结果的写明答案是什么；自己没押的写没参加，没登录的不写", () => {
    const { scene } = open("finished", "finished", "predictions");
    const joined = new Set(scene.wallet!.bets.map(({ predictionId }) => predictionId));
    const rows = scene.predictions!.predictions;
    expect(screen.getAllByText("结果")).toHaveLength(rows.length);
    expect(screen.getAllByText("没参加")).toHaveLength(
      rows.filter(({ id }) => !joined.has(id)).length
    );
    act(() => useCEETournamentStore.setState({ wallet: null }));
    expect(screen.queryByText("没参加")).toBeNull();
  });

  it("能参加的、我参加的、已截止的分开看，看的是哪些写进地址", async () => {
    const { scene } = open("playoffs", "betting", "predictions");
    const joined = new Set(scene.wallet!.bets.map(({ predictionId }) => predictionId));
    const which = within(screen.getByRole("radiogroup", { name: "看哪些预测" }));
    await userEvent.click(which.getByRole("radio", { name: `我参加的 ${joined.size}` }));
    expect(address()).toContain("show=mine");
    expect(await screen.findByText(/押过的还能加注/)).toBeInTheDocument();
    await userEvent.click(which.getByRole("radio", { name: /^已截止/ }));
    expect(address()).toContain("show=done");
    await waitFor(() => expect(screen.queryByText(/押过的还能加注/)).toBeNull());
  });

  it("没登录的写明登录给多少积分，点一下去登录", async () => {
    open("playoffs", "betting", "predictions", () => null);
    const before = useCEEStore.getState().requestLoginAt;
    const mine = within(screen.getByRole("region", { name: "我的钱包" }));
    await userEvent.click(mine.getByRole("button", { name: "登录参加" }));
    expect(useCEEStore.getState().requestLoginAt).not.toBe(before);
  });

  it("今天的只能捡一次", async () => {
    const { view } = open("playoffs", "betting", "predictions", (own) => ({
      ...own,
      claimable: true,
    }));
    await userEvent.click(screen.getByRole("button", { name: /捡今天的/ }));
    expect(sent()).toEqual([["cee.tournament.claim", { tournamentId: view.id }]]);
  });

  it("正看着的一项截止了先留在原处，写明刚刚截止", () => {
    const { scene } = open("playoffs", "betting", "predictions");
    expect(within(market("谁会赢")).queryByText("刚刚截止")).toBeNull();
    act(() =>
      useCEETournamentStore.setState({
        predictions: {
          ...scene.predictions!,
          predictions: scene.predictions!.predictions.map((entry) =>
            "matchId" in entry.spec ? { ...entry, status: "closed" as const } : entry
          ),
        },
      })
    );
    expect(market("谁会赢")).toBeInTheDocument();
    expect(screen.getByText(/刚刚截止/)).toBeInTheDocument();
  });

  it("猜的对局取消了：写得出原来猜的是哪一场，说明押的已退回", () => {
    const place = "淘汰赛 · 半决赛第 1 场";
    open("playoffs", "betting", "predictions", undefined, {
      query: "?show=mine",
      predictions: (own) => ({
        ...own,
        predictions: own.predictions.map((entry) =>
          entry.spec.kind === "winner"
            ? {
                ...entry,
                spec: { ...entry.spec, matchId: "gone" },
                status: "void" as const,
                note: "对局取消了，押的已退回",
                cancelled: {
                  place,
                  names: entry.options.map(({ id }) => ({ id, name: `${id}队` })),
                },
              }
            : entry
        ),
      }),
    });
    expect(screen.getByText(new RegExp(place))).toBeInTheDocument();
    expect(screen.getByText(/对局取消了，押的已退回/)).toBeInTheDocument();
    expect(screen.queryByText(/已删除的对局/)).toBeNull();
  });
});

describe("赛事通行证", () => {
  const coin = () => within(screen.getByRole("region", { name: "我的硬币" }));
  const stage = (name: RegExp) => screen.getByRole("tab", { name });
  const push = (moment: PanelMoment) => {
    const { predictions, wallet } = panelScene(moment);
    act(() => useCEETournamentStore.setState({ predictions, wallet }));
  };

  it("和 Bakabet 分两页，看的是哪一页写进地址；没开赛事通行证就只有 Bakabet", async () => {
    open("major", "pickemOpen", "predictions");
    const ways = within(screen.getByRole("tablist", { name: "玩哪一种" }));
    expect(ways.getByRole("tab", { name: /赛事通行证/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "我的钱包" })).toBeNull();
    await userEvent.click(ways.getByRole("tab", { name: /Bakabet/ }));
    expect(address()).toContain("play=bet");
    expect(screen.getByRole("region", { name: "我的钱包" })).toBeInTheDocument();
    push("betting");
    expect(screen.queryByRole("tablist", { name: "玩哪一种" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Bakabet" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "我的钱包" })).toBeInTheDocument();
  });

  it("手里是哪一枚、还差几个阶段；各阶段写着挑没挑、过没过，猜对几个", async () => {
    open("major", "pickemPassed", "predictions");
    expect(coin().getByText("再过 1 个阶段，升到金币")).toBeInTheDocument();
    const steps = within(coin().getByRole("list", { name: "硬币怎么升级" }));
    expect(
      steps.getAllByRole("listitem").map(({ textContent }) => textContent.includes("已经拿到"))
    ).toEqual([true, true, false]);
    // 先看正能挑的那个阶段。
    expect(stage(/八强/)).toHaveAttribute("aria-selected", "true");
    expect(stage(/瑞士轮/)).toHaveTextContent("过了");
    await userEvent.click(stage(/瑞士轮/));
    expect(address()).toContain("pick=");
    expect(screen.getByText(/^猜对 \d+ 个，过了$/)).toBeInTheDocument();
  });

  it("不在时升的级：钱包比预测晚到一步，也先画上次那一枚再翻过去", async () => {
    const { view } = tournamentScene("major");
    localStorage.setItem(`cee_tournament_coin:${view.id}`, "bronze");
    open("major", "pickemFinished", "predictions", () => null);
    const held = (name: string) => coin().queryByText(name, { selector: "p" });
    expect(held("还没有硬币")).toBeInTheDocument();
    push("pickemFinished");
    expect(held("铜币")).toBeInTheDocument();
    await waitFor(() => expect(held("铜币")).toBeNull());
    expect(held("还没有硬币")).toBeNull();
  });

  it("放进来的阶段都作废了就照实说，不说成打完了；一个都没有就先不给看这一页", async () => {
    open("major", "pickemOpen", "predictions");
    const { predictions } = panelScene("pickemOpen");
    const show = (rows: CEETournamentPredictionsView["predictions"]) =>
      act(() =>
        useCEETournamentStore.setState({ predictions: { ...predictions, predictions: rows } })
      );
    show(predictions.predictions.map((entry) => ({ ...entry, status: "void" as const })));
    expect(screen.getByRole("tab", { name: /赛事通行证/ })).toHaveTextContent("都作废了");
    expect(await screen.findByText("放进来的阶段都作废了。")).toBeInTheDocument();
    expect(screen.queryByText("都打完了。")).toBeNull();
    show([]);
    expect(screen.queryByRole("tablist", { name: "玩哪一种" })).toBeNull();
  });

  it("没登录的先给他看要挑什么，点登录去登录", async () => {
    open("major", "pickemOpen", "predictions", () => null);
    const before = useCEEStore.getState().requestLoginAt;
    await userEvent.click(coin().getByRole("button", { name: "登录参加" }));
    expect(useCEEStore.getState().requestLoginAt).not.toBe(before);
    expect(stage(/瑞士轮/)).toHaveTextContent("可以挑");
  });

  it("正看着的阶段打完了也不跳走，另一个能挑了写在它自己那一格", () => {
    open("major", "pickemOpen", "predictions");
    expect(stage(/瑞士轮/)).toHaveAttribute("aria-selected", "true");
    push("pickemPassed");
    expect(stage(/瑞士轮/)).toHaveAttribute("aria-selected", "true");
    expect(stage(/八强/)).toHaveTextContent("挑好了");
  });

  it("挑一个进正选着的格子，切去别的页签再回来没保存的还在", async () => {
    const { view, scene } = open("major", "pickemOpen", "predictions", (own) => ({
      ...own,
      picks: [],
    }));
    const [prediction] = scene.predictions!.predictions;
    const entrants = tournamentEntrants(view);
    const [first, second] = prediction!.options.map(({ id }) => id);
    const pick = (id: string) =>
      userEvent.click(
        screen.getByRole("button", { name: new RegExp(`^挑${entrants.get(id)!.name}，`) })
      );
    const save = () => screen.getByRole("button", { name: "保存选择" });
    expect(save()).toBeDisabled();
    await pick(first!);
    await userEvent.click(screen.getAllByRole("button", { name: "往「全败出局」里挑" })[0]!);
    await pick(second!);

    await userEvent.click(screen.getByRole("tab", { name: "数据" }));
    expect(screen.getByRole("tab", { name: /立刻捡钱/ })).toHaveTextContent("还没保存");
    // 切走之后服务端就不再推这一页，回来时重新给一份。
    act(() => useCEETournamentStore.setState({ predictions: null }));
    act(() => useCEETournamentStore.setState({ predictions: scene.predictions }));
    await userEvent.click(screen.getByRole("tab", { name: /立刻捡钱/ }));
    await userEvent.click(save());
    expect(sent()).toEqual([
      [
        "cee.tournament.pick",
        {
          tournamentId: view.id,
          predictionId: prediction!.id,
          picks: { perfect: [first], advance: [], winless: [second] },
        },
      ],
    ]);
  });

  it("上面那句只说眼下能做的：能挑时教怎么挑，不能挑了说在等什么", async () => {
    open("major", "pickemOpen", "predictions");
    expect(screen.getByText(/挑好记得保存/)).toBeInTheDocument();
    push("pickem");
    await waitFor(() => expect(screen.queryByText(/挑好记得保存/)).toBeNull());
    expect(await screen.findByText("下一个阶段的人选定下来，就能接着挑。")).toBeInTheDocument();
    push("pickemFinished");
    expect(await screen.findByText("都打完了。")).toBeInTheDocument();
  });

  it("每一格下面写怎样才算对；首轮就碰上的放进同一格会提醒，仍能保存", async () => {
    const { view } = open("major", "pickemOpen", "predictions", (own) => ({ ...own, picks: [] }));
    const { wins, losses } = view.stages[0]!.format as { wins: number; losses: number };
    expect(screen.getByText(`要 ${wins} 胜 0 负才算对`)).toBeInTheDocument();
    expect(screen.getByText(`要 0 胜 ${losses} 负才算对`)).toBeInTheDocument();
    expect(screen.getByText("晋级就算对，全胜也算")).toBeInTheDocument();
    const entrants = tournamentEntrants(view);
    const first = view.stages[0]!.nodes.find(({ round }) => round === 1)!;
    const [left, right] = first.slots.map(({ entrantId }) => entrants.get(entrantId!)!.name);
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^挑${left}，`) }));
    expect(screen.queryByText(/首轮就碰上/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^挑${right}，`) }));
    expect(
      screen.getByText(`「${left}」和「${right}」首轮就碰上，最多对 1 个`)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存选择" })).toBeEnabled();
  });
});

describe("打不开的地方说明原因", () => {
  it.each([
    ["signedIn", "只有主办方和管理员能打开管理页"],
    ["guest", "只有主办方和管理员能打开管理页，先登录试试"],
  ] as const)("%s 打开管理页：回主页并说一声", async (status, text) => {
    presetAccount({ status, profile: status === "guest" ? null : STORY_PROFILE });
    const { view } = open("playoffs", "playoffs", "manage");
    await waitFor(() => expect(address()).toBe(tournamentPath(view.id)));
    expect(showToast.mock.calls).toEqual([[text, "info"]]);
  });

  it("导播在进场前能看公开比分、题号和出场队员，赛事变动直接更新，不订阅对局", async () => {
    const watchMatch = vi.fn(() => () => {});
    const { view } = open("playoffs", "playoffs", "watch", undefined, {
      role: "director",
      watchMatch,
    });
    const match = view.matches.find(({ status }) => status === "live")!;
    const preview = () => screen.getByRole("region", { name: "场外赛况" });
    await waitFor(() => expect(address()).toBe(tournamentWatchPath(view.id, match.id)));
    expect(preview()).toHaveTextContent(match.title);
    expect(preview()).toHaveTextContent(`第 ${match.live!.question} 题`);
    for (const id of match.entrantIds) {
      const team = tournamentEntrants(view).get(id)!;
      expect(preview()).toHaveTextContent(team.name);
      for (const name of team.members) expect(preview()).toHaveTextContent(name);
    }
    expect(within(preview()).getByRole("button", { name: "进场" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
    expect(screen.queryByRole("region", { name: "猜测反馈" })).toBeNull();
    const live = { ...match.live!, question: 23, scores: [21, 18] };
    act(() =>
      useCEETournamentStore.setState({
        tournament: watched({ ...view, matches: [{ ...match, live }] }),
      })
    );
    expect(preview()).toHaveTextContent("第 23 题");
    await waitFor(() => expect(preview()).toHaveTextContent(/21\s*:\s*18/));
    await userEvent.click(within(preview()).getByRole("button", { name: "对局详情" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(match.title);
    expect(watchMatch).not.toHaveBeenCalled();
  });

  it("场外预览只有主动进场才跳转到选中的对局页", async () => {
    const waiting = tournamentScene("playoffs").view.matches.find(
      ({ status }) => status === "waiting"
    )!;
    const watchMatch = vi.fn(() => () => {});
    const { view } = open("playoffs", "playoffs", "watch", undefined, {
      role: "director",
      watchMatch,
      query: `?match=${waiting.id}`,
    });
    const preview = screen.getByRole("region", { name: "场外赛况" });
    expect(watchMatch).not.toHaveBeenCalled();
    await userEvent.click(within(preview).getByRole("button", { name: "进场" }));
    expect(await screen.findByText("已到达对局页")).toBeInTheDocument();
    expect(address()).toBe(tournamentMatchPath(view.id, waiting.id));
    expect(watchMatch).not.toHaveBeenCalled();
  });

  it("无名单的管理员在场外看混战全部三方，完赛仍保留赛果，不自动进场", async () => {
    const watchMatch = vi.fn(() => () => {});
    const { view } = open("placed", "playoffs", "watch", undefined, {
      role: "manager",
      watchMatch,
    });
    const match = view.matches.find(({ status }) => status === "live")!;
    const self = { ...tournamentScene("placed", "manager").self, member: null, enter: [match.id] };
    act(() =>
      useCEETournamentStore.setState({ self, tournament: watched({ ...view, matches: [match] }) })
    );
    const preview = () => screen.getByRole("region", { name: "场外赛况" });
    expect(within(preview()).getAllByRole("listitem")).toHaveLength(3);
    for (const id of match.entrantIds)
      expect(preview()).toHaveTextContent(tournamentEntrants(view).get(id)!.name);
    const result = {
      reason: "played" as const,
      completed: true,
      games: [{ scores: [30, 6, 4], extra: null }],
      endedAt: Date.now(),
      wins: [1, 0, 0],
      ranking: match.entrantIds.map((id) => [id]),
      note: null,
    };
    act(() =>
      useCEETournamentStore.setState({
        tournament: watched({
          ...view,
          matches: [{ ...match, live: null, status: "done", result }],
        }),
      })
    );
    expect(preview()).toHaveTextContent("已打完");
    expect(within(preview()).getByRole("button", { name: "打开对局页" })).toBeInTheDocument();
    expect(watchMatch).not.toHaveBeenCalled();
  });

  it("一场还没开始的表演赛也能在场外看对阵，普通观众仍按原流程订阅", async () => {
    const watchMatch = vi.fn(() => () => {});
    const waiting = tournamentScene("playoffs").view.matches.find(
      ({ status }) => status === "waiting"
    )!;
    const { view } = open("playoffs", "playoffs", "watch", undefined, {
      role: "director",
      watchMatch,
      query: `?match=${waiting.id}`,
    });
    const preview = screen.getByRole("region", { name: "场外赛况" });
    expect(preview).toHaveTextContent("未开始");
    for (const side of waiting.exhibition!.sides) expect(preview).toHaveTextContent(side.name);
    expect(watchMatch).not.toHaveBeenCalled();
    act(() => useCEETournamentStore.setState({ self: tournamentScene("playoffs", "guest").self }));
    await waitFor(() =>
      expect(watchMatch).toHaveBeenCalledWith({ tournamentId: view.id, matchId: waiting.id })
    );
  });

  it("观战链接的对局删掉了：换到别的场次，地址也跟着换", async () => {
    const { view } = open("playoffs", "playoffs", "watch", undefined, { query: "?match=gone" });
    const live = view.matches.find(({ status }) => status === "live")!;
    await waitFor(() => expect(address()).toBe(tournamentWatchPath(view.id, live.id)));
    expect(showToast.mock.calls).toEqual([["这一场已经删掉了，换到别的场次", "info"]]);
  });

  it("没指定哪一场的观战页挑一场钉住，不提示：别的先开打也不会忽然跳走", async () => {
    const { view } = open("playoffs", "playoffs", "watch");
    const live = view.matches.find(({ status }) => status === "live")!;
    const pinned = tournamentWatchPath(view.id, live.id);
    await waitFor(() => expect(address()).toBe(pinned));
    act(() =>
      useCEETournamentStore.setState({
        tournament: watched({
          ...view,
          matches: view.matches.map((match) =>
            match.id === live.id ? { ...match, status: "done" as const } : match
          ),
        }),
      })
    );
    expect(address()).toBe(pinned);
    expect(showToast).not.toHaveBeenCalled();
  });

  it("只有一场对局时不摆选场条：没得选，比分板已经写了是哪一场", async () => {
    const { view } = open("playoffs", "playoffs", "watch");
    const strip = () => screen.queryByRole("group", { name: "选择对局" });
    expect(strip()).toBeInTheDocument();
    const only = view.matches.filter(({ status }) => status === "live").slice(0, 1);
    act(() => useCEETournamentStore.setState({ tournament: watched({ ...view, matches: only }) }));
    await waitFor(() => expect(strip()).toBeNull());
  });
});

describe("切页签", () => {
  const tab = (name: RegExp) => screen.getByRole("tab", { name });

  it("切走再回来停在原处：看着的那一场、排序的那一项都在", async () => {
    const { view } = open("finished", "finished", "stats", undefined, { query: "?sort=hits" });
    const sorted = () => document.querySelector("th[aria-sort='descending']")?.textContent;
    await userEvent.click(tab(/观战/));
    const chosen = view.matches.at(-1)!.id;
    await waitFor(() => expect(address()).toContain("/watch?match="));
    act(() => void navigateTo(tournamentWatchPath(view.id, chosen)));
    await userEvent.click(tab(/数据/));
    expect(address()).toBe(`${tournamentPath(view.id, "stats")}?sort=hits`);
    expect(sorted()).toBe("猜中");
    await userEvent.click(tab(/观战/));
    expect(address()).toBe(tournamentWatchPath(view.id, chosen));
  });
});

describe("唯一训练房入口", () => {
  it("失联时不打开训练房，已开的弹窗保留草稿，重新同步后才能读取模板和开房", async () => {
    const { view } = open("playoffs", "betting", "home");
    const { self } = tournamentScene("playoffs", "referee");
    const retry = vi.fn();
    const stale = watched(view, { live: false, lostAt: Date.now() });
    act(() =>
      useCEETournamentStore.setState({
        self: { ...self, canCreatePractice: true },
        tournament: stale,
        retryTournament: retry,
      })
    );
    const trigger = await screen.findByRole("button", { name: "训练房" });
    expect(trigger).toBeDisabled();
    act(() => useCEETournamentStore.setState({ tournament: watched(view) }));
    await userEvent.click(trigger);
    const dialog = within(await screen.findByRole("dialog", { name: "创建训练房" }));
    await userEvent.click(dialog.getByRole("radio", { name: "自定义设置" }));
    const title = await dialog.findByRole("textbox", { name: "训练房标题" });
    await userEvent.clear(title);
    await userEvent.type(title, "断线前的设置");
    const read = dialog.getByRole("button", { name: "读取并复制" });
    const create = dialog.getByRole("button", { name: "创建训练房" });
    const request = deferred<unknown>();
    send.mockReturnValueOnce(request.promise);
    await userEvent.click(read);
    expect(send).toHaveBeenCalledTimes(1);
    act(() => {
      useCEEStore.setState({ connected: false });
      useCEETournamentStore.setState({ tournament: stale });
    });
    expect(dialog.getByRole("button", { name: "取消" })).toBeEnabled();
    expect(read).toBeDisabled();
    expect(create).toBeDisabled();
    act(() => {
      useCEEStore.setState({ connected: true });
      useCEETournamentStore.setState({
        tournament: { ...stale, error: { code: "TIMEOUT", message: "重新打开失败" } },
      });
    });
    await userEvent.click(dialog.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledOnce();
    act(() => useCEETournamentStore.setState({ tournament: stale }));
    await userEvent.click(read);
    await userEvent.click(create);
    expect(send).toHaveBeenCalledTimes(1);
    act(() => useCEETournamentStore.setState({ tournament: watched(view) }));
    await act(async () => request.resolve({ setup: { ...defaultPracticeSetup(view), bestOf: 7 } }));
    expect(title).toHaveValue("断线前的设置");
    expect(dialog.getByRole("radio", { name: "BO3" })).toBeChecked();
    expect(read).toBeEnabled();
    expect(create).toBeEnabled();
    send.mockResolvedValueOnce(undefined);
    await userEvent.click(create);
    expect(send).toHaveBeenLastCalledWith(
      "cee.tournament.practiceCreate",
      {
        tournamentId: view.id,
        source: { custom: expect.objectContaining({ title: "断线前的设置" }) },
      },
      undefined
    );
  });

  it("有开房资格时页首显示唯一的训练房按钮，点开可创建训练房", async () => {
    const { view, self } = tournamentScene("playoffs", "referee");
    presetCEE({ connected: true });
    useCEEStore.setState({ showToast });
    presetCEETournament({
      tournament: watched(view),
      self: { ...self, canCreatePractice: true },
    });
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={[tournamentPath(view.id, "home")]}>
          <Routes>
            <Route
              path={`${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`}
              element={<CEETournamentPage />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );
    const triggers = screen.getAllByRole("button", { name: "训练房" });
    expect(triggers).toHaveLength(1);
    await userEvent.click(triggers[0]!);
    expect(await screen.findByRole("dialog", { name: "创建训练房" })).toBeInTheDocument();
  });

  it("窄屏下权限晚到时训练房按钮落在元信息区且不挤占标题行", async () => {
    stubMatchMedia(false);
    const { view, self } = tournamentScene("playoffs", "referee");
    presetCEE({ connected: true });
    useCEEStore.setState({ showToast });
    presetCEETournament({
      tournament: watched(view),
      self: { ...self, canCreatePractice: false },
    });
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={[tournamentPath(view.id, "home")]}>
          <Routes>
            <Route
              path={`${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`}
              element={<CEETournamentPage />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );
    expect(screen.queryByRole("button", { name: "训练房" })).toBeNull();
    const headingRow = screen.getByRole("heading", { level: 1 }).parentElement!;
    act(() =>
      useCEETournamentStore.setState({
        self: { ...self, canCreatePractice: true },
      })
    );
    const triggers = await screen.findAllByRole("button", { name: "训练房" });
    expect(triggers).toHaveLength(1);
    expect(headingRow.contains(triggers[0]!)).toBe(false);
    expect(screen.getByRole("banner").contains(triggers[0]!)).toBe(true);
    vi.unstubAllGlobals();
  });
});
