/** 线路只由站点的可信配置提供。浏览器存储只能保存下列选择，不能提供主机名。 */
export const NETWORK_ROUTES = ["default", "international"] as const;
export type NetworkRoute = (typeof NETWORK_ROUTES)[number];
export type NetworkOrigins = Record<NetworkRoute, string>;
export type NetworkRoutes = NetworkOrigins & { preferred: NetworkRoute };

/** 公网只接受裸 HTTPS 来源；回环 HTTP 供本地联调，不能从 HTTPS 站点降级。 */
function validOrigin(value: unknown, allowLoopback: boolean): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (url.origin !== value || url.username || url.password) return false;
    return (
      url.protocol === "https:" ||
      (allowLoopback &&
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

export function parseNetworkRoutes(raw: unknown, allowLoopback = false): NetworkRoutes | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const config = raw as Partial<NetworkRoutes>;
  const { default: primary, international, preferred } = config;
  if (
    !validOrigin(primary, allowLoopback) ||
    !validOrigin(international, allowLoopback) ||
    primary === international ||
    (preferred !== "default" && preferred !== "international")
  )
    return undefined;
  return { default: primary, international, preferred };
}
