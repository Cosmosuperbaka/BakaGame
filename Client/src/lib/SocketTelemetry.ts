import type { GameId, NetworkRoute } from "@bakagame/shared";
import { captureClientLog, countClientMetric, recordClientMetric } from "@/lib/Sentry";

export type SocketRole = GameId | "site";

/** 每次物理建连独占一份时间基线。只接收固定路径和用途，不接触完整地址或消息正文。 */
export class SocketTelemetry {
  private readonly tags: { path: string; socketRole: SocketRole | "unknown"; route?: NetworkRoute };
  private readonly startedAt = performance.now();
  private openedAt?: number;
  private lastMessageAt?: number;

  constructor(path: string, role?: SocketRole, route?: NetworkRoute) {
    this.tags = { path, socketRole: role ?? "unknown", ...(route ? { route } : {}) };
  }

  opened(): void {
    this.openedAt = performance.now();
    const connectDurationMs = this.openedAt - this.startedAt;
    captureClientLog("WebSocket 已连接", "info", { ...this.tags, connectDurationMs });
    countClientMetric("bakagame.websocket.connections", 1, this.tags);
    recordClientMetric("bakagame.websocket.connect.duration", connectDurationMs, {
      ...this.tags,
      status: "ok",
    });
  }

  received(): void {
    this.lastMessageAt = performance.now();
  }

  closed(cause?: number | "unresponsive"): void {
    const now = performance.now();
    const phase = this.openedAt === undefined ? "connecting" : "open";
    const tags: Record<string, string> = { ...this.tags, phase };
    if (cause === "unresponsive") tags.trigger = cause;
    if (this.openedAt === undefined) {
      recordClientMetric("bakagame.websocket.connect.duration", now - this.startedAt, {
        ...this.tags,
        status: "error",
      });
    }
    // 浏览器看不到协议层的 Ping/Pong。这里量的是距上一条应用消息的时间。
    captureClientLog("WebSocket 已断开", "warning", {
      ...tags,
      ...(typeof cause === "number" ? { closeCode: cause } : {}),
      ...(this.openedAt === undefined
        ? { connectDurationMs: now - this.startedAt }
        : { openDurationMs: now - this.openedAt }),
      ...(this.lastMessageAt === undefined ? {} : { sinceLastMessageMs: now - this.lastMessageAt }),
    });
    countClientMetric("bakagame.websocket.disconnects", 1, tags);
  }
}
