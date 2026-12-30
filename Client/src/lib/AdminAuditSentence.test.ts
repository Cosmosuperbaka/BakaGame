import { describe, expect, it } from "vitest";
import { AUDIT_ACTION_OPTIONS, auditSentence, type AuditRecord } from "./AdminAuditSentence";

const AT = "2027-01-01T04:00:00.000Z";
const after = (hours: number) => new Date(Date.parse(AT) + hours * 3_600_000).toISOString();

const record = (
  action: string,
  detail: AuditRecord["detail"],
  rest: Partial<AuditRecord> = {}
): AuditRecord => ({
  actor: { id: "u-admin", name: "小布丁" },
  action,
  targetId: "u-1",
  detail,
  createdAt: AT,
  ...rest,
});

const read = (entry: AuditRecord) =>
  auditSentence(entry)
    .map((part) => (typeof part === "string" ? part : part.name))
    .join("");

const say = (action: string, detail: AuditRecord["detail"], targetId = "u-1") =>
  read(record(action, detail, { targetId }));

const ROOM = "song:4821";

describe("每种操作说成一句话", () => {
  it.each<[string, string, AuditRecord["detail"], string]>([
    [
      "user.ban",
      "u-1",
      { name: "甲", reason: "刷广告", expiresAt: after(168) },
      "封禁了 甲，7 天，因为「刷广告」",
    ],
    ["user.unban", "u-1", { name: "甲" }, "解封了 甲"],
    ["user.setRole", "u-1", { name: "甲", from: "user", to: "admin" }, "把 甲 设为管理员"],
    ["user.setRole", "u-1", { name: "甲", from: "admin", to: "user" }, "取消了 甲 的管理员身份"],
    ["user.revokeSessions", "u-1", { name: "甲" }, "让 甲 在所有设备上下线"],
    ["user.grantBadge", "u-1", { name: "甲", badge: "contributor" }, "给 甲 授予了「贡献者」徽章"],
    ["user.revokeBadge", "u-1", { name: "甲", badge: "contributor" }, "收回了 甲 的「贡献者」徽章"],
    [
      "room.close",
      ROOM,
      { name: "周五一起猜", phase: "playing", players: ["甲", "乙"] },
      "关闭了猜歌房间 4821「周五一起猜」，当时有 2 人",
    ],
    ["room.kick", ROOM, { playerId: "p-7", name: "甲", userId: null }, "把 甲 移出了猜歌房间 4821"],
    ["feedback.reply", "fb-1", { length: 18 }, "回复了一条反馈"],
    ["feedback.setStatus", "fb-1", { from: "open", to: "resolved" }, "把一条反馈标为已解决"],
    ["antiCheat.setStatus", "rev-1", { to: "cleared" }, "把一条反作弊记录标为已放行"],
    ["antiCheat.setStatus", "rev-1", { to: "open" }, "把一条反作弊记录退回待复核"],
    [
      "tournament.create",
      "t1",
      { title: "冬日杯", official: true, owner: "小布丁" },
      "新建了官方赛事「冬日杯」",
    ],
    [
      "tournament.create",
      "t1",
      { title: "冬日杯", official: false, owner: "甲" },
      "新建了赛事「冬日杯」，交给 甲 主办",
    ],
    [
      "tournament.update",
      "t1",
      { title: "冬日杯", changes: ["official"], official: true, owner: "甲" },
      "把赛事「冬日杯」标为官方",
    ],
    [
      "tournament.update",
      "t1",
      { title: "冬日杯", changes: ["official"], official: false, owner: "甲" },
      "取消了赛事「冬日杯」的官方标记",
    ],
    [
      "tournament.update",
      "t1",
      { title: "冬日杯", changes: ["owner"], official: false, owner: "甲" },
      "把赛事「冬日杯」转给 甲",
    ],
    [
      "tournament.update",
      "t1",
      { title: "冬日杯", changes: ["notice", "startAt", "endAt", "owner"], owner: "甲" },
      "修改了赛事「冬日杯」的公告、时间、创建者",
    ],
    [
      "tournament.remove",
      "t1",
      { title: "冬日杯", phase: "running", players: 17, owner: "甲" },
      "删除了赛事「冬日杯」，当时正在进行，有 17 名选手",
    ],
    [
      "statusEvent.create",
      "incident",
      { title: "曲库连不上", components: [], startedAt: AT, plannedEndAt: null },
      "发布了公告「曲库连不上」",
    ],
    [
      "statusEvent.update",
      "12",
      { from: "monitoring", to: "resolved", title: "曲库连不上" },
      "把公告「曲库连不上」改为已恢复",
    ],
    [
      "statusEvent.update",
      "12",
      { from: "monitoring", to: "monitoring", title: "曲库连不上" },
      "修改了公告「曲库连不上」",
    ],
    [
      "statusEvent.delete",
      "12",
      { title: "曲库连不上", kind: "incident" },
      "删除了公告「曲库连不上」",
    ],
    ["runtimeSetting.update", "enableFakerEntry", { value: "false" }, "关掉了「谁是卧底」"],
    ["runtimeSetting.update", "enableFakerEntry", { value: "true" }, "打开了「谁是卧底」"],
    [
      "runtimeSetting.update",
      "clientMinDesktopVersion",
      { value: "0.1.2" },
      "把桌面客户端的最低版本改成 0.1.2",
    ],
    [
      "runtimeSetting.update",
      "clientMinMobileVersion",
      { value: "" },
      "取消了手机客户端的版本限制",
    ],
  ])("%s", (action, targetId, detail, sentence) => {
    expect(say(action, detail, targetId)).toBe(`小布丁 ${sentence}`);
  });
});

