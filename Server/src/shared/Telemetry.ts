export const SENTRY_TUNNEL_PATH = "/api/monitoring/sentry";

/** 只重发带固定事件 ID 的错误信封。只读两行头，不解析正文或改写附件。 */
export const canRetrySentryEvent = (body: unknown): boolean => {
  const prefix =
    typeof body === "string"
      ? body.slice(0, 4096)
      : body instanceof Uint8Array
        ? new TextDecoder().decode(body.subarray(0, 4096))
        : "";
  const [header, item, payload] = prefix.split("\n", 3);
  if (!header || !item || payload === undefined) return false;
  try {
    const id: unknown = JSON.parse(header)?.event_id;
    return (
      typeof id === "string" && /^[a-f0-9]{32}$/i.test(id) && JSON.parse(item)?.type === "event"
    );
  } catch {
    return false;
  }
};

export const waitForSentryRetry = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 150 + Math.floor(Math.random() * 100)));
