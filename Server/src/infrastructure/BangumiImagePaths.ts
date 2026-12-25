const OFFICIAL_ORIGIN = "https://lain.bgm.tv";
const OFFICIAL_HOST = new URL(OFFICIAL_ORIGIN).hostname;

/**
 * 挑好要用的那一档，同一张图全站只有一个地址，浏览器与边缘的缓存才能互相命中：
 *
 * - 作品封面一律 `/r/200/`（最长显示 80×112 的 2x）；
 * - 角色大图 `/r/400/`（最长显示 96×128 的 2x）；
 * - 角色方格图用 `grid` 原路径（列表 36~40px 方形），它不接受缩放档。
 *
 * 按地址的形状判定，不看调用方声明的用途：角色没有方格图时退回大图，同一份大图依然落在
 * `/r/400/`。认不出的形状保持原路径，宁可图大一点，也不改坏地址。
 */
function tieredPath({ pathname, search, hash }: URL): string {
  const suffix = `${search}${hash}`;
  const source = pathname.replace(/^\/r\/\d+(?=\/)/u, "");
  if (source.startsWith("/pic/crt/l/")) return `/r/400${source}${suffix}`;
  if (source.startsWith("/pic/cover/l/")) return `/r/200${source}${suffix}`;
  return `${pathname}${suffix}`;
}

/**
 * Bangumi 图片地址的唯一换算规则：路径与官方图床一致，只换成图床的域名并挑好档位。
 *
 * 官方地址与已经是图床的地址都认（原版服务端两种都会送来）；别的站点原样返回，空值返回
 * `undefined`。`base` 为空表示不换。
 */
export function bangumiImageUrl(value: unknown, base: string): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const prefix = base.replace(/\/+$/u, "");
  if (!prefix) return value;
  const official = value.startsWith(`${prefix}/`)
    ? `${OFFICIAL_ORIGIN}${value.slice(prefix.length)}`
    : value;
  const url = URL.canParse(official) ? new URL(official) : undefined;
  return url?.hostname === OFFICIAL_HOST ? `${prefix}${tieredPath(url)}` : value;
}
