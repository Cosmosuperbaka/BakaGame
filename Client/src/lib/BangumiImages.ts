import type { SiteSubscription } from "@bakagame/shared";
import { createExternalStore } from "./ExternalStore";
import { recordClientMetric } from "./Sentry";

type Sources = NonNullable<SiteSubscription["bangumiImages"]>;
type Line = keyof Sources;
type Selection = { sources: Sources; preferred?: Line };

// 两个图床都有的公开小图，固定为一张角色和一张封面。绝不用当前搜索、题目或猜测的地址。
const SAMPLES = [
  "/r/100/pic/crt/l/b1/9c/87968_crt_z9LaF.jpg",
  "/r/100/pic/cover/l/e7/a7/428735_1v11n.jpg",
];
const PROBE_LIMIT_MS = 5_000;
const RECHECK_MS = 30 * 60_000;
const selection = createExternalStore<Selection | undefined>(undefined);
let active: AbortController | undefined;
let checkedAt: number | undefined;

const validOrigin = (value: unknown): value is string => {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && url.origin === value && url.hostname.includes(".");
};

/** 走浏览器本身的网络栈，跳过本地 HTTP 缓存，不带凭据。错误页或无法解码的图不算成功。 */
async function downloadPair(origin: string, signal: AbortSignal): Promise<void> {
  for (const path of SAMPLES) {
    const response = await fetch(origin + path, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      priority: "low",
      signal,
    });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/"))
      throw new Error("图床样本不可用");
    const image = await createImageBitmap(await response.blob());
    image.close();
    signal.throwIfAborted();
  }
}

async function measure(sources: Sources, controller: AbortController): Promise<void> {
  const started = performance.now();
  const timer = setTimeout(() => controller.abort(), PROBE_LIMIT_MS);
  let preferred: Line | undefined;
  try {
    // 两路同时起跑，先完整加载两张的胜出。慢路或坏路无需等满截止时间。
    preferred = await Promise.any(
      (["mirror", "official"] as const).map(async (line) => {
        await downloadPair(sources[line], controller.signal);
        return line;
      })
    );
  } catch {
    // 两路都失败时仍按服务端给的地址显示，单张图可以自行回退。
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  if (active !== controller) return;
  active = undefined;
  checkedAt = Date.now();
  if (preferred) selection.set({ sources, preferred });
  recordClientMetric("bakagame.bangumi.image.selection", performance.now() - started, {
    route: preferred ?? "unavailable",
  });
}

function refresh() {
  const current = selection.get();
  if (!current || active || document.hidden || navigator.onLine === false) return;
  if (checkedAt !== undefined && Date.now() - checkedAt < RECHECK_MS) return;
  active = new AbortController();
  void measure(current.sources, active);
}

function invalidate() {
  active?.abort();
  active = undefined;
  checkedAt = undefined;
}

function onVisibilityChange() {
  if (document.hidden && active) invalidate();
  else refresh();
}

/** 由站点订阅提供候选。同一页的站点重连复用测量，切换网络后重新比较。 */
export function configureBangumiImages(pair?: Sources): void {
  const next =
    validOrigin(pair?.mirror) && validOrigin(pair?.official) && pair.official !== pair.mirror
      ? pair
      : undefined;
  const current = selection.get()?.sources;
  if (current?.mirror !== next?.mirror || current?.official !== next?.official) {
    invalidate();
    if (current) {
      window.removeEventListener("offline", invalidate);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    selection.set(next ? { sources: next } : undefined);
    if (next) {
      window.addEventListener("offline", invalidate);
      window.addEventListener("online", refresh);
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
  }
  refresh();
}

/** 只切换配对来源下的角色图与封面。路径、缩放档、查询串和片段原样保留。 */
export function useBangumiImageUrls(src: string): [string, string?] {
  const current = selection.use();
  if (!current) return [src];
  const { sources, preferred } = current;
  const original = src.startsWith(sources.mirror + "/")
    ? "mirror"
    : src.startsWith(sources.official + "/")
      ? "official"
      : undefined;
  if (!original) return [src];
  const path = src.slice(sources[original].length);
  if (!/^\/(?:r\/\d+\/)?pic\/(?:crt|cover)\//u.test(path)) return [src];
  const first = preferred ?? original;
  const other = first === "mirror" ? "official" : "mirror";
  return [sources[first] + path, sources[other] + path];
}
