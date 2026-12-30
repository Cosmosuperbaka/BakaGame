import { send, sent } from "@/test/TournamentManageKit";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { isBetPrediction, type BetPrediction } from "@/lib/tournament/Predictions";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { panelScene, tournamentScene, type PanelMoment } from "@/stories/fixtures/CEETournament";
import { CEETournamentBetPage } from "./CEETournamentBetPage";
import { CEETournamentBetResults } from "./CEETournamentBetResults";
import { CEETournamentMarket } from "./CEETournamentMarket";
import { CEETournamentMarkets } from "./CEETournamentMarkets";
import { CEETournamentPredictionAnswer } from "./CEETournamentPredictionAnswer";
import { CEETournamentPredictionList } from "./CEETournamentPredictionList";
import { CEETournamentWallet } from "./CEETournamentWallet";

const betsIn = (moment: PanelMoment) => {
  const { predictions, wallet } = panelScene(moment);
  return { predictions: predictions.predictions.filter(isBetPrediction), wallet };
};

it("公布结果：选中的写进按钮，改主意选「都不算」就换成退回", async () => {
  const custom = betsIn("betting").predictions.find(({ spec }) => spec.kind === "custom")!;
  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
      <CEETournamentPredictionAnswer open origin={null} prediction={custom} onClose={() => {}} />
    </CEETournamentStoryScope>
  );
  const pressed = () =>
    screen.getAllByRole("button", { pressed: true }).map(({ textContent }) => textContent);
  const answer = (name: RegExp) => screen.getByRole("button", { name });
  expect(answer(/^会/)).toHaveFocus();
  expect(answer(/^公布结果/)).toBeDisabled();
  await userEvent.click(answer(/^不会/));
  expect(pressed()).toEqual(["不会"]);
  expect(answer(/^公布：不会/)).toBeEnabled();
  await userEvent.click(answer(/^会/));
  expect(answer(/^公布：这 2 个/)).toBeEnabled();
  await userEvent.click(answer(/^都不算/));
  expect(pressed()).toEqual(["都不算，押的全部退回"]);
  expect(answer(/^全部退回/)).toBeEnabled();
});

it("同一场的几项写着同一句说明时，只在这一组开头写一次", () => {
  const { predictions, wallet } = betsIn("finished");
  const note = "这一场改判了";
  const spec = predictions.map(({ spec }) => spec).find((entry) => "matchId" in entry);
  const matchId = spec && "matchId" in spec ? spec.matchId : "";
  const rows = predictions
    .filter((entry) => "matchId" in entry.spec && entry.spec.matchId === matchId)
    .map((entry) => ({ ...entry, note }));
  expect(rows.length).toBeGreaterThan(1);
  render(
    <CEETournamentStoryScope scene={tournamentScene("finished")}>
      <CEETournamentBetResults predictions={rows} wallet={wallet} />
    </CEETournamentStoryScope>
  );
  expect(screen.getAllByText(note)).toHaveLength(1);
});

it("押过的一项同时写着押了多少和几个人押", () => {
  const { predictions, wallet } = betsIn("betting");
  const winner = predictions.find(
    ({ id, spec }) =>
      spec.kind === "winner" && wallet!.bets.some(({ predictionId }) => predictionId === id)
  )!;
  const bet = wallet!.bets.find(({ predictionId }) => predictionId === winner.id)!;
  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentMarket prediction={winner} wallet={wallet} closing={false} late={false} />
    </CEETournamentStoryScope>
  );
  const mine = screen
    .getAllByRole("button")
    .find(({ textContent }) => textContent.includes(`押了 ${bet.stake}`))!;
  expect(mine).toHaveTextContent(/倍\d+ 人押/);
});

it("管理列表里还没人押的不写押了多少", () => {
  const { predictions } = betsIn("betting");
  const winner = predictions.find(
    ({ spec, status }) => spec.kind === "winner" && status === "open"
  )!;
  const options = winner.options.map((option) => ({ ...option, pool: 100, backers: 0 }));
  const { container } = render(
    <TooltipProvider>
      <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
        <CEETournamentPredictionList
          predictions={[{ ...winner, options, backers: 0 }]}
          suggest={null}
        />
      </CEETournamentStoryScope>
    </TooltipProvider>
  );
  expect(container).toHaveTextContent("还没有人参加");
  expect(container).not.toHaveTextContent("一共押了");
});

