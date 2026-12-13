import { describe, expect, it } from "vitest";

import {
  FAMILIES,
  isChineseFontCodepoint,
  buildChunkPlan,
  buildFontCss,
  chunkCodepoints,
  formatUnicodeRange,
  gb2312Codepoints,
  hashCodepoints,
} from "../../scripts/font-subset-plan.mjs";

describe("font-subset-plan", () => {
  it("GB2312 覆盖一级与二级常用汉字", () => {
    const codepoints = gb2312Codepoints();
    expect(codepoints.length).toBeGreaterThanOrEqual(6_000);
    expect(codepoints).toContain(0x4e00);
    expect(codepoints).toContain(0x7684);
  });

  it("unicode-range 合并连续码位并去重", () => {
    expect(formatUnicodeRange([0x40, 0x20, 0x21, 0x22, 0x30, 0x31, 0x20])).toBe(
      "U+20-22,U+30-31,U+40"
    );
    expect(formatUnicodeRange([])).toBe("");
  });

  it("按大小切分且不丢字、不重复", () => {
    const codepoints = Array.from({ length: 25 }, (_, index) => 0x4e00 + index);
    const chunks = chunkCodepoints(codepoints, 10);
    expect(chunks.map((chunk) => chunk.length)).toEqual([10, 10, 5]);
    expect(chunks.flat()).toEqual(codepoints);
  });

  it("常用字按词频分片，其余按码位分片", () => {
    const chunks = buildChunkPlan({
      baseCodepoints: [0x20, 0x21],
      extendedCodepoints: [0x4e00, 0x4e01, 0x4e02, 0x4e03],
      frequencyOrder: [0x4e02, 0x4e00],
      chunkSizes: { base: 10, common: 2, rest: 10 },
      commonCodepointCount: 2,
    });
    expect(chunks.map((chunk) => chunk.kind)).toEqual(["base", "common", "rest"]);
    expect(chunks[1].cps).toEqual([0x4e02, 0x4e00]);
    expect(chunks[2].cps).toEqual([0x4e01, 0x4e03]);
    expect(new Set(chunks.flatMap((chunk) => chunk.cps)).size).toBe(6);
  });

  it("词频表之外的字按层分片：越稀有的层块越小，每个字只落一片", () => {
    const extended = Array.from({ length: 40 }, (_, index) => 0x4e00 + index);
    const chunks = buildChunkPlan({
      baseCodepoints: [0x20],
      extendedCodepoints: extended,
      // 前 4 个是常用字，随后 6 个是有词频的次常用字，再 5 个只在国标字表里。
      frequencyOrder: extended.slice(0, 10),
      gb2312Order: extended.slice(10, 15),
      chunkSizes: { base: 10, common: 4, frequent: 3, gb2312: 2, rest: 100 },
      commonCodepointCount: 4,
    });
    expect(chunks.map((chunk) => [chunk.kind, chunk.cps.length])).toEqual([
      ["base", 1],
      ["common", 4],
      ["frequent", 3],
      ["frequent", 3],
      ["gb2312", 2],
      ["gb2312", 2],
      ["gb2312", 1],
      ["rest", 25],
    ]);
    const placed = chunks.flatMap((chunk) => chunk.cps);
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed).toHaveLength(41);
  });

  it("分片不依赖项目源码：同一份字体输入永远得到同一份分片", () => {
    const options = {
      baseCodepoints: [0x20],
      extendedCodepoints: [0x4e00, 0x4e01, 0x4e02],
      frequencyOrder: [0x4e01],
    };
    expect(buildChunkPlan(options)).toEqual(buildChunkPlan(options));
  });

  it("完整字符集里的非 CJK 扩展字符也会进入分包", () => {
    const chunks = buildChunkPlan({
      baseCodepoints: [0x20],
      extendedCodepoints: [0x4e00, 0xac00],
      frequencyOrder: [0x4e00],
      chunkSizes: { base: 10, common: 10, rest: 10 },
    });
    expect(chunks.flatMap((chunk) => chunk.cps)).toContain(0xac00);
  });

  it("基础字符与扩展字符重叠时直接报错", () => {
    expect(() =>
      buildChunkPlan({
        baseCodepoints: [0x20, 0x4e00],
        extendedCodepoints: [0x4e00],
      })
    ).toThrow(/重复/);
  });

  it("字体 CSS 只引用 woff2 子集并覆盖声明的全部字重", () => {
    const chunk = { index: 0, kind: "base" as const, cps: [0x20, 0x21] };
    const css = buildFontCss({
      wenkai: [{ ...chunk, cps: [0x6977] }],
      "wenkai-mono": [chunk],
      "neo-zhisong": [{ ...chunk, cps: [0x5b8b] }],
      "neo-xihei": [{ ...chunk, cps: [0x9ed1] }],
    });
    for (const family of FAMILIES) {
      expect(css).toContain(`font-family: "${family.family}"`);
      for (const { weight } of family.weights) {
        expect(css).toContain(`font-weight: ${weight}`);
      }
    }
    expect(css).toMatch(/LXGW Neo ZhiSong Plus.*lxgw-neo-zhisong-400-00\.woff2.*U\+5B8B/);
    expect(css).toMatch(/LXGW Neo XiHei Plus.*lxgw-neo-xihei-400-00\.woff2.*U\+9ED1/);
    expect(css).toContain("font-display: swap");
    expect(css).toContain("unicode-range: U+20-21");
    expect(css).not.toMatch(/\.ttf|\.otf/);
  });

  it("码位哈希与顺序无关", () => {
    expect(hashCodepoints([0x4e00, 0x4e01])).toBe(hashCodepoints([0x4e01, 0x4e00]));
    expect(hashCodepoints([0x4e00])).not.toBe(hashCodepoints([0x4e01]));
  });

  it("中文分片让出英文、数字及附加重音，同时保留中文标点与全角字形", () => {
    const text = "BakaGame 0123 – Voilà! cafe\u0301 “中文”……·，。Ａ";
    const chinese = [...text].filter((c) => isChineseFontCodepoint(c.codePointAt(0)!));
    expect(chinese.join("")).toBe("–“中文”……·，。Ａ");
  });

  it("每个字重都来自对应的固定版本并有独立的校验值", () => {
    const names = new Set<string>();
    for (const { release, weights } of FAMILIES) {
      expect(release.version).toMatch(/^\d+\.\d+$/);
      expect(release.baseUrls.length).toBeGreaterThan(0);
      for (const url of release.baseUrls) expect(url).toContain(`/v${release.version}/`);
      for (const { file, sha256, bytes } of weights) {
        expect(names.has(file)).toBe(false);
        names.add(file);
        expect(sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(bytes).toBeGreaterThan(1_000_000);
      }
    }
  });
});
