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
import { TooltipProvider } from "@/components/ui/Tooltip";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import {
  TOURNAMENT_LOBBY_PATH,
  tournamentPath,
  tournamentWatchPath,
  type TournamentTab,
} from "@/lib/tournament/Labels";
import { metricOf, playerRows, statMatches } from "@/lib/tournament/Stats";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  panelScene,
  tournamentScene,
  type PanelMoment,
  type TournamentMoment,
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
    predictions = (own) => own,
    stats = (own) => own,
  }: {
    query?: string;
    predictions?: (own: CEETournamentPredictionsView) => CEETournamentPredictionsView;
    stats?: (own: CEETournamentStatsView) => CEETournamentStatsView;
  } = {}
) {
  const { view, self } = tournamentScene(moment);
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
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[`${tournamentPath(view.id, tab)}${query}`]}>
        <Address />
        <Routes>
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
    await userEvent.click(screen.getByRole("button", { name: "猜中" }));
    expect(holds("hits")).toContain(names()[0]);
    // 表上方跟着写明这一项是什么；皇冠只给总的 Rating。
    expect(await screen.findByRole("table", { name: "猜中数：自己猜中了几题" })).toBeVisible();
    expect(crown()).toBeNull();

    const [first] = names();
    await userEvent.click(screen.getAllByRole("button", { name: `${first}的详细数据` })[0]!);
    const dialog = await screen.findByRole("dialog", { name: new RegExp(first!) });
    const played = rows.find(({ name }) => name === first)!.matches;
    expect(within(dialog).getAllByRole("listitem").length).toBeGreaterThanOrEqual(played);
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
    expect(names().at(-1)).toBe(star!.name);
    expect(heading.compareDocumentPosition(button())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(button().closest("tr")!).getByText("不排名次")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "猜中" }));
    expect(screen.queryByText(/只作参考/)).toBeNull();
    expect(within(button().closest("tr")!).queryByText("不排名次")).toBeNull();
  });
});

describe("立即捡钱", () => {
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
    const [other, held] = within(market("谁会赢")).getAllByRole("button");
    expect(other).toBeDisabled();
    expect(held).toBeEnabled();
    expect(held).toHaveTextContent("押了");
  });

  it("财富榜标出自己那一行；名字一样、名次不同的不算", () => {
    const { scene } = open("finished", "finished", "predictions");
    const { rank, name } = scene.wallet!;
    const current = () => screen.getAllByRole("listitem", { current: true });
    expect(current()).toHaveLength(1);
    expect(current()[0]).toHaveTextContent(name!);
    expect(within(current()[0]!).getByRole("img")).toHaveAccessibleName(`第 ${rank} 名`);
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
    const joined = new Set(
      [...scene.wallet!.bets, ...scene.wallet!.picks].map(({ predictionId }) => predictionId)
    );
    const which = within(screen.getByRole("radiogroup", { name: "看哪些预测" }));
    await userEvent.click(which.getByRole("radio", { name: `我参加的 ${joined.size}` }));
    expect(address()).toContain("show=mine");
    expect(screen.getByText(/押过的还能加注/)).toBeInTheDocument();
    await userEvent.click(which.getByRole("radio", { name: /^已截止/ }));
    expect(address()).toContain("show=done");
    expect(screen.queryByText(/押过的还能加注/)).toBeNull();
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

  it("出线竞猜：挑一个进正选着的格子，切去别的页签再回来没保存的还在", async () => {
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
    expect(screen.getByRole("tab", { name: /立即捡钱/ })).toHaveTextContent("还没保存");
    // 切走之后服务端就不再推这一页，回来时重新给一份。
    act(() => useCEETournamentStore.setState({ predictions: null }));
    act(() => useCEETournamentStore.setState({ predictions: scene.predictions }));
    await userEvent.click(screen.getByRole("tab", { name: /立即捡钱/ }));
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

  it("上面那句教怎么参加的只说还能动的：只有竞猜能改时不提加注，都截止了就不写", () => {
    const { scene } = open("major", "pickemOpen", "predictions", undefined, {
      query: "?show=mine",
      predictions: (own) => ({
        ...own,
        predictions: own.predictions.filter(({ spec }) => spec.kind === "pickem"),
      }),
    });
    expect(screen.getByText("点名字放进格子，挑好了记得保存。")).toBeInTheDocument();
    const { predictions } = scene.predictions!;
    act(() =>
      useCEETournamentStore.setState({
        predictions: {
          ...scene.predictions!,
          predictions: predictions.map((entry) => ({ ...entry, status: "closed" as const })),
        },
      })
    );
    expect(screen.queryByText(/挑好了记得保存|还能加注/)).toBeNull();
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
