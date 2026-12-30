import { Elysia, t } from "elysia";
import { OPEN_SITE_FEATURES, type SiteFeatures } from "../../shared/SiteFeatures";
import type { NetworkOrigins, NetworkRoutes } from "../../shared/NetworkRoutes";

export interface SiteConfigRoutesDependencies {
  /**
   * 各模式入口的可用性，值由功能开关（`enable*Entry`）给出；
   * 未装配时全部开放，与没有数据库的实例一致。
   */
  features?: () => SiteFeatures;
  networkOrigins?: NetworkOrigins;
}

const flag = (description: string) => t.Boolean({ description });

/**
 * 站点配置的公开读口：入口可见性和可选的公开游戏线路，不含任何账号或运营数据。
 *
 * 开关是运维止血手段，所以响应不让中间层缓存（`no-store`），改完下一次读取即生效；
 * 反过来，客户端读不到时按全开处理 —— 一次读失败不该把还能玩的入口藏起来。
 */
export const siteConfigRoutes = ({ features, networkOrigins }: SiteConfigRoutesDependencies = {}) =>
  new Elysia({ name: "site-config", normalize: false }).get(
    "/api/site/config",
    ({ set, request }) => {
      set.headers["cache-control"] = "no-store";
      const entries = features?.() ?? OPEN_SITE_FEATURES;
      if (!networkOrigins) return entries;
      // 边缘只给出选线提示，不能改变候选来源、身份、配额或遥测归属。
      const routes: NetworkRoutes = {
        ...networkOrigins,
        preferred:
          request.headers.get("x-bakagame-route") === "international" ? "international" : "default",
      };
      return { ...entries, routes };
    },
    {
      detail: {
        tags: ["System"],
        summary: "读取站点配置",
        description:
          "返回各模式入口的可用性和可选游戏线路。排位入口还要求当前有进行中的赛季，锦标赛入口还要求配置了数据库。响应不缓存，关闭的入口显示为暂时关闭。",
      },
      response: {
        200: t.Object({
          routes: t.Optional(
            t.Object({
              default: t.String(),
              international: t.String(),
              preferred: t.Union([t.Literal("default"), t.Literal("international")]),
            })
          ),
          fakerEntry: flag("谁是卧底是否开放"),
          songSoloEntry: flag("Songuessr 单人模式是否开放"),
          songMultiplayerEntry: flag("Songuessr 多人模式是否开放"),
          ceeMultiplayerEntry: flag("那个游戏多人模式是否开放"),
          ceeRankedEntry: flag("排位赛入口是否可用（功能开关打开且有进行中的赛季）"),
          ceeTournamentEntry: flag("锦标赛入口是否可用（功能开关打开且配置了数据库）"),
        }),
      },
    }
  );