it("等着公布结果的排在推荐前面，其余在推荐后面", () => {
  const { predictions } = betsIn("betting");
  const custom = predictions.find(({ spec }) => spec.kind === "custom")!;
  const shown = [custom, { ...custom, id: "answer", status: "closed" as const }];
  const { container } = render(
    <TooltipProvider>
      <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
        <CEETournamentPredictionList predictions={shown} suggest={<p>推荐的几项</p>} />
      </CEETournamentStoryScope>
    </TooltipProvider>
  );
  const text = container.textContent;
  expect(text.indexOf("等你公布结果")).toBeGreaterThanOrEqual(0);
  expect(text.indexOf("等你公布结果")).toBeLessThan(text.indexOf("推荐的几项"));
  expect(text.indexOf("推荐的几项")).toBeLessThan(text.indexOf("正开着"));
});

const makeMultiple = (patch: Partial<BetPrediction> = {}): BetPrediction => ({
  id: "multi-1",
  spec: {
    kind: "custom",
    selection: "multiple",
    title: "哪些队能进前三",
    options: ["甲队", "乙队", "丙队"],
    closeAt: Date.now() + 3_600_000,
  },
  createdAt: Date.now() - 10_000,
  status: "open",
  closesAt: Date.now() + 3_600_000,
  options: [
    { id: "0", pool: 0, backers: 3 },
    { id: "1", pool: 0, backers: 1 },
    { id: "2", pool: 0, backers: 2 },
  ],
  combinations: { total: 650, stakes: { "0,2": 100, "0": 150, "0,1,2": 100 } },
  backers: 3,
  winners: [],
  perfect: [],
  winless: [],
  note: null,
  cancelled: null,
  ...patch,
});

it("多选预测：一次押一组选项，已押后只能追加原组合", async () => {
  const { wallet } = betsIn("betting");
  const multi = makeMultiple();
  send.mockClear();
  const view = render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentMarket
        prediction={multi}
        wallet={{ ...wallet!, balance: 1000, staked: 0, bets: [] }}
        closing={false}
        late={false}
      />
    </CEETournamentStoryScope>
  );
  await userEvent.click(screen.getByRole("button", { name: /丙队/ }));
  await userEvent.click(screen.getByRole("button", { name: /甲队/ }));
  expect(screen.getByText(/已选组合（2 项）：甲队 \+ 丙队/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "押下" }));
  expect(sent("cee.tournament.bet")).toEqual([
    expect.objectContaining({ predictionId: "multi-1", option: ["0", "2"], stake: 100 }),
  ]);

  // 已押原组合：乙队禁用，点追加原组合发出原数组。
  view.rerender(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentMarket
        prediction={multi}
        wallet={{
          ...wallet!,
          balance: 900,
          staked: 100,
          bets: [{ predictionId: "multi-1", option: ["0", "2"], stake: 100, payout: null }],
        }}
        closing={false}
        late={false}
      />
    </CEETournamentStoryScope>
  );
  expect(screen.getByRole("button", { name: /乙队/ })).toBeDisabled();
  expect(screen.getByText(/只能给原组合加注/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "追加原组合" }));
  await userEvent.click(screen.getByRole("button", { name: "押下" }));
  expect(sent("cee.tournament.bet").at(-1)).toMatchObject({
    predictionId: "multi-1",
    option: ["0", "2"],
    stake: 100,
  });
});

