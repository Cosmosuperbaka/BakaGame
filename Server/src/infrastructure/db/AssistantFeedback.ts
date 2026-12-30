import { desc, eq } from "drizzle-orm";

import { AppError } from "../../domain/Errors";
import { FEEDBACK_REPLY_MAX_LENGTH } from "../../shared/Account";
import { feedbackReplyContentSchema } from "../../shared/ApiContract";
import type { Database } from "./Database";
import { auditLog, feedback, feedbackReply } from "./Schema";

/** 由服务端入口固定。回复表保存当时的署名，不随以后更换助手而变化。 */
export const FEEDBACK_ASSISTANT_NAME = "GPT 6.3 Astra";

interface AssistantReply {
  id: string;
  after: number;
  content: string;
  resolve: boolean;
  send: boolean;
}

/** 仅供本地受信任的反馈命令使用，站内管理员仍从自己的账号回复。 */
export async function replyAsAssistant(database: Database, input: AssistantReply) {
  const parsed = feedbackReplyContentSchema.safeParse(input.content);
  if (!parsed.success) {
    throw new AppError("BAD_REQUEST", `请填写 1 至 ${FEEDBACK_REPLY_MAX_LENGTH} 字的回复`);
  }
  const content = parsed.data;
  const db = await database.client();
  return db.transaction(async (tx) => {
    // 先锁住主记录再检查最后一条回复。首次回复同样有锁，提交结果不明时原命令也不能重发。
    const query = tx.select().from(feedback).where(eq(feedback.id, input.id)).limit(1);
    const [topic] = await (input.send ? query.for("update") : query);
    if (!topic) throw new AppError("NOT_FOUND", "反馈不存在");
    if (!topic.userId) throw new AppError("BAD_REQUEST", "匿名反馈无法回复");
    if (topic.status === "closed") throw new AppError("BAD_REQUEST", "反馈已关闭");
    const recent = tx
      .select({ id: feedbackReply.id, content: feedbackReply.content })
      .from(feedbackReply)
      .where(eq(feedbackReply.feedbackId, topic.id))
      .orderBy(desc(feedbackReply.createdAt), desc(feedbackReply.id))
      .limit(1);
    const [last] = await (input.send ? recent.for("update") : recent);
    if ((last?.id ?? 0) !== input.after) {
      throw new AppError("CONFLICT", "回复记录已变化，请重新查看详情");
    }
    if (last?.content === content) throw new AppError("CONFLICT", "请勿重复发送相同回复");

    const status = input.resolve
      ? "resolved"
      : topic.status === "open"
        ? "processing"
        : topic.status;
    const assistantName = FEEDBACK_ASSISTANT_NAME;
    const preview = { id: topic.id, assistantName, status, length: content.length };
    if (!input.send) return { ...preview, sent: false, content };

    // 即便玩家刚打开过详情、同一毫秒已有回复，也要产生新的未读。
    const createdAt = new Date(
      Math.max(
        Date.now(),
        (topic.lastReplyAt?.getTime() ?? 0) + 1,
        (topic.userSeenAt?.getTime() ?? 0) + 1
      )
    );
    const target = { actorId: null, targetType: "feedback", targetId: topic.id, createdAt };
    await tx.insert(auditLog).values({
      ...target,
      action: "feedback.reply",
      detail: { assistantName, length: content.length },
    });
    if (input.resolve && topic.status !== status) {
      await tx.insert(auditLog).values({
        ...target,
        action: "feedback.setStatus",
        detail: { assistantName, from: topic.status, to: status },
      });
    }
    const [reply] = await tx
      .insert(feedbackReply)
      .values({
        feedbackId: topic.id,
        authorId: null,
        assistantName,
        content,
        createdAt,
      })
      .$returningId();
    if (!reply) throw new AppError("INTERNAL_ERROR", "未能写入回复");
    await tx
      .update(feedback)
      .set({ status, lastReplyAt: createdAt, updatedAt: createdAt })
      .where(eq(feedback.id, topic.id));
    return { ...preview, sent: true, replyId: reply.id };
  });
}
