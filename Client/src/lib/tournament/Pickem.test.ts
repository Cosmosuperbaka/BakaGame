import { describe, expect, it } from "vitest";
import type {
  CEETournamentPredictionStatus,
  CEETournamentStageView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_PURSE as PURSE } from "@bakagame/shared/values";
import { panelScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  advancingOf,
  coinHint,
  coinSteps,
  currentPickem,
  defaultPickemStage,
  defaultTiers,
  fitPickemStage,
  fitTiers,
  isBetterCoin,
  isStageBegun,
  pickableStages,
  pickemOf,
  pickemStages,
  type PickemPrediction,
} from "./Pickem";

const { view } = tournamentScene("major");
const [swiss, finals] = view.stages as [CEETournamentStageView, CEETournamentStageView];

/** 几个阶段的竞猜，按次序给状态；编号就是 s0、s1…… */
const stages = (...statuses: CEETournamentPredictionStatus[]) =>
  statuses.map(
    (status, index) => ({ id: `s${index}`, status, cancelled: null }) as unknown as PickemPrediction
  );
type Hand = Pick<CEETournamentWalletView, "coin" | "picks">;
/** 手里的硬币，与挑过的各阶段过没过。 */
const holding = (coin: Hand["coin"], picks: Record<string, boolean> = {}): Hand => ({
  coin,
  picks: Object.entries(picks).map(([predictionId, passed]) => ({
    predictionId,
    picks: { perfect: [], advance: [], winless: [] },
    right: null,
    passed,
  })),
});

describe("硬币怎么升级", () => {
  it("铜币参加就有，往上每一级写明要过几个阶段、发多少积分", () => {
    expect(coinSteps([1, 2, 4], stages("open", "waiting", "waiting", "waiting"))).toEqual([
      { coin: "bronze", need: 0, reward: 0 },
      { coin: "silver", need: 1, reward: PURSE.upgrades[0] },
      { coin: "gold", need: 2, reward: PURSE.upgrades[1] },
      { coin: "diamond", need: 4, reward: PURSE.upgrades[2] },
    ]);
  });

  it("有阶段作废，要求跟着降到剩下的个数；赛事到点没打完的也算作废", () => {
    const needs = coinSteps([1, 2, 3], stages("settled", "void", "settled")).map(
      ({ need }) => need
    );
    expect(Math.max(...needs)).toBe(2);
  });

  it("越往后的硬币越高级", () => {
    expect(isBetterCoin("silver", "bronze")).toBe(true);
    expect(isBetterCoin("gold", "diamond")).toBe(false);
    expect(isBetterCoin("gold", "gold")).toBe(false);
  });
});

describe("接下来怎么办", () => {
  const hint = (statuses: CEETournamentPredictionStatus[], hand: Hand, tiers = [1, 2]) => {
    const predictions = stages(...statuses);
    return coinHint(coinSteps(tiers, predictions), predictions, hand);
  };

  it("还没参加：能挑的教他怎么拿铜币，都截止了就说没赶上", () => {
    expect(hint(["open", "waiting"], holding(null))).toContain("就有一枚铜币");
    expect(hint(["closed", "settled"], holding(null))).toContain("没赶上");
  });

  it("放进来的阶段都作废了，不说成没赶上，也不说不够升", () => {
    expect(hint(["void", "void"], holding(null))).toBe("眼下没有能挑的阶段");
    expect(hint(["void"], holding("bronze", { s0: false }))).toBe("眼下没有能挑的阶段");
    expect(hint([], holding(null))).toBe("眼下没有能挑的阶段");
  });

  it("还差几个阶段升到哪一种", () => {
    expect(hint(["open", "waiting"], holding("bronze"))).toBe("再过 1 个阶段，升到银币");
    expect(hint(["settled", "open"], holding("silver", { s0: true }))).toBe(
      "再过 1 个阶段，升到金币"
    );
    expect(hint(["open", "waiting", "waiting"], holding("bronze"), [2, 3])).toBe(
      "再过 2 个阶段，升到银币"
    );
  });

  it("剩下的都过也不够就直说；截止了的，自己挑过才算还有机会", () => {
    expect(hint(["settled", "settled"], holding("bronze", { s0: false, s1: false }))).toBe(
      "剩下的阶段不够升到银币了"
    );
    expect(hint(["settled", "closed"], holding("bronze", { s0: false }))).toContain("不够升到银币");
    expect(hint(["settled", "closed"], holding("bronze", { s0: false, s1: false }))).toBe(
      "再过 1 个阶段，升到银币"
    );
  });

  it("到顶了", () => {
    expect(hint(["settled", "settled"], holding("gold", { s0: true, s1: true }))).toContain(
      "最高级"
    );
  });
});

