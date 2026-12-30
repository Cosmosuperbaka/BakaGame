import { type TSchema } from "@sinclair/typebox";
import {
  CEEMessageSchemas,
  normalizeCEEEnvelope,
  type CEEClientMessage,
  type CEEClientWireMessage,
} from "../shared/CEE";
import { parseClientMessage } from "./ParseClientMessage";
export { CEEClientMessageSchema } from "../shared/CEE";

/**
 * 统一 WS 入口分发到 CEE 后调用这里校验消息。旧路径由 Elysia 校验 body，失败时用这里诊断。
 * 线路格式允许可选字段为 null，校验口径与另两个玩法同一份，通过后再统一规范化。
 */
export const parseCEEMessage = (input: unknown): CEEClientMessage =>
  normalizeCEEEnvelope(
    parseClientMessage<CEEClientWireMessage>(input, CEEMessageSchemas as Record<string, TSchema>)
  );
