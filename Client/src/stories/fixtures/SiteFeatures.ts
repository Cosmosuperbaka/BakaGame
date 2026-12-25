import { OPEN_SITE_FEATURES } from "@bakagame/shared/values";
import { resetSiteFeaturesForTest, type SiteFeatures } from "@/lib/SiteConfig";

/**
 * 静态 Storybook 没有后端：只桩站点配置这一个接口，其余请求照常放行。
 * 返回值在全开的基础上叠加 `patch`；`null` 模拟接口不可用，故事结束时还原 fetch 与配置缓存。
 */
export function stubSiteFeatures(patch: Partial<SiteFeatures> | null = {}): () => void {
  resetSiteFeaturesForTest();
  const original = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url, window.location.href).pathname !== "/api/site/config")
      return original(input, init);
    if (patch === null) return new Response(null, { status: 404 });
    return new Response(JSON.stringify({ ...OPEN_SITE_FEATURES, ...patch }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return () => {
    window.fetch = original;
    resetSiteFeaturesForTest();
  };
}
