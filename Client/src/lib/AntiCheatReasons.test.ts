import { describe, expect, it } from "vitest";
import type { AdminAntiCheatReview } from "@bakagame/shared";
import { intervalSeconds, recentReviews, reviewReasons } from "./AntiCheatReasons";

const features: AdminAntiCheatReview["features"] = {
  intervals: [1200, 1210, 1190],
  cv: 0.007,
  noSearchGuesses: 7,
  unmatchedSearches: 0,
  guesses: 8,
  firstGuessCorrect: true,
};

const full = (reason: string, patch: Partial<typeof features> = {}) =>
  reviewReasons({ reasons: [reason], features: { ...features, ...patch } })[0].full;

describe("可疑的理由", () => {
  it("四条规则都写成人话，次数取自原始数字", () => {
    expect(full("节奏恒定（间隔变异系数 0.007）")).toBe("8 次猜测的间隔几乎一模一样");
    expect(full("未检索直接猜（7/8 次）")).toBe("8 次猜测里有 7 次没搜索就直接提交");
    expect(full("未检索直接猜（8/8 次）", { noSearchGuesses: 8 })).toBe(
      "8 次猜测全都没搜索就直接提交"
    );
    expect(full("首次猜测即命中")).toBe("第一次就猜中");
    expect(full("检索全部落空（候选里没有本次角色 5 次）", { guesses: 5 })).toBe(
      "5 次都搜过，可搜索结果里从来没有要猜的那个角色"
    );
  });

  it("认不出的规则原样给出，不漏掉", () => {
    expect(full("以后新加的规则（3 次）")).toBe("以后新加的规则（3 次）");
  });
});

describe("间隔的秒数", () => {
  it("十秒以内留一位小数，再长只写整秒", () => {
    expect([1204, 9949, 9950, 12_400, 125_000].map(intervalSeconds)).toEqual([
      "1.2",
      "9.9",
      "10",
      "12",
      "125",
    ]);
  });
});

describe("这个人最近的记录", () => {
  const history = {
    windowDays: 30,
    rounds: 14,
    avgGuesses: 3.21,
    firstGuessHits: 9,
    avgCv: 0.084,
    maxScore: 5,
  };

  it("写成两句话，变异系数说成上下浮动多少", () => {
    expect(recentReviews(history)).toBe(
      "最近 30 天有 14 个回合被记下来，其中 9 个第一次就猜中。平均每回合猜 3.2 次，猜测间隔平均上下浮动 8%，可疑度最高 5。"
    );
  });

  it("算不出浮动、没有第一次就猜中的，不提", () => {
    expect(recentReviews({ ...history, avgCv: null, firstGuessHits: 0 })).toBe(
      "最近 30 天有 14 个回合被记下来。平均每回合猜 3.2 次，可疑度最高 5。"
    );
  });

  it("除了正在看的这一条没有别的", () => {
    expect(recentReviews({ ...history, rounds: 1 })).toBe("最近 30 天只有这一次。");
  });
});
