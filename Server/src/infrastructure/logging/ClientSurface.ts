import {
  CLIENT_UA_PRODUCT,
  parseClientUserAgent,
  type ClientUaClientType,
} from "../../shared/ClientUserAgent";

/** 只用于分组统计。不能拿 UA 或这里的归类结果作准入依据。 */
export type ClientSurface = {
  surface: ClientUaClientType | "web" | "unknown";
  "surface.source": "channel" | "user_agent" | "browser" | "unknown";
};

/** 只保留枚举值；没有通道证明时，区分壳自报、浏览器推断和完全无法识别的请求。 */
export function clientSurface(
  userAgent: string | null,
  verified?: ClientUaClientType
): ClientSurface {
  if (verified) return { surface: verified, "surface.source": "channel" };
  const reported = parseClientUserAgent(userAgent);
  if (reported) return { surface: reported.clientType, "surface.source": "user_agent" };
  if (userAgent?.startsWith("Mozilla/") && !userAgent.includes(`${CLIENT_UA_PRODUCT}/`))
    return { surface: "web", "surface.source": "browser" };
  return { surface: "unknown", "surface.source": "unknown" };
}