describe("缺了哪一段就不说哪一段", () => {
  it.each<[string, string, string]>([
    ["user.ban", "u-1", "封禁了一位用户"],
    ["user.unban", "u-1", "解封了一位用户"],
    ["user.setRole", "u-1", "改了一位用户的身份"],
    ["user.revokeSessions", "u-1", "让一位用户在所有设备上下线"],
    ["user.grantBadge", "u-1", "给一位用户授予了一枚徽章"],
    ["user.revokeBadge", "u-1", "收回了一位用户的一枚徽章"],
    ["room.close", "", "关闭了一个房间"],
    ["room.kick", "", "把一位用户移出了房间"],
    ["feedback.reply", "fb-1", "回复了一条反馈"],
    ["feedback.setStatus", "fb-1", "改了一条反馈的状态"],
    ["antiCheat.setStatus", "rev-1", "改了一条反作弊记录的状态"],
    ["tournament.create", "t1", "新建了一个赛事"],
    ["tournament.update", "t1", "修改了一个赛事"],
    ["tournament.remove", "t1", "删除了一个赛事"],
    ["statusEvent.create", "incident", "发布了一条公告"],
    ["statusEvent.update", "12", "修改了一条公告"],
    ["statusEvent.delete", "12", "删除了一条公告"],
    ["runtimeSetting.update", "enableFakerEntry", "改了「谁是卧底」"],
    ["runtimeSetting.update", "clientMinDesktopVersion", "改了桌面客户端的最低版本"],
    ["runtimeSetting.update", "removedSwitch", "改了一项功能开关"],
  ])("%s（%s）", (action, targetId, sentence) => {
    // 整份没记、记成空对象、记了却是空的，说法都一样。
    for (const detail of [null, {}, { name: "  ", title: "", reason: "", to: "nope", badge: "x" }])
      expect(say(action, detail, targetId)).toBe(`小布丁 ${sentence}`);
  });

  it("房间只记了一半时，说得出多少说多少", () => {
    expect(say("room.close", { name: "周五一起猜", players: [] }, "")).toBe(
      "小布丁 关闭了房间「周五一起猜」，当时没有人"
    );
    expect(say("room.close", {}, ROOM)).toBe("小布丁 关闭了猜歌房间 4821");
  });

  it("名单很长时只报人数", () => {
    const players = Array.from({ length: 40 }, (_, index) => `玩家${index}`);
    const sentence = say("room.close", { name: "大房间", players }, ROOM);
    expect(sentence).toBe("小布丁 关闭了猜歌房间 4821「大房间」，当时有 40 人");
  });
});

