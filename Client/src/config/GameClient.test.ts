import { describe, expect, it } from "vitest";
import { GAME_IDS, GAME_ROUTES } from "@bakagame/shared/values";
import { PAGE_META } from "@/data/PageMeta";
import { shellKey } from "../../esa/shell-key.mjs";
import { GAME_CLIENT } from "./GameClient";

/** 子路由的声明顺序：索引路由记作 "/"，其余记路径本身。 */
const routePathsOf = (game: (typeof GAME_IDS)[number]) =>
  GAME_CLIENT[game].routes.map((route) => (route.index === true ? "/" : route.path));

describe("玩法客户端登记表", () => {
  it("三款玩法齐全，键与共享契约的玩法标识一一对应", () => {
    expect(Object.keys(GAME_CLIENT)).toEqual([...GAME_IDS]);
  });

  it("每款的大厅与子路由都走懒加载，登记表本身不带页面组件", () => {
    for (const game of GAME_IDS) {
      const entry = GAME_CLIENT[game];
      expect(typeof entry.layout).toBe("function");
      expect(entry.routes.length).toBeGreaterThan(0);
      for (const route of entry.routes) {
        expect(typeof route.lazy).toBe("function");
        expect(route.element).toBeUndefined();
        expect(route.Component).toBeUndefined();
      }
    }
  });

  it("子路由的路径与声明顺序保持原样：猜歌单人在房间前，猜角色排位与锦标赛在房间后", () => {
    expect(routePathsOf("faker")).toEqual(["/", "room/:roomId"]);
    expect(routePathsOf("song")).toEqual(["/", "solo", "room/:roomId"]);
    expect(routePathsOf("cee")).toEqual([
      "/",
      "room/:roomId",
      "ranked",
      "tournament",
      "tournament/:tournamentId/match/:matchId",
      "tournament/:tournamentId/match/:matchId/screen",
      "tournament/:tournamentId/screen",
      "tournament/:tournamentId/:tab?/:part?",
    ]);
  });

  it("边缘入口认得每一条子路由：直达、刷新与分享出去的链接不会回 404", () => {
    const paths = GAME_IDS.flatMap((game) =>
      GAME_CLIENT[game].routes.flatMap(({ path = "" }) => {
        const full = `${GAME_ROUTES[game].base}/${path}`;
        // 可选的一段，带上与省掉都要认得。
        return [full, full.replace(/\/:\w+\?/g, "")].map((item) => item.replace(/:\w+\??/g, "x1"));
      })
    );
    expect(paths).toContain("/cee/tournament/x1/match/x1/screen");
    expect(shellKey("/cee/tournament/x1/manage/rules")).toBe("@runtime");
    expect(paths.filter((path) => shellKey(path) === null)).toEqual([]);
    expect(shellKey("/cee/tournament/x1/match/x1/other")).toBeNull();
    expect(shellKey("/cee/tournaments")).toBeNull();
  });

  it("页面元信息里的玩法路径集合等于登记表的大厅路径集合", () => {
    // 站点页（首页、关于及其独立标签页）不进玩法登记表，其余登记页必须一款不多一款不少。
    const siteOnlyPaths = ["/", "/abouts", "/abouts/changelog", "/abouts/privacy", "/abouts/terms"];
    const bases = GAME_IDS.map((game) => GAME_ROUTES[game].base);
    expect(PAGE_META.map((meta) => meta.path).sort()).toEqual([...bases, ...siteOnlyPaths].sort());
  });
});
