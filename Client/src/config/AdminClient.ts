import type { RouteObject } from "react-router";
import { lazyPage } from "@/config/GameClient";
import { prefetchAdminColdStart, prefetchAdminTab } from "@/lib/AdminQueries";
import { prefetchChunk } from "@/lib/ChunkRecovery";

/** 管理后台的入口：路由与预取用同一个加载函数。页面本身只在这里动态导入，不进首屏包。 */

const loadPage = () => import("@/pages/AdminPage");
const openPage = lazyPage(loadPage);

export const adminRoute: RouteObject = {
  path: "/admin",
  // 分块、会话查询与概览同时出发，不等前一个回来。
  lazy: () => {
    prefetchAdminColdStart();
    return openPage();
  },
};

/** 悬停或聚焦后台入口：多半马上要点，先把分块与概览取回来。 */
export const prefetchAdminPage = (): void => {
  void prefetchChunk(loadPage);
  void prefetchAdminTab("overview");
};
