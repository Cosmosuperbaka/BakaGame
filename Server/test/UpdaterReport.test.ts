import { expect, test } from "bun:test";
import { UpdaterReport } from "../src/infrastructure/updater/UpdaterReport";

const HOUR = 60 * 60 * 1_000;

const recorder = () => {
  const lines: Array<{ level: "info" | "warn"; message: string }> = [];
  return {
    lines,
    logger: {
      info: (message: string) => lines.push({ level: "info", message }),
      warn: (message: string) => lines.push({ level: "warn", message }),
    },
  };
};

test("长轮次尚未结束，汇总时钟也能独立发出摘要并清零", async () => {
  let now = 0;
  const { lines, logger } = recorder();
  const emitted = Promise.withResolvers<void>();
  const report = new UpdaterReport(
    () => now,
    {
      ...logger,
      info: (message) => {
        logger.info(message);
        emitted.resolve();
      },
    },
    10
  );
  report.start();
  report.count("refreshed", 3);
  report.count("characters", 2);
  expect(lines).toHaveLength(0);
  now = HOUR;
  try {
    await emitted.promise;
  } finally {
    report.stop();
  }
  expect(lines).toEqual([
    { level: "info", message: "作品更新（近 60 分钟）：刷新成功 3，新增角色 2" },
  ]);
  // 已清零：下一个间隔什么都没发生就不写。
  now = 2 * HOUR;
  report.flush();
  expect(lines).toHaveLength(1);
});

test("有故障类计数时按告警级写，样本只留前三条", () => {
  const { lines, logger } = recorder();
  const report = new UpdaterReport(() => 0, logger);
  report.count("refreshed");
  for (let id = 1; id <= 5; id += 1) report.problem("failed", `作品 ${id}：HTTP 500`);
  report.flush();
  expect(lines).toHaveLength(1);
  expect(lines[0]!.level).toBe("warn");
  expect(lines[0]!.message).toContain("刷新成功 1，刷新失败 5");
  expect(lines[0]!.message).toContain("作品 3：HTTP 500");
  expect(lines[0]!.message).not.toContain("作品 4");
});

test("限流顺延与上游删除只是进度，不升级成告警", () => {
  const { lines, logger } = recorder();
  const report = new UpdaterReport(() => 0, logger);
  report.count("rateLimited", 4);
  report.count("gone");
  report.flush();
  expect(lines).toEqual([
    { level: "info", message: "作品更新（近 1 分钟）：限流顺延 4，上游已无此条目 1" },
  ]);
});
