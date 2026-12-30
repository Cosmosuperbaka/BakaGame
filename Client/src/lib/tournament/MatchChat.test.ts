import { describe, expect, it } from "vitest";
import type { CEETournamentChatMessage } from "@bakagame/shared";
import { matchScene } from "@/stories/fixtures/CEETournament";
import {
  adoptChatChannel,
  chatDraftGuard,
  chatMessageMeta,
  chatScopeDescriptor,
  editChatDraft,
  EMPTY_CHAT_DRAFT,
  formatChatTime,
} from "./MatchChat";

describe("MatchChat 草稿频道保护", () => {
  it("输入非空文本时锁定当前频道，阶段变化不静默改写", () => {
    const teamDraft = editChatDraft(EMPTY_CHAT_DRAFT, "打初音", "team");
    expect(teamDraft).toEqual({ text: "打初音", composedChannel: "team" });

    const continued = editChatDraft(teamDraft, "打初音未来", "all");
    expect(continued).toEqual({ text: "打初音未来", composedChannel: "team" });
    expect(chatDraftGuard(continued, "all")).toEqual({ from: "team", to: "all" });
    expect(chatDraftGuard(continued, "team")).toBeNull();
  });

  it("all 切到 team 时同样触发守卫，清空草稿后释放频道锁", () => {
    const allDraft = editChatDraft(EMPTY_CHAT_DRAFT, "准备好了吗", "all");
    expect(chatDraftGuard(allDraft, "team")).toEqual({ from: "all", to: "team" });

    const cleared = editChatDraft(allDraft, "   ", "team");
    expect(cleared.composedChannel).toBeNull();
    expect(chatDraftGuard(cleared, "team")).toBeNull();

    const adopted = adoptChatChannel(allDraft, "team");
    expect(adopted).toEqual({ text: "准备好了吗", composedChannel: "team" });
    expect(chatDraftGuard(adopted, "team")).toBeNull();
  });
});

describe("MatchChat 范围描述与消息元信息", () => {
  it("严格按服务端 match.chat.channel 与身份返回提示", () => {
    const player = matchScene("player");
    expect(
      chatScopeDescriptor({ ...player, chat: { channel: "team", messages: [] } })
    ).toMatchObject({
      badge: "队内",
      readOnly: false,
    });
    expect(
      chatScopeDescriptor({ ...player, chat: { channel: "all", messages: [] } })
    ).toMatchObject({
      badge: "全场",
      hint: "当前阶段全场互见",
      readOnly: false,
    });

    const referee = matchScene("referee");
    expect(
      chatScopeDescriptor({ ...referee, chat: { channel: "all", messages: [] } })
    ).toMatchObject({
      badge: "全场",
      hint: "裁判与导播发言全场可见",
      readOnly: false,
    });

    const viewer = matchScene("live");
    expect(chatScopeDescriptor({ ...viewer, chat: { channel: null, messages: [] } })).toMatchObject(
      {
        badge: "只读",
        hint: "观众仅可查看公开消息",
        readOnly: true,
      }
    );

    const blocked = {
      ...player,
      practice: null,
      clientIssue: "required" as const,
      chat: { channel: null, messages: [] },
    };
    expect(chatScopeDescriptor(blocked).hint).toContain("官方客户端");
  });

  it("chatMessageMeta 正确识别本人、裁判/导播徽标与队名", () => {
    const match = matchScene("player");
    const team = match.entrants[0]!;
    const playerMsg: CEETournamentChatMessage = {
      id: "m1",
      createdAt: 1000,
      channel: "team",
      memberId: match.seatId!,
      label: "阿绫",
      role: "player",
      entrantId: team.id,
      text: "快猜",
    };
    expect(chatMessageMeta(playerMsg, match)).toEqual({
      isSelf: true,
      roleBadge: null,
      entrantName: team.name,
    });
    expect(chatMessageMeta({ ...playerMsg, mine: false }, match)).toMatchObject({ isSelf: false });

    const refMsg: CEETournamentChatMessage = {
      ...playerMsg,
      id: "m2",
      memberId: "ref-1",
      role: "referee",
      channel: "all",
      entrantId: null,
    };
    expect(chatMessageMeta(refMsg, match, "ref-1")).toEqual({
      isSelf: true,
      roleBadge: "裁判",
      entrantName: null,
    });
    expect(chatMessageMeta({ ...refMsg, mine: true }, matchScene("referee"))).toMatchObject({
      isSelf: true,
    });

    const dirMsg: CEETournamentChatMessage = {
      ...refMsg,
      id: "m3",
      memberId: "dir-1",
      role: "director",
    };
    expect(chatMessageMeta(dirMsg, match, "ref-1")).toEqual({
      isSelf: false,
      roleBadge: "导播",
      entrantName: null,
    });
  });

  it("formatChatTime 输出两位 24 小时制时间", () => {
    const date = new Date(2026, 0, 1, 9, 5, 0);
    expect(formatChatTime(date.getTime())).toBe("09:05");
  });
});