it("公布结果：判断题互斥单选；多选题展示组合彩池结算预览", async () => {
  const boolPred = makeMultiple({
    id: "bool-1",
    status: "closed",
    spec: {
      kind: "custom",
      selection: "boolean",
      title: "会打满吗",
      options: ["会", "不会"],
      closeAt: Date.now() - 10_000,
    },
    options: [
      { id: "0", pool: 200, backers: 1 },
      { id: "1", pool: 100, backers: 0 },
    ],
    combinations: undefined,
  });
  const first = render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
      <CEETournamentPredictionAnswer open origin={null} prediction={boolPred} onClose={() => {}} />
    </CEETournamentStoryScope>
  );
  await userEvent.click(screen.getByRole("button", { name: /^会/ }));
  await userEvent.click(screen.getByRole("button", { name: /^不会/ }));
  const pressed = within(screen.getByRole("group"))
    .getAllByRole("button", { pressed: true })
    .map(({ textContent }) => textContent);
  expect(pressed).toHaveLength(1);
  expect(pressed[0]).toMatch(/^不会/);
  first.unmount();

  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
      <CEETournamentPredictionAnswer
        open
        origin={null}
        prediction={makeMultiple({ status: "closed" })}
        onClose={() => {}}
      />
    </CEETournamentStoryScope>
  );
  await userEvent.click(screen.getByRole("button", { name: /^甲队/ }));
  await userEvent.click(screen.getByRole("button", { name: /^丙队/ }));
  expect(
    await screen.findByText(/该组合共押了 100，公布后按整组彩池 650 派彩/)
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "公布组合（2 项）" })).toBeEnabled();
});

it("最终冠军卡片突出显示冠军与队伍选项；结算与钱包正确展示多选盈亏和记录入口", async () => {
  const { predictions, wallet } = betsIn("betting");
  const champion = predictions.find(({ spec }) => spec.kind === "champion")!;
  const first = render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentMarkets
        predictions={[champion]}
        late={new Set()}
        wallet={{ ...wallet!, bets: [] }}
      />
    </CEETournamentStoryScope>
  );
  expect(screen.getByRole("heading", { name: "最终冠军" })).toBeInTheDocument();
  expect(screen.getByText(/选出哪支队会是最终冠军/)).toBeInTheDocument();
  first.unmount();

  const settledWin = makeMultiple({ id: "m-win", status: "settled", winners: ["0", "2"] });
  const settledVoid = makeMultiple({ id: "m-void", status: "void", winners: [] });
  const onShowMine = vi.fn();
  const nextWallet = {
    ...wallet!,
    balance: 1200,
    staked: 50,
    bets: [
      { predictionId: "m-win", option: ["0", "2"], stake: 200, payout: 500 },
      { predictionId: "m-void", option: ["0", "1"], stake: 100, payout: 100 },
      { predictionId: "open-1", option: "0", stake: 50, payout: null },
    ],
  };
  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentWallet
        wallet={nextWallet}
        gamblers={12}
        killLine={1000}
        onShowMine={onShowMine}
      />
      <CEETournamentBetResults predictions={[settledWin, settledVoid]} wallet={nextWallet} />
    </CEETournamentStoryScope>
  );
  expect(screen.getByText("1 项进行中")).toBeInTheDocument();
  expect(screen.getByText("2 项")).toBeInTheDocument();
  expect(screen.getAllByText("+300")).toHaveLength(2);
  expect(screen.getByText(/押了「甲队 \+ 丙队」200 · 派回 500/)).toBeInTheDocument();
  expect(screen.getByText("退回")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "我的记录" }));
  expect(onShowMine).toHaveBeenCalledOnce();
});

it("Bakabet 开放预测引导文案按是否含多选动态区分，避免误导", async () => {
  const { predictions, wallet } = betsIn("betting");
  const singleOpen = predictions.find(
    ({ status, spec }) => status === "open" && spec.kind !== "custom"
  )!;
  const multiOpen = makeMultiple({ id: "open-multi", status: "open" });
  const data = { board: [], gamblers: 3, killLine: 1000 };
  const viewOf = (list: BetPrediction[]) => (
    <MemoryRouter>
      <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
        <CEETournamentBetPage data={data} predictions={list} late={new Set()} wallet={wallet} />
      </CEETournamentStoryScope>
    </MemoryRouter>
  );

  const { rerender } = render(viewOf([singleOpen]));
  expect(screen.getByText("点一个选项押积分，押中按截止时的倍率拿回。")).toBeInTheDocument();

  rerender(viewOf([multiOpen]));
  expect(
    await screen.findByText("先勾选要押的组合再下注，全对且不多选按截止时的倍率拿回。")
  ).toBeInTheDocument();
  expect(screen.queryByText(/点一个选项押积分/)).toBeNull();

  rerender(viewOf([singleOpen, multiOpen]));
  expect(
    await screen.findByText(
      "单选与判断点一项押积分，多选先勾选整组再下注，押中按截止时的倍率拿回。"
    )
  ).toBeInTheDocument();
});
