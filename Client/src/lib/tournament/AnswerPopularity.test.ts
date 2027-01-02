import { describe, expect, it } from "vitest";
import { parsePopularity, popularityProblem, popularityText } from "./AnswerPopularity";

describe("题目角色的人气区间", () => {
  it("留空是不限，0 是 0", () => {
    expect(parsePopularity("")).toBeNull();
    expect(parsePopularity("  ")).toBeNull();
    expect(parsePopularity("0")).toBe(0);
    expect(parsePopularity(" １２０ ")).toBe(120);
  });

  it.each(["-5", "1.5", "1,000", "abc", "1e3", "9007199254740992", "9".repeat(400)])(
    "填「%s」算填错，存进草稿再读出来也不会变成不限",
    (text) => {
      const stored = JSON.parse(JSON.stringify(parsePopularity(text))) as number | null;
      expect(stored).not.toBeNull();
      expect(popularityProblem({ min: stored, max: null })).not.toBeNull();
      expect(popularityProblem({ min: null, max: stored })).not.toBeNull();
    }
  );

  it("两头相等、只填一头、都不填都行，倒过来不行", () => {
    for (const range of [
      undefined,
      { min: null, max: null },
      { min: 0, max: 0 },
      { min: 5, max: 5 },
      { min: 5, max: null },
      { min: null, max: Number.MAX_SAFE_INTEGER },
    ])
      expect(popularityProblem(range)).toBeNull();
    expect(popularityProblem({ min: 6, max: 5 })).toBe("最低人气不能高于最高人气");
  });

  it("几种区间各有说法，0 照样写出来", () => {
    expect(popularityText(undefined)).toBeNull();
    expect(popularityText({ min: null, max: null })).toBeNull();
    expect(popularityText({ min: 0, max: null })).toBe("角色人气不低于 0");
    expect(popularityText({ min: null, max: 0 })).toBe("角色人气不高于 0");
    expect(popularityText({ min: 100, max: 500 })).toBe("角色人气 100–500");
    expect(popularityText({ min: 100, max: 100 })).toBe("角色人气正好 100");
  });
});
