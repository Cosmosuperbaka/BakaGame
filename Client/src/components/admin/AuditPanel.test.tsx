import { admin, renderPanel } from "@/test/AdminKit";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_ACTION_OPTIONS } from "@/lib/AdminAuditSentence";
import { ADMIN_AUDIT, LONG_NAME } from "@/stories/fixtures/Admin";
import { AuditPanel } from "./AuditPanel";

const { audit } = admin;

const entry = (id: number, createdAt: string, rest: object = {}) => ({
  id,
  actor: { id: "u-admin", name: "小布丁" },
  action: "user.unban",
  targetType: "user",
  targetId: "u-1",
  detail: { name: "甲" },
  createdAt,
  ...rest,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00+08:00") });
});

describe("操作记录", () => {
  it("按北京时间的日子分组，一条一句话，时间单独成列", async () => {
    audit.list.mockResolvedValue({
      items: [
        // 协调世界时还在前一天，北京时间已经是今天。
        entry(3, "2026-12-31T16:30:00.000Z"),
        entry(2, "2026-12-31T15:30:00.000Z", { detail: { name: LONG_NAME } }),
        entry(1, "2026-12-20T04:00:00.000Z", { action: "feedback.reply", detail: { length: 3 } }),
      ],
      total: 3,
    });
    renderPanel(<AuditPanel />);
    const today = within(await screen.findByRole("list", { name: "今天" }));
    expect(today.getAllByRole("listitem")).toHaveLength(1);
    expect(today.getByText("00:30")).toHaveAttribute("datetime", "2026-12-31T16:30:00.000Z");
    expect(today.getByRole("listitem")).toHaveTextContent("小布丁 解封了 甲");
    expect(screen.getByRole("list", { name: "昨天" })).toHaveTextContent(
      `23:30小布丁 解封了 ${LONG_NAME}`
    );
    expect(screen.getByRole("list", { name: "12 月 20 日" })).toHaveTextContent("回复了一条反馈");
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)
    ).toEqual(["今天", "昨天", "12 月 20 日"]);
  });

  it("每种操作都不露英文动作名、内部编号与没填上的值", async () => {
    audit.list.mockResolvedValue({ items: ADMIN_AUDIT.slice(0, 21), total: 21 });
    renderPanel(<AuditPanel />);
    await screen.findByRole("list", { name: "今天" });
    expect(document.body).not.toHaveTextContent(
      /undefined|null|「」|\{|u-\d|fb-\d|rev-\d|\w+\.(ban|update|set\w+)|enable[A-Z]|true|false/
    );
  });

  it("按操作筛选：选项都是人话，选中后只查那一种", async () => {
    audit.list.mockResolvedValue({ items: [entry(1, "2027-01-01T02:00:00.000Z")], total: 1 });
    const events = renderPanel(<AuditPanel />);
    await screen.findByRole("list", { name: "今天" });
    expect(audit.list).toHaveBeenCalledWith({ limit: 30, offset: 0 });

    audit.list.mockResolvedValue({ items: [], total: 0 });
    await events.click(screen.getByRole("combobox", { name: "操作" }));
    const options = await screen.findAllByRole("option");
    const labels = options.map((option) => option.textContent);
    expect(labels).toEqual(["全部操作", ...AUDIT_ACTION_OPTIONS.map(({ label }) => label)]);
    expect(labels).toContain("更正回复署名");
    expect(labels.join("")).not.toMatch(/[a-z]/i);
    await events.click(screen.getByRole("option", { name: "封禁" }));
    await vi.waitFor(() =>
      expect(audit.list).toHaveBeenCalledWith({ action: "user.ban", limit: 30, offset: 0 })
    );

    expect(await screen.findByText("没有这类操作的记录")).toBeInTheDocument();
    await events.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByRole("list", { name: "今天" })).toBeInTheDocument();
  });

  it("一条都没有、读不出来，各有各的说法", async () => {
    audit.list.mockRejectedValueOnce(new Error("断网"));
    const events = renderPanel(<AuditPanel />);
    expect(await screen.findByText("操作记录没有读出来")).toBeInTheDocument();
    audit.list.mockResolvedValue({ items: [], total: 0 });
    await events.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("还没有操作记录")).toBeInTheDocument();
  });
});
