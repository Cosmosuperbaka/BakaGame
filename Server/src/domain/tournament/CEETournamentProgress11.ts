/**
 * Rating1.1 的每手推进。输入是同一份事先冻结的参考分布，不读取当局答案、未公开标签或实时题库。
 * 每一方每一题新建一份状态。首末年份成对过滤，避免把同一条年份限制重复计算。
 */
import type { CEEFeedback } from "../../shared/CEE";
import { compareCEENumericClue } from "../CEERules";

type Histogram<T> = readonly (readonly [value: T, count: number])[];
export interface CEETournamentReference11 {
  gender: Histogram<string>;
  popularity: Histogram<number>;
  rating: Histogram<number>;
  appearancesCount: Histogram<number>;
  years: Histogram<readonly [first: number, last: number]>;
}
export type CEETournamentFeedback11 = Omit<CEEFeedback, "sharedAppearances"> & {
  sharedAppearances: readonly { id: number }[];
};

function mass<T>(rows: Histogram<T>) {
  return rows.reduce((sum, [, count]) => {
    if (!Number.isSafeInteger(count) || count <= 0) throw new Error("参考频数必须是正整数");
    return sum + count;
  }, 0);
}

/** 累计排除的参考频率换算成信息量。留一小份未知质量，罕见值或空桶不会得到无限分。 */
class Range<T> {
  private remaining: number;
  private readonly reserve: number;

  constructor(
    private rows: Histogram<T>,
    maxBits: number
  ) {
    this.remaining = mass(rows);
    if (!(this.remaining > 0 && Number.isFinite(this.remaining)))
      throw new Error("缺少可用的参考分布");
    this.reserve = this.remaining / (2 ** maxBits - 1);
  }

  narrow(keep: (value: T) => boolean) {
    const before = this.remaining;
    this.rows = this.rows.filter(([value]) => keep(value));
    this.remaining = mass(this.rows);
    return Math.log2((before + this.reserve) / (this.remaining + this.reserve));
  }
}

type NumericField = Parameters<typeof compareCEENumericClue>[0];
function agrees(field: NumericField, feedback: CEETournamentFeedback11, answer: number) {
  const { comparison, value } = feedback[field];
  return (
    comparison === "?" ||
    typeof value !== "number" ||
    value < 0 ||
    compareCEENumericClue(field, value, answer).comparison === comparison
  );
}

export class CEETournamentKnowledge11 {
  private readonly gender: Range<string>;
  private readonly popularity: Range<number>;
  private readonly rating: Range<number>;
  private readonly appearancesCount: Range<number>;
  private readonly years: Range<readonly [number, number]>;
  private readonly tags = new Set<string>();
  private shared = false;

  constructor(reference: CEETournamentReference11) {
    this.gender = new Range(reference.gender, 2);
    this.popularity = new Range(reference.popularity, 5);
    this.rating = new Range(reference.rating, 5);
    this.appearancesCount = new Range(reference.appearancesCount, 5);
    this.years = new Range(reference.years, 10);
  }

  /** 标签没有可靠的反向索引。只奖首次点亮，按文本去重，越往后越少，合计不超过四分。 */
  private readTags({ tags, extraTags }: CEETournamentFeedback11) {
    const before = this.tags.size;
    for (const tag of tags) {
      if (tag.matched && !tag.hidden && tag.text) this.tags.add(tag.text);
    }
    for (const section of extraTags) {
      for (const tag of section.tags) {
        if (tag.matched && tag.text) this.tags.add(tag.text);
      }
    }
    const value = (n: number) => (4 * n) / (n + 4);
    return value(this.tags.size) - value(before);
  }

  observe(feedback: CEETournamentFeedback11) {
    const {
      gender: { value, comparison },
    } = feedback;
    const gender =
      (comparison === "yes" || comparison === "no") && value !== "?"
        ? this.gender.narrow((candidate) => (candidate === value) === (comparison === "yes"))
        : 0;
    const shared = !this.shared && feedback.sharedAppearances.length > 0;
    if (shared) this.shared = true;
    const parts = {
      gender,
      popularity: this.popularity.narrow((n) => agrees("popularity", feedback, n)),
      rating: this.rating.narrow((n) => agrees("rating", feedback, n)),
      appearancesCount: this.appearancesCount.narrow((n) =>
        agrees("appearancesCount", feedback, n)
      ),
      years: this.years.narrow(
        ([first, last]) =>
          agrees("earliestAppearance", feedback, first) &&
          agrees("latestAppearance", feedback, last)
      ),
      tags: this.readTags(feedback),
      // 共同登场只认第一次。同系列另按实际得分记账，不在这里叠加。
      shared: shared ? 2 : 0,
    };
    return { parts, progress: Object.values(parts).reduce((sum, n) => sum + n, 0) };
  }
}
