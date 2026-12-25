import { describe, expect, it } from "vitest";
import { SITE_PAGE_ENTRIES } from "@bakagame/shared/values";
import { sectionViews, siteSectionOf } from "./SiteSections";

describe("站内路径换成板块名", () => {
  it.each([
    ["/", "首页"],
    ["/songuessr", "猜歌大厅"],
    ["/songuessr/room", "猜歌房间"],
    ["/songuessr/room/R48213?from=lobby", "猜歌房间"],
    ["/songuessr/solo", "猜歌单人"],
    ["/WhoIsFaker/room/1234/", "谁是卧底房间"],
    ["/abouts/changelog", "更新日志"],
    // 没单独起名的子页跟着它所在的板块。
    ["/cee/ranked", "那个游戏大厅"],
    ["/status#events", "服务状态"],
  ])("%s → %s", (path, name) => {
    expect(siteSectionOf(path)).toBe(name);
  });

  it.each(["other", "", "/no-such-page"])("认不出的 %j 给 null", (path) => {
    expect(siteSectionOf(path)).toBeNull();
  });

  it("登记过的公开页都有名字：新增页面忘了起名时这里会红", () => {
    for (const { path } of Object.values(SITE_PAGE_ENTRIES))
      expect(siteSectionOf(path), path).not.toBeNull();
    const names = Object.values(SITE_PAGE_ENTRIES).map(({ path }) => siteSectionOf(path));
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("浏览排行", () => {
  it("同一板块合并，从多到少；认不出的合成一条放最后", () => {
    expect(
      sectionViews([
        { path: "/cee", views: 10 },
        { path: "other", views: 900 },
        { path: "/songuessr/room/A", views: 30 },
        { path: "/songuessr/room/B", views: 25 },
        { path: "/legacy", views: 1 },
      ])
    ).toEqual([
      { name: "猜歌房间", views: 55 },
      { name: "那个游戏大厅", views: 10 },
      { name: "其它", views: 901 },
    ]);
  });
});
