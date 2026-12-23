import { admin, alice } from "@/test/AdminKit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminFeedbackDetail } from "@bakagame/shared";
import { adminQueries } from "./AdminQueries";
import { adminWrites } from "./AdminWrites";
import { invalidatePublicProfile } from "./ProfileCache";
import { ensureQuery, readQuery, type Query } from "./QueryCache";

vi.mock("./ProfileCache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ProfileCache")>()),
  invalidatePublicProfile: vi.fn(),
}));

const page = { limit: 20, offset: 0 };
/** 后台能读到的每一样东西各来一份，另加一份与写操作无关的同类条目。 */
const READS = {
  概览: adminQueries.overview(),
  报错监控: adminQueries.sentry(),
  房间: adminQueries.rooms(),
  用户列表: adminQueries.users(page),
  用户详情: adminQueries.user("u-1"),
  别人的详情: adminQueries.user("u-10"),
  反馈列表: adminQueries.feedbackList(page),
  反馈详情: adminQueries.feedback("fb-1"),
  复核列表: adminQueries.antiCheatList(page),
  复核详情: adminQueries.antiCheatHistory("rev-1"),
  对局列表: adminQueries.games(page),
  对局详情: adminQueries.game("rec-1"),
  状态公告: adminQueries.statusEvents(page),
  功能开关: adminQueries.settings(),
  番剧数据: adminQueries.bangumiMirror(),
  操作记录: adminQueries.audit(page),
} satisfies Record<string, Query<unknown>>;

const outdated = () =>
  Object.entries(READS)
    .filter(([, query]) => readQuery(query.key).outdated)
    .map(([name]) => name);

beforeEach(async () => {
  admin.feedback.get.mockResolvedValue({ id: "fb-1", status: "open", content: "正文" });
  admin.antiCheat.history.mockResolvedValue({ rounds: 1 });
  admin.games.get.mockResolvedValue({ id: "rec-1" });
  admin.bangumiMirror.status.mockResolvedValue({ role: "reader" });
  for (const query of Object.values<Query<unknown>>(READS)) await ensureQuery(query);
  expect(outdated()).toEqual([]);
});

const { users, feedback, rooms, antiCheat, statusEvents, settings } = admin;
const ACCOUNT = ["概览", "用户列表", "用户详情", "操作记录"];
const BADGE = ["用户列表", "用户详情", "操作记录"];
const EVENT = { title: "维护", body: "凌晨", components: [], startedAt: 1 };

describe("写操作之后哪些读取变旧", () => {
  it.each([
    ["封禁", () => adminWrites.banUser({ userId: "u-1", reason: "刷屏" }), users.ban, ACCOUNT],
    ["解封", () => adminWrites.unbanUser({ userId: "u-1" }), users.unban, ACCOUNT],
    [
      "改角色",
      () => adminWrites.setUserRole({ userId: "u-1", role: "admin" }),
      users.setRole,
      ACCOUNT,
    ],
    [
      "强制下线",
      () => adminWrites.revokeSessions({ userId: "u-1" }),
      users.revokeSessions,
      ["操作记录"],
    ],
    [
      "授予徽章",
      () => adminWrites.grantBadge({ userId: "u-1", badge: "contributor" }),
      users.grantBadge,
      BADGE,
    ],
    [
      "撤销徽章",
      () => adminWrites.revokeBadge({ userId: "u-1", badge: "contributor" }),
      users.revokeBadge,
      BADGE,
    ],
    [
      "回复反馈",
      () => adminWrites.replyFeedback({ id: "fb-1", content: "收到" }),
      feedback.reply,
      ["概览", "反馈列表", "操作记录"],
    ],
    [
      "改反馈状态",
      () => adminWrites.setFeedbackStatus({ id: "fb-1", status: "resolved" }),
      feedback.setStatus,
      ["概览", "反馈列表", "操作记录"],
    ],
    [
      "关房间",
      () => adminWrites.closeRoom({ game: "song", roomId: "R1" }),
      rooms.close,
      ["概览", "房间", "对局列表", "操作记录"],
    ],
    [
      "移出玩家",
      () => adminWrites.kickPlayer({ game: "song", roomId: "R1", playerId: "p-1" }),
      rooms.kick,
      ["概览", "房间", "操作记录"],
    ],
    [
      "处置复核",
      () => adminWrites.setReviewStatus({ id: "rev-1", status: "cleared" }),
      antiCheat.setStatus,
      ["概览", "复核列表", "复核详情", "操作记录"],
    ],
    [
      "发布状态公告",
      () => adminWrites.createStatusEvent({ ...EVENT, kind: "incident", plannedEndAt: null }),
      statusEvents.create,
      ["状态公告", "操作记录"],
    ],
    [
      "修改状态公告",
      () =>
        adminWrites.updateStatusEvent({
          ...EVENT,
          id: 7,
          status: "resolved",
          plannedEndAt: null,
        }),
      statusEvents.update,
      ["状态公告", "操作记录"],
    ],
    [
      "删除状态公告",
      () => adminWrites.removeStatusEvent({ id: 7 }),
      statusEvents.remove,
      ["状态公告", "操作记录"],
    ],
    [
      "改功能开关",
      () => adminWrites.updateSetting({ key: "enableFakerEntry", value: "false" }),
      settings.set,
      ["操作记录"],
    ],
  ])("%s", async (_name, run, endpoint, expected) => {
    endpoint.mockRejectedValueOnce(new Error("boom"));
    await expect(run()).rejects.toThrow("boom");
    expect(outdated()).toEqual([]);

    endpoint.mockResolvedValueOnce({ items: [] });
    await run();
    expect(endpoint).toHaveBeenCalledTimes(2);
    expect(outdated()).toEqual(expected);
  });
});

describe("回执就是最新内容", () => {
  const detail = () => readQuery<AdminFeedbackDetail>(READS.反馈详情.key).data;

  it("回复反馈：详情换成回执，不再读一次", async () => {
    admin.feedback.reply.mockResolvedValue({ id: "fb-1", status: "processing", replies: ["收到"] });
    await adminWrites.replyFeedback({ id: "fb-1", content: "收到" });
    expect(detail()).toEqual({ id: "fb-1", status: "processing", replies: ["收到"] });
    expect(admin.feedback.get).toHaveBeenCalledTimes(1);
  });

  it("改反馈状态：回执只是摘要，并进详情、不丢正文", async () => {
    admin.feedback.setStatus.mockResolvedValue({ id: "fb-1", status: "resolved" });
    await adminWrites.setFeedbackStatus({ id: "fb-1", status: "resolved" });
    expect(detail()).toEqual({ id: "fb-1", status: "resolved", content: "正文" });
  });

  it("徽章变了，玩家资料卡的缓存也要作废；改别的不动它", async () => {
    admin.users.ban.mockResolvedValue({ ...alice, banned: true });
    await adminWrites.banUser({ userId: "u-1", reason: "刷屏" });
    expect(invalidatePublicProfile).not.toHaveBeenCalled();
    admin.users.grantBadge.mockResolvedValue({ ok: true });
    await adminWrites.grantBadge({ userId: "u-1", badge: "contributor" });
    expect(invalidatePublicProfile).toHaveBeenCalledWith("u-1");
  });
});
