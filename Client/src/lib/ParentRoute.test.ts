import { describe, expect, it } from "vitest";
import { parentRouteOf } from "./ParentRoute";

describe("parentRouteOf", () => {
  it("首页没有上级页面", () => {
    expect(parentRouteOf("/")).toBeNull();
    expect(parentRouteOf("")).toBeNull();
  });

  it("按应用层级返回上级页面", () => {
    expect(parentRouteOf("/cee/tournament/ABCD/match/M1/screen")).toBe(
      "/cee/tournament/ABCD/match/M1"
    );
    expect(parentRouteOf("/cee/tournament/ABCD/match/M1")).toBe("/cee/tournament/ABCD/bracket");
    expect(parentRouteOf("/cee/tournament/ABCD/manage/rules")).toBe("/cee/tournament");
    expect(parentRouteOf("/cee/tournament/ABCD/stats")).toBe("/cee/tournament");
    expect(parentRouteOf("/cee/tournament/ABCD")).toBe("/cee/tournament");
    expect(parentRouteOf("/cee/tournament/")).toBe("/");
    expect(parentRouteOf("/cee/ranked")).toBe("/");
    expect(parentRouteOf("/cee/room/1234")).toBe("/cee");
    expect(parentRouteOf("/cee")).toBe("/");
    expect(parentRouteOf("/whoisfaker/room/1234")).toBe("/whoisfaker");
    expect(parentRouteOf("/whoisfaker")).toBe("/");
    expect(parentRouteOf("/songuessr/room/1234")).toBe("/songuessr");
    expect(parentRouteOf("/songuessr/solo")).toBe("/songuessr");
    expect(parentRouteOf("/songuessr")).toBe("/");
    expect(parentRouteOf("/abouts/privacy")).toBe("/");
    expect(parentRouteOf("/abouts")).toBe("/");
    expect(parentRouteOf("/admin")).toBe("/");
    expect(parentRouteOf("/status")).toBe("/");
    expect(parentRouteOf("/replay/123")).toBe("/");
    expect(parentRouteOf("/unknown/path")).toBe("/");
  });
});
