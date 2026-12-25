import type { AckPacket, ErrorPacket, EventPacket } from "../shared/Index";

export type { AckPacket, ErrorPacket, EventPacket };

export const createAck = <TMessage extends { id: string; type: string; traceId?: string }>(
  message: TMessage,
  payload?: unknown
): AckPacket => ({
  type: "ack",
  id: message.id,
  traceId: message.traceId,
  requestType: message.type,
  payload,
  // 服务端时刻只随确认帧下发：事件与快照帧走公共封包，不能为时间戳破坏一次封包多处复用。
  serverNow: Date.now(),
});

/** 错误附带的说明照样给浏览器，只去掉调用栈：里面有服务器上的文件路径，只该留在日志里。 */
const withoutStacks = (details: unknown): unknown => {
  if (Array.isArray(details)) return details.map(withoutStacks);
  if (details === null || typeof details !== "object") return details;
  return Object.fromEntries(
    Object.entries(details).flatMap(([key, value]) =>
      key === "stack" ? [] : [[key, withoutStacks(value)]]
    )
  );
};

export const createErrorPacket = (
  id: string,
  code: string,
  message: string,
  details?: unknown,
  traceId?: string
): ErrorPacket => ({
  type: "error",
  id,
  traceId,
  error: {
    code,
    message,
    details: withoutStacks(details),
  },
});

export const createEvent = (event: string, payload: unknown): EventPacket => ({
  type: "event",
  event,
  payload,
});
