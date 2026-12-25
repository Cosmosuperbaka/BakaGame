import { SITE_ORIGIN } from "@/data/PageMeta";
import { isBakaClient } from "@/lib/BakaChannel";

/** 对外可达的站点根地址：移动端打包时没注入站点域名的话，页面 origin 就是本地地址，所以客户端里固定用公开站点。 */
export const siteOrigin = (): string => {
  if (typeof window === "undefined") return SITE_ORIGIN;
  return isBakaClient() ? SITE_ORIGIN : window.location.origin;
};
