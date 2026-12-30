import { canRetrySentryEvent, waitForSentryRetry } from "../shared/Telemetry";
import { ConsoleLogSink } from "./logging/ConsoleLog";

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

type SendEnvelope = (options: { signal: AbortSignal; keepalive?: false }) => Promise<Response>;

/** 两次请求共用原来的十秒预算。限流、明确退避、非错误遥测都不重试。 */
const sendWithRetry = async (body: string | Uint8Array, send: SendEnvelope): Promise<Response> => {
  const deadline = AbortSignal.timeout(10_000);
  if (!canRetrySentryEvent(body)) return send({ signal: deadline });
  try {
    const response = await send({ signal: AbortSignal.timeout(6500) });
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
  // Bun 默认从池里复用连接。仅补发时新建连接，避免再次命中异常链路。
  return send({ signal: deadline, keepalive: false });
};

/** Sentry 不可达时，终端仍能区分本站 SDK 和客户端隧道。不能再把这条告警送回 SDK。 */
export const createSentrySender = (
  source: "服务端" | "隧道",
  sink: Pick<ConsoleLogSink, "write"> = new ConsoleLogSink(),
  now: () => number = Date.now
) => {
  let total = 0;
  let failures = 0;
  let lastNotice = -Infinity;
  const recordFailure = (reason: string) => {
    failures++;
    const time = now();
    if (time - lastNotice < 60_000) return;
    lastNotice = time;
    try {
      // 只写固定分类和自上次提示以来的信封总数，不写原始异常、地址、请求或响应。
      sink.write({
        createdAt: time,
        level: "warn",
        scope: "遥测",
        message: `Sentry ${source}上报失败`,
        fields: [
          ["原因", reason],
          ["失败", failures],
          ["总数", total],
        ],
      });
    } catch {
      // 本地日志故障不能覆盖传输的原始结果。
    }
    failures = 0;
    total = 0;
  };
  return async (body: string | Uint8Array, send: SendEnvelope): Promise<Response> => {
    let response: Response;
    try {
      response = await sendWithRetry(body, send);
    } catch (error) {
      total++;
      recordFailure(
        isUpstreamTimeout(error) ? "超时" : isUpstreamNetworkFailure(error) ? "网络" : "内部异常"
      );
      throw error;
    }
    total++;
    // 两个出口只消费状态与响应头。及时释放未读响应，避免故障期间积压连接和缓冲区。
    void response.body?.cancel().catch(() => {});
    // 隧道上的 4xx 是调用方拒绝或限流，沿用故障指标的口径，不让它们刷掉链路告警。
    if (!response.ok && (source === "服务端" || response.status >= 500))
      recordFailure(`HTTP ${response.status}`);
    return response;
  };
};
