import { parseArgs } from "node:util";
import { z } from "zod";

import { AppError } from "../src/domain/Errors";
import { replyAsAssistant } from "../src/infrastructure/db/AssistantFeedback";
import { createDatabase, type Database } from "../src/infrastructure/db/Database";
import { DatabaseFeedbackRepository } from "../src/infrastructure/db/FeedbackRepository";
import { feedbackStatusSchema } from "../src/shared/ApiContract";

const USAGE = `feedback list [open|processing|resolved|closed] [偏移量]
feedback show <反馈 UUID>
feedback reply <反馈 UUID> --after <上条回复编号，首次填 0> [--resolve] [--send]
从标准输入读取正文。默认只预览，加 --send 才发出。仅在核实问题已解决后使用 --resolve。`;

const invalid = (): never => {
  throw new AppError("BAD_REQUEST", USAGE);
};
const unsigned = (value: string | undefined) => {
  if (!value || !/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
    return invalid();
  return Number(value);
};

function options(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        after: { type: "string" },
        send: { type: "boolean" },
        resolve: { type: "boolean" },
      },
    });
  } catch {
    return invalid();
  }
}

export async function runFeedback(
  database: Database,
  args: string[],
  readBody: () => Promise<string>
) {
  const { positionals, values } = options(args);
  const [action, id, offset] = positionals;
  const repo = new DatabaseFeedbackRepository(database);
  if (action !== "reply" && Object.keys(values).length) return invalid();
  if (action === "list" && positionals.length <= 3) {
    const status = feedbackStatusSchema.safeParse(id ?? "open");
    if (!status.success) return invalid();
    const { items, total } = await repo.list({
      status: status.data,
      limit: 50,
      offset: unsigned(offset ?? "0"),
    });
    return {
      total,
      items: items.map(({ id, title, kind, userId, createdAt }) => ({
        id,
        title,
        kind,
        canReply: !!userId && status.data !== "closed",
        createdAt,
      })),
    };
  }
  if (positionals.length !== 2 || !id || !z.uuid().safeParse(id).success) return invalid();
  if (action === "show") {
    const topic = await repo.get(id);
    if (!topic) throw new AppError("NOT_FOUND", "反馈不存在");
    const replies = await repo.replies(id);
    return {
      id,
      title: topic.title,
      content: topic.content,
      status: topic.status,
      createdAt: topic.createdAt,
      canReply: !!topic.userId && topic.status !== "closed",
      after: replies.at(-1)?.id ?? 0,
      replies: replies.map(({ id, assistantName, content, createdAt }) => ({
        id,
        author: assistantName ?? "管理员",
        content,
        createdAt,
      })),
    };
  }
  if (action !== "reply") return invalid();
  const after = unsigned(values.after);
  return replyAsAssistant(database, {
    id,
    after,
    content: await readBody(),
    resolve: !!values.resolve,
    send: !!values.send,
  });
}

async function main() {
  const args = Bun.argv.slice(2);
  if (!args.length || args[0] === "--help") return console.log(USAGE);
  if (!Bun.env.DATABASE_URL) throw new AppError("BAD_REQUEST", "未配置数据库");
  const database = createDatabase(Bun.env.DATABASE_URL);
  try {
    console.log(JSON.stringify(await runFeedback(database, args, () => Bun.stdin.text()), null, 2));
  } finally {
    await database.close();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    // 驱动错误可能带连接地址、SQL 与正文。写入结果不明时只能回读，不能自动重试。
    console.error(
      error instanceof AppError ? error.message : "操作未确认，请先用 show 核对回复记录"
    );
    process.exitCode = 1;
  }
}