describe("封禁的时长", () => {
  const ban = (detail: Record<string, unknown>) =>
    say("user.ban", { name: "甲", reason: "刷屏", ...detail });

  it("没有期限是永久，一小时就说一小时", () => {
    expect(ban({ expiresAt: null })).toBe("小布丁 永久封禁了 甲，因为「刷屏」");
    expect(ban({ expiresAt: after(1) })).toBe("小布丁 封禁了 甲，1 小时，因为「刷屏」");
  });

  it("期限比记录时刻早几毫秒算出来，不会说成 6 天 23 小时", () => {
    const expiresAt = new Date(Date.parse(after(168)) - 12).toISOString();
    expect(ban({ expiresAt })).toBe("小布丁 封禁了 甲，7 天，因为「刷屏」");
  });

  it("没记期限、期限读不懂时都不提时长", () => {
    expect(ban({})).toBe("小布丁 封禁了 甲，因为「刷屏」");
    expect(ban({ expiresAt: "以后再说" })).toBe("小布丁 封禁了 甲，因为「刷屏」");
  });
});

describe("操作人与认不出的操作", () => {
  it("助手反馈操作显示当时的署名，普通管理员仍按账号显示", () => {
    const detail = { assistantName: "GPT 6.3 Astra" };
    expect(read(record("feedback.reply", detail, { actor: null }))).toBe(
      "GPT 6.3 Astra 回复了一条反馈"
    );
    expect(read(record("feedback.reattribute", detail, { actor: null }))).toBe(
      "GPT 6.3 Astra 更正了一条反馈回复的署名"
    );
    expect(say("feedback.reply", detail)).toBe("小布丁 回复了一条反馈");
    expect(read(record("feedback.reply", null, { actor: null }))).toBe(
      "已注销的管理员回复了一条反馈"
    );
  });
  it("操作人的账号没了，照样是一句完整的话", () => {
    expect(read(record("user.unban", { name: "甲" }, { actor: null }))).toBe(
      "已注销的管理员解封了 甲"
    );
  });

  it("操作人与对象都没了", () => {
    expect(read(record("user.ban", { reason: "刷屏" }, { actor: null }))).toBe(
      "已注销的管理员封禁了一位用户，因为「刷屏」"
    );
  });

  it("管理员让自己下线，不把自己的名字说两遍", () => {
    expect(say("user.revokeSessions", { name: "小布丁" }, "u-admin")).toBe(
      "小布丁 让自己在所有设备上下线"
    );
  });

  it("认不出的操作不露原文，与对象原型同名的也一样", () => {
    for (const action of ["legacy.unknownAction", "toString", "constructor"])
      expect(say(action, { note: "x" })).toBe("小布丁 做了一项旧版本的操作");
  });

  it("人名单独成段，其余是普通文字", () => {
    expect(auditSentence(record("user.unban", { name: "甲" }))).toEqual([
      { name: "小布丁" },
      " 解封了 ",
      { name: "甲" },
    ]);
  });

  it("筛选选项一种操作一项，叫法不重复、不含英文", () => {
    expect(AUDIT_ACTION_OPTIONS).toHaveLength(19);
    const labels = AUDIT_ACTION_OPTIONS.map(({ label }) => label);
    expect(new Set(labels).size).toBe(19);
    expect(labels.join("")).not.toMatch(/[a-z]/i);
  });
});
