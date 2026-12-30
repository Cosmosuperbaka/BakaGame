import { describe, expect, test } from "bun:test";

import { runFeedback } from "../scripts/Feedback";
import { FEEDBACK_REPLY_MAX_LENGTH } from "../src/shared/Account";
import { createDrizzleStub, rowOf, schema, stamp, tupleOf } from "./DrizzleStub";

const ID = "12345678-1234-4234-8234-123456789012";
const WHEN = Date.parse("2035-01-01T00:00:00Z");
const now = stamp(WHEN);
const topic = (changes: Record<string, unknown> = {}) =>
  rowOf(schema.feedback, {
    id: ID,
    userId: "private-user",
    userAgent: "private-agent",
    page: "/?token=secret",
    title: "无法进入",
    content: "加载超时",
    kind: "bug",
    status: "open",
    createdAt: now,
    updatedAt: now,
    userSeenAt: now,
    ...changes,
  });
const answer = ["reply", ID, "--after", "0"];
const body = async () => "  已恢复  ";

describe("反馈助手命令", () => {
  test("列表和详情只给出处理所需信息，详情带最新回复编号", async () => {
    const stub = createDrizzleStub();
    stub.reply([topic()], [tupleOf(1)]);
    const listed = await runFeedback(stub.database, ["list"], body);
    expect(listed).toMatchObject({
      total: 1,
      items: [{ id: ID, title: "无法进入", canReply: true }],
    });
    expect(stub.queryAt(0).params).toEqual(["open", 50]);
    stub.reply(
      [topic()],
      [
        rowOf(schema.feedbackReply, {
          id: 2,
          feedbackId: ID,
          createdAt: now,
          authorId: "private-admin",
          content: "收到",
        }),
        rowOf(schema.feedbackReply, {
          id: 9,
          feedbackId: ID,
          createdAt: now,
          assistantName: "GPT 6.3 Astra",
          content: "已恢复",
        }),
      ]
    );
    const detail = await runFeedback(stub.database, ["show", ID], body);
    expect(detail).toMatchObject({
      after: 9,
      replies: [{ author: "管理员" }, { author: "GPT 6.3 Astra" }],
    });
    expect(JSON.stringify([listed, detail])).not.toMatch(/private-|secret/);
    expect(stub.queries.every(({ statement }) => statement.startsWith("select"))).toBe(true);
  });

  test("默认仅预览，去掉首尾空格，不改状态和未读", async () => {
    const stub = createDrizzleStub().reply({}, [topic()], []);
    const preview = await runFeedback(stub.database, answer, body);
    expect(preview).toMatchObject({
      sent: false,
      content: "已恢复",
      status: "processing",
      assistantName: "GPT 6.3 Astra",
    });
    expect(stub.queries.map((q) => q.statement.split(" ")[0])).toEqual([
      "begin",
      "select",
      "select",
      "commit",
    ]);
    expect(stub.queries.some((q) => q.statement.includes("for update"))).toBe(false);
  });

  test("锁住首条回复，先记匿名系统审计，再写独立署名和严格晚于已读的时间", async () => {
    const stub = createDrizzleStub().reply(
      {},
      [topic()],
      [],
      {},
      { insertId: 42, affectedRows: 1 }
    );
    expect(await runFeedback(stub.database, [...answer, "--send"], body)).toEqual({
      sent: true,
      replyId: 42,
      id: ID,
      assistantName: "GPT 6.3 Astra",
      length: 3,
      status: "processing",
    });
    expect(stub.queryAt(1).statement).toEndWith("for update");
    expect(stub.queryAt(2).statement).toEndWith("for update");
    expect(stub.queryAt(3).statement).toContain("insert into `audit_log`");
    expect(stub.queryAt(3).params.slice(0, 4)).toEqual([null, "feedback.reply", "feedback", ID]);
    expect(JSON.parse(String(stub.queryAt(3).params[4]))).toEqual({
      assistantName: "GPT 6.3 Astra",
      length: 3,
    });
    expect(stub.queryAt(4).params).toEqual([ID, null, "GPT 6.3 Astra", "已恢复", stamp(WHEN + 1)]);
    expect(stub.queryAt(5).params).toEqual(["processing", stamp(WHEN + 1), stamp(WHEN + 1), ID]);
    expect(stub.queryAt(6).statement).toBe("commit");
  });

  test("仅显式解决时追加状态审计，不重开已解决的反馈", async () => {
    for (const resolved of [false, true]) {
      const stub = createDrizzleStub().reply(
        {},
        [topic({ status: resolved ? "resolved" : "processing" })],
        [tupleOf(10, "正在核实")]
      );
      const args = ["reply", ID, "--after", "10", "--send"];
      if (!resolved) args.push("--resolve");
      const result = await runFeedback(stub.database, args, body);
      expect(result).toMatchObject({ status: "resolved", sent: true });
      expect(stub.queries.some((q) => q.params.includes("feedback.setStatus"))).toBe(!resolved);
    }
  });

  test("目标不存在、匿名、已关闭、旧编号和重复正文均不写入", async () => {
    for (const [rows, last, message] of [
      [[], [], "不存在"],
      [[topic({ userId: null })], [], "匿名"],
      [[topic({ status: "closed" })], [], "已关闭"],
      [[topic()], [tupleOf(1, "别的回复")], "已变化"],
      [[topic()], [tupleOf(1, "已恢复")], "重复"],
    ] as const) {
      const stub = createDrizzleStub().reply({}, [...rows], [...last]);
      const args = ["reply", ID, "--after", message === "重复" ? "1" : "0", "--send"];
      await expect(runFeedback(stub.database, args, body)).rejects.toThrow(message);
      expect(stub.queries.at(-1)?.statement).toBe("rollback");
      expect(stub.queries.some((q) => /^(insert|update)/.test(q.statement))).toBe(false);
    }
  });

  test("审计或写入失败整体回滚，不重试、不继续修改未读", async () => {
    for (const index of [3, 4, 5]) {
      const failure = new Error("断开");
      const stub = createDrizzleStub().reply({}, [topic()], []).reject(index, failure);
      await expect(runFeedback(stub.database, [...answer, "--send"], body)).rejects.toMatchObject({
        cause: failure,
      });
      expect(stub.queries).toHaveLength(index + 2);
      expect(stub.queries.at(-1)?.statement).toBe("rollback");
    }
  });

  test("不接受缺失或错误的编号、自订署名、意外发送参数及非法正文", async () => {
    const stub = createDrizzleStub();
    for (const args of [
      ["reply", ID],
      ["reply", "前缀", "--after", "0"],
      ["reply", ID, "--after", "-1"],
      ["list", "--send"],
      ["list", "unknown"],
      [...answer, "--author", "管理员"],
      [...answer, "--send=false"],
    ]) {
      await expect(runFeedback(stub.database, args, body)).rejects.toThrow();
    }
    for (const content of ["  ", "字".repeat(FEEDBACK_REPLY_MAX_LENGTH + 1)]) {
      await expect(
        runFeedback(stub.database, [...answer, "--send"], async () => content)
      ).rejects.toThrow("请填写");
    }
    expect(stub.queries).toHaveLength(0);
  });
});
