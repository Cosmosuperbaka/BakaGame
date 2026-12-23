import type { AdminAntiCheatReview, AdminAntiCheatAggregate } from "@bakagame/shared";

type Features = AdminAntiCheatReview["features"];

export interface ReviewReason {
  /** 列表里几条连成一句用。 */
  brief: string;
  /** 详情里单独一行，带上具体次数。 */
  full: string;
}

/**
 * 命中的规则在库里存成一句带术语的话（如「节奏恒定（间隔变异系数 0.034）」）。
 * 按开头认出是哪条规则，再用同一条记录里的原始数字写成人话。
 */
const RULES: ReadonlyArray<readonly [prefix: string, read: (features: Features) => ReviewReason]> =
  [
    [
      "节奏恒定",
      ({ guesses }) => ({
        brief: "每次间隔几乎一样",
        full: `${guesses} 次猜测的间隔几乎一模一样`,
      }),
    ],
    [
      "未检索直接猜",
      ({ guesses, noSearchGuesses }) => ({
        brief: "没搜索就猜",
        full:
          noSearchGuesses === guesses
            ? `${guesses} 次猜测全都没搜索就直接提交`
            : `${guesses} 次猜测里有 ${noSearchGuesses} 次没搜索就直接提交`,
      }),
    ],
    ["首次猜测即命中", () => ({ brief: "第一次就猜中", full: "第一次就猜中" })],
    [
      "检索全部落空",
      ({ guesses }) => ({
        brief: "搜到的都不是要猜的",
        full: `${guesses} 次都搜过，可搜索结果里从来没有要猜的那个角色`,
      }),
    ],
  ];

/** 认不出的原样给出：以后服务端加了新规则，也不会在这里漏掉。 */
export const reviewReasons = ({
  reasons,
  features,
}: Pick<AdminAntiCheatReview, "reasons" | "features">): ReviewReason[] =>
  reasons.map((reason) => {
    const rule = RULES.find(([prefix]) => reason.startsWith(prefix));
    return rule ? rule[1](features) : { brief: reason, full: reason };
  });

/** 间隔写成秒：十秒以内留一位小数，看得出齐不齐。 */
export const intervalSeconds = (milliseconds: number): string =>
  milliseconds < 9_950 ? (milliseconds / 1000).toFixed(1) : String(Math.round(milliseconds / 1000));

/** 同一个人最近还被记下过多少回合；条数里含正在看的这一条。 */
export const recentReviews = ({
  windowDays,
  rounds,
  avgGuesses,
  firstGuessHits,
  avgCv,
  maxScore,
}: AdminAntiCheatAggregate): string => {
  if (rounds <= 1) return `最近 ${windowDays} 天只有这一次。`;
  const lucky = firstGuessHits ? `，其中 ${firstGuessHits} 个第一次就猜中` : "";
  const rhythm = avgCv === null ? "" : `，猜测间隔平均上下浮动 ${Math.round(avgCv * 100)}%`;
  return `最近 ${windowDays} 天有 ${rounds} 个回合被记下来${lucky}。平均每回合猜 ${avgGuesses.toFixed(1)} 次${rhythm}，可疑度最高 ${maxScore}。`;
};
