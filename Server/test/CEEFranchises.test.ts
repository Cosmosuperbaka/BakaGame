import { describe, expect, test } from "bun:test";
import {
  deriveCEEFranchises,
  type CEEFranchiseRole,
  type CEEFranchiseSubject,
} from "../src/domain/CEEFranchises";

/** 一部作品：标签写成「名字:票数」，角色写成编号，主角在前、配角在后。 */
interface Entry {
  label: string;
  alias?: string;
  tags?: Record<string, number>;
  meta?: string[];
  heat?: number;
  main?: number[];
  support?: number[];
}
function derive(entries: Record<number, Entry>) {
  const subjects: CEEFranchiseSubject[] = [];
  const roles: CEEFranchiseRole[] = [];
  for (const [key, entry] of Object.entries(entries)) {
    const id = Number(key);
    const { label, alias, tags = {}, meta = [], heat = 100, main = [], support = [] } = entry;
    const names = alias ? [label, alias] : [label];
    subjects.push({ id, label, names, tags, metaTags: meta, heat });
    for (const characterId of main) roles.push({ characterId, subjectId: id, main: true });
    for (const characterId of support) roles.push({ characterId, subjectId: id, main: false });
  }
  const franchises = deriveCEEFranchises(subjects, roles);
  return {
    franchises,
    /** 这些作品的系列编号。 */
    of: (...ids: number[]) => ids.map((id) => franchises.subjects.get(id)),
    who: (characterId: number) => franchises.characters.get(characterId),
    name: (subjectId: number) => franchises.names.get(franchises.subjects.get(subjectId)!),
  };
}

describe("作品系列推算：标签", () => {
  test("名字里带同一个系列标签的作品是一个系列，编号取最小的作品编号", () => {
    const { of, name } = derive({
      20: { label: "机动战士高达SEED", tags: { 高达: 90, 机战: 100 }, heat: 500 },
      11: { label: "机动战士Z高达", tags: { 高达: 80, 机战: 60 } },
      35: { label: "机动武斗传G高达", tags: { 高达: 50, 机战: 70 } },
      40: { label: "反叛的机师", tags: { 机战: 100 } },
    });
    expect(of(20, 11, 35)).toEqual([11, 11, 11]);
    expect(of(40)).toEqual([40]);
    expect(name(11)).toBe("高达");
  });

  test("题材词就算出现在几部作品的名字里，也不把它们连成系列", () => {
    const { of } = derive({
      1: { label: "魔法少女甲", tags: { 魔法少女: 100 }, heat: 900 },
      2: { label: "魔法少女乙", tags: { 魔法少女: 100 }, heat: 800 },
      3: { label: "樱花的卡片", tags: { 魔法少女: 100 }, heat: 900 },
      4: { label: "晨星战队", tags: { 魔法少女: 100 }, heat: 700 },
    });
    expect(new Set(of(1, 2, 3, 4)).size).toBe(4);
  });

  test("官方分类与「第二季」这类词不当系列标签", () => {
    const { of } = derive({
      1: { label: "甲 OVA", tags: { OVA: 100, 第二季: 90 }, meta: ["OVA"] },
      2: { label: "乙 OVA", tags: { OVA: 100, 第二季: 90 }, meta: ["OVA"] },
    });
    expect(of(1, 2)).toEqual([1, 2]);
  });
});

describe("作品系列推算：角色", () => {
  const cast = [101, 102, 103, 104];

  test("译名不同的几季靠主要角色连上", () => {
    const { of, who } = derive({
      1: { label: "上低音号", main: cast, heat: 900 },
      2: { label: "悠风号", main: cast, support: [105], heat: 300 },
      3: { label: "青鸟", main: [103, 104], heat: 200 },
    });
    expect(of(1, 2, 3)).toEqual([1, 1, 1]);
    expect(cast.map(who)).toEqual([1, 1, 1, 1]);
    expect(who(105)).toBe(1);
  });

  test("联动作品只归其中一家，不把两个系列并到一起", () => {
    const { of, who } = derive({
      1: { label: "甲", main: [1, 2, 3, 4], heat: 900 },
      2: { label: "乙", main: [11, 12, 13, 14], heat: 800 },
      3: { label: "甲与乙的小剧场", main: [1, 2, 3, 11, 12, 13], heat: 50 },
    });
    expect(of(1, 2)).toEqual([1, 2]);
    expect([1, 2]).toContain(of(3)[0]!);
    expect([who(1), who(11)]).toEqual([1, 2]);
  });

  test("到处出场的旁白不能把作品连起来，自己也没有系列", () => {
    const narrator = 999;
    const { of, who } = derive(
      Object.fromEntries(
        [1, 2, 3, 4, 5].map((id) => [
          id,
          { label: `作品${id}`, main: [narrator, id * 10], heat: id * 100 },
        ])
      )
    );
    expect(new Set(of(1, 2, 3, 4, 5)).size).toBe(5);
    expect(who(narrator)).toBeUndefined();
    expect(who(30)).toBe(3);
  });

  test("外传带着本传的标签又有共同角色，归本传", () => {
    const { of, who } = derive({
      1: { label: "禁书目录", tags: { 禁书目录: 100 }, main: [1, 2], support: [3, 4], heat: 900 },
      2: { label: "禁书目录 二期", tags: { 禁书目录: 100 }, main: [1, 2], support: [5], heat: 800 },
      3: {
        label: "超炮",
        tags: { 禁书目录: 25, 超炮: 100 },
        main: [3, 6, 7, 8],
        support: [4],
        heat: 700,
      },
    });
    expect(of(1, 2, 3)).toEqual([1, 1, 1]);
    expect(who(7)).toBe(1);
  });

  test("没有角色资料的作品自成一个系列", () => {
    const { of, franchises } = derive({ 1: { label: "甲" }, 2: { label: "乙" } });
    expect(of(1, 2)).toEqual([1, 2]);
    expect(franchises.characters.size).toBe(0);
  });
});

describe("作品系列推算：取名", () => {
  test("各作品共同的正式名字优先于简称标签", () => {
    const { name } = derive({
      1: { label: "轻音少女", tags: { 轻音: 100 }, heat: 900 },
      2: { label: "轻音少女 第二季", tags: { 轻音: 100 }, heat: 800 },
      3: { label: "剧场版 轻音少女", tags: { 轻音: 100 }, heat: 700 },
    });
    expect(name(1)).toBe("轻音少女");
  });

  test("名字开头各不相同时用系列标签", () => {
    const { name } = derive({
      1: { label: "化物语", tags: { 物语: 100 }, heat: 900 },
      2: { label: "伤物语", tags: { 物语: 100 }, heat: 800 },
      3: { label: "偷物语", tags: { 物语: 100 }, heat: 700 },
    });
    expect(name(1)).toBe("物语");
  });

  test("副标题不算名字；外文名保留原来的写法", () => {
    const { name } = derive({
      1: { label: "无职转生～到了异世界就拿出真本事～", main: [1, 2], heat: 900 },
      2: { label: "无职转生～到了异世界就拿出真本事～ 第2部分", main: [1, 2], heat: 800 },
      3: { label: "Love Live! 学园偶像计划", tags: { "LoveLive!": 100 }, heat: 900 },
      4: { label: "LoveLive! 虹咲", tags: { "LoveLive!": 100 }, heat: 800 },
    });
    expect(name(1)).toBe("无职转生");
    expect(name(3)).toBe("LoveLive!");
  });
});
