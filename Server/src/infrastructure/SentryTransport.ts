import { canRetrySentryEvent, waitForSentryRetry } from "../shared/Telemetry";

// Bun、Node 与 undici 对上游连接失败使用完全不同的文案与 errno 编号。
// 只识别 Node 的旧文案会把真实的网络抖动误判为内部故障，向下游返回 500
// 并触发错误告警，因此这里必须收口全部运行时的失败签名。
const UPSTREAM_NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EPIPE",
  "CONNECTIONREFUSED",
  "CONNECTIONRESET",
  "CONNECTIONCLOSED",
  "FAILEDTOOPENSOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const UPSTREAM_NETWORK_MESSAGE_PATTERN =
  /fetch failed|network|dns|econnrefused|econnreset|etimedout|eai_again|enotfound|epipe|und_err|unable to connect|connection (?:refused|reset|closed)|failed to open socket|socket (?:hang up|closed|connection was closed)|the connection was closed/i;

const readErrorField = (value: unknown, key: "name" | "message" | "code"): string | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : undefined;
};

// 上游失败常被逐层包装（fetch → socket），必须下钻 cause 链才能识别真实病因。
const walkErrorChain = (error: unknown): unknown[] => {
  const chain: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth += 1) {
    chain.push(current);
    current = typeof current === "object" ? (current as { cause?: unknown }).cause : undefined;
  }
  return chain;
};

export const isUpstreamTimeout = (error: unknown): boolean =>
  walkErrorChain(error).some((item) => {
    const name = readErrorField(item, "name");
    return name === "AbortError" || name === "TimeoutError";
  });

export const isUpstreamNetworkFailure = (error: unknown): boolean =>
  walkErrorChain(error).some((item) => {
    if (item instanceof TypeError) return true;
    const code = readErrorField(item, "code");
    if (code && UPSTREAM_NETWORK_ERROR_CODES.has(code.toUpperCase())) return true;
    const name = readErrorField(item, "name") ?? "";
    const message = readErrorField(item, "message") ?? "";
    return UPSTREAM_NETWORK_MESSAGE_PATTERN.test(`${name} ${message}`);
  });

/** 两次请求共用原来的十秒预算。限流、明确退避、非错误遥测都不重试。 */
export const sendToSentryIngest = async (
  body: string | Uint8Array,
  send: (signal: AbortSignal) => Promise<Response>
): Promise<Response> => {
  const deadline = AbortSignal.timeout(10_000);
  if (!canRetrySentryEvent(body)) return send(deadline);
  try {
    const response = await send(AbortSignal.timeout(6500));
    if (
      ![500, 502, 503, 504].includes(response.status) ||
      response.headers.has("retry-after") ||
      response.headers.has("x-sentry-rate-limits")
    )
      return response;
    void response.body?.cancel().catch(() => {});
  } catch (error) {
    if (!isUpstreamTimeout(error) && !isUpstreamNetworkFailure(error)) throw error;
  }
  await waitForSentryRetry();
  deadline.throwIfAborted();
  return send(deadline);
};