describe("先看哪个阶段", () => {
  const first = (...statuses: CEETournamentPredictionStatus[]) =>
    currentPickem(stages(...statuses))?.id;

  it("能挑的，其次正在打的，再是等人选的；都打完了看最后一个", () => {
    expect(first("closed", "open", "waiting")).toBe("s1");
    expect(first("settled", "closed", "waiting")).toBe("s1");
    expect(first("settled", "waiting")).toBe("s1");
    expect(first("settled", "settled")).toBe("s1");
    expect(first()).toBeUndefined();
  });

  it("照赛制图的次序排；阶段已经删掉的排最后，Bakabet 的不算", () => {
    const { predictions } = panelScene("pickemOpen").predictions;
    const [m, f] = predictions as [PickemPrediction, PickemPrediction];
    const gone = { ...m, id: "gone", cancelled: { place: "旧阶段", names: [] } };
    const bet = panelScene("betting").predictions.predictions[0]!;
    expect(pickemStages([gone, f, bet, m], view.stages).map(({ id }) => id)).toEqual([
      m.id,
      f.id,
      "gone",
    ]);
  });
});

describe("主办方的设置", () => {
  it("出线几方照后面的阶段接走的来；没接、或全接走了就分不出", () => {
    expect(advancingOf(swiss, view.stages)).toBe(8);
    expect(advancingOf(finals, view.stages)).toBeNull();
    const all = { entries: [{ kind: "ranks" as const, stageId: "m", ranks: [1, 2] }] };
    expect(advancingOf({ id: "m", seats: swiss.seats.slice(0, 2) }, [all])).toBeNull();
  });

  it("默认：十六进八的瑞士轮挑十个、猜对五个；八方的决赛圈猜四强", () => {
    expect(defaultPickemStage(swiss, view.stages)).toEqual({
      stageId: swiss.id,
      cut: 8,
      perfect: 2,
      winless: 2,
      pass: 5,
    });
    expect(defaultPickemStage(finals, view.stages)).toMatchObject({ cut: 4, perfect: 0, pass: 2 });
  });

  it("人少的决赛圈猜冠军；一胜就出线的瑞士轮，全胜和出线是同一批人，不另猜", () => {
    const four = { ...finals, seats: finals.seats.slice(0, 4) };
    expect(defaultPickemStage(four, [four])).toMatchObject({ cut: 1, pass: 1 });
    const quick = {
      ...swiss,
      seats: swiss.seats.slice(0, 4),
      format: { ...swiss.format, wins: 1, losses: 1 },
    } as CEETournamentStageView;
    const next = { ...finals, entries: [{ kind: "ranks" as const, stageId: "m", ranks: [1, 2] }] };
    expect(defaultPickemStage(quick, [quick, next])).toMatchObject({
      cut: 2,
      perfect: 0,
      winless: 0,
      pass: 1,
    });
  });

  it("名额改小，全胜、全败与猜对几个跟着压到填得下", () => {
    const stage = { stageId: "m", cut: 1, perfect: 2, winless: 2, pass: 5 };
    expect(fitPickemStage(stage, 16)).toEqual({ ...stage, perfect: 1, pass: 3 });
    expect(fitPickemStage({ ...stage, cut: 15 }, 16)).toMatchObject({ winless: 1, pass: 5 });
  });

  it("默认的升级线：阶段够多分三级、全过才到顶，少的只有前几级", () => {
    expect([1, 2, 3, 5, 6].map(defaultTiers)).toEqual([
      [1],
      [1, 2],
      [1, 2, 3],
      [2, 3, 5],
      [2, 4, 6],
    ]);
  });

  it("增减阶段：没动过的升级线重算，动过的留着、够不着的往下压、缺的级补上", () => {
    expect(fitTiers([2, 3, 5], 5, 4)).toEqual(defaultTiers(4));
    expect(fitTiers([1, 2, 5], 5, 4)).toEqual([1, 2, 4]);
    expect(fitTiers([1, 4, 5], 5, 3)).toEqual([1, 2, 3]);
    expect(fitTiers([2], 2, 3)).toEqual([1, 2, 3]);
    expect(fitTiers([1, 2], 2, 0)).toEqual([1]);
  });

  it("只有要打比赛、至少两方的阶段能放进来；开打过的不能再动", () => {
    const { view: drawn } = tournamentScene("drawn");
    expect(pickableStages(drawn).map(({ format }) => format.kind)).not.toContain("split");
    expect(isStageBegun(view, swiss.id)).toBe(true);
    expect(isStageBegun(view, finals.id)).toBe(false);
  });

  it("眼下存着的设置从推来的数据里读回来；没开是空的", () => {
    expect(pickemOf(panelScene("pickemOpen").predictions)).toEqual({
      tiers: [1, 2],
      stages: [
        { stageId: "m", cut: 8, perfect: 2, winless: 2, pass: 5 },
        { stageId: "f", cut: 4, perfect: 0, winless: 0, pass: 2 },
      ],
    });
    expect(pickemOf(panelScene("betting").predictions)).toBeNull();
  });

  it("改赛制去掉过阶段：升级线先压到够得着；有阶段开打、升级线锁住了的照原样", () => {
    const { predictions } = panelScene("pickemOpen").predictions;
    const [m, f] = predictions as [PickemPrediction, PickemPrediction];
    const tiers = (rows: PickemPrediction[]) =>
      pickemOf({ coin: { tiers: [1, 2, 3] }, predictions: rows })!.tiers;
    expect(tiers([m, f])).toEqual([1, 2]);
    expect(tiers([])).toEqual([1]);
    expect(tiers([{ ...m, status: "closed" }, f])).toEqual([1, 2, 3]);
  });
});
