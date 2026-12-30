import { useMemo, useRef, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { CEETournamentChatMessage, CEETournamentMatchView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { TournamentChatChannel } from "@/lib/tournament/MatchChat";
import { matchScene, practiceMatchScene } from "@/stories/fixtures/CEETournament";
import { dropFocus } from "@/stories/PlayHelpers";
import { CEETournamentMatchChat, type TournamentChatSendHandler } from "./CEETournamentMatchChat";

type ChatMode = "formal" | "practice";
type ChatRole = "player" | "referee" | "director" | "spectator";
type ChatPhase = "before" | "answering" | "settled";

const MODE_OPTIONS: { value: ChatMode; label: string }[] = [
  { value: "formal", label: "正式对局" },
  { value: "practice", label: "练习房" },
];

const ROLE_OPTIONS: { value: ChatRole; label: string }[] = [
  { value: "player", label: "选手" },
  { value: "referee", label: "裁判" },
  { value: "director", label: "导播" },
  { value: "spectator", label: "观众" },
];

const PHASE_OPTIONS: { value: ChatPhase; label: string }[] = [
  { value: "before", label: "准备（全场）" },
  { value: "answering", label: "答题（队内）" },
  { value: "settled", label: "结算（全场）" },
];

const SELF_MEMBER_ID = "story-staff-me";

function seedMessages(base: CEETournamentMatchView): CEETournamentChatMessage[] {
  const now = Date.now();
  const [teamA, teamB] = base.entrants;
  return [
    {
      id: "seed-all-1",
      createdAt: now - 180_000,
      channel: "all",
      memberId: "ref-1",
      label: "小岚",
      role: "referee",
      entrantId: null,
      text: "各位准备就绪，马上开始第一题。",
    },
    {
      id: "seed-team-a",
      createdAt: now - 120_000,
      channel: "team",
      memberId: "mate-a",
      label: "雾切",
      role: "player",
      entrantId: teamA!.id,
      text: "这题线索像是京都动画，我先试凉宫。",
    },
    {
      id: "seed-team-b",
      createdAt: now - 90_000,
      channel: "team",
      memberId: "mate-b",
      label: "松果",
      role: "player",
      entrantId: teamB!.id,
      text: "我们也再核对一下年代标签。",
    },
    {
      id: "seed-dir-1",
      createdAt: now - 45_000,
      channel: "all",
      memberId: "dir-1",
      label: "阿灯",
      role: "director",
      entrantId: null,
      text: "直播画面已切好，请各位放心作答。",
    },
  ];
}

const ROLE_DUTIES: Record<ChatRole, CEETournamentMatchView["duties"]> = {
  player: [],
  referee: ["referee"],
  director: ["director"],
  spectator: [],
};

function resolveMoment(role: ChatRole, phase: ChatPhase) {
  if (role === "director") return "director" as const;
  if (role === "referee")
    return phase === "before" ? ("beforeReferee" as const) : ("referee" as const);
  if (phase === "before") return "before" as const;
  if (phase === "settled") return "settled" as const;
  return role === "player" ? ("player" as const) : ("live" as const);
}

function resolveChannel(role: ChatRole, phase: ChatPhase): TournamentChatChannel | null {
  if (role === "spectator") return null;
  if (role === "referee" || role === "director") return "all";
  return phase === "answering" ? "team" : "all";
}

function filterVisibleMessages(
  messages: CEETournamentChatMessage[],
  role: ChatRole,
  ownEntrantId: string
): CEETournamentChatMessage[] {
  if (role === "spectator") return messages.filter((msg) => msg.channel === "all");
  if (role === "player") {
    return messages.filter((msg) => msg.channel === "all" || msg.entrantId === ownEntrantId);
  }
  return messages;
}

function buildMatch({
  mode,
  role,
  phase,
  messages,
}: {
  mode: ChatMode;
  role: ChatRole;
  phase: ChatPhase;
  messages: CEETournamentChatMessage[];
}): CEETournamentMatchView {
  const moment = resolveMoment(role, phase);
  const base =
    mode === "practice"
      ? practiceMatchScene(moment, { manage: role !== "spectator" })
      : matchScene(moment);
  const ownSeat = base.seats[0]!;
  return {
    ...base,
    seatId: role === "player" ? ownSeat.id : null,
    duties: ROLE_DUTIES[role],
    chat: {
      channel: resolveChannel(role, phase),
      ...(mode === "practice" && role === "player" && { seatSessionId: "story-seat-session" }),
      messages: filterVisibleMessages(messages, role, ownSeat.entrantId),
    },
  };
}

function InteractiveMatchChat({
  initialMode = "formal",
  initialRole = "player",
  initialPhase = "answering",
  showControls = true,
}: {
  initialMode?: ChatMode;
  initialRole?: ChatRole;
  initialPhase?: ChatPhase;
  showControls?: boolean;
}) {
  const [mode, setMode] = useState<ChatMode>(initialMode);
  const [role, setRole] = useState<ChatRole>(initialRole);
  const [phase, setPhase] = useState<ChatPhase>(initialPhase);
  const seqRef = useRef(1);
  const [messages, setMessages] = useState<CEETournamentChatMessage[]>(() =>
    seedMessages(matchScene("player"))
  );

  const match = useMemo(
    () => buildMatch({ mode, role, phase, messages }),
    [mode, role, phase, messages]
  );

  const appendMessage = (patch: Omit<CEETournamentChatMessage, "id" | "createdAt">) => {
    const id = `story-msg-${seqRef.current++}`;
    setMessages((prev) => [...prev, { ...patch, id, createdAt: Date.now() }]);
  };

  const handleSend: TournamentChatSendHandler = async (payload) => {
    if (
      payload.seatSessionId !== match.chat.seatSessionId ||
      payload.channel !== match.chat.channel
    )
      throw new Error("聊天范围已经改变，请确认后重发");
    const ownSeat = match.seats[0]!;
    appendMessage({
      mine: true,
      channel: payload.channel,
      memberId: role === "player" ? ownSeat.id : SELF_MEMBER_ID,
      label: role === "player" ? "我（选手）" : role === "referee" ? "我（裁判）" : "我（导播）",
      role: role === "spectator" ? "player" : role,
      entrantId: role === "player" && payload.channel === "team" ? ownSeat.entrantId : null,
      text: payload.text,
    });
  };

  const pushTeammateMessage = () => {
    appendMessage({
      channel: "team",
      memberId: "mate-a",
      label: "雾切",
      role: "player",
      entrantId: match.entrants[0]!.id,
      text: "刚排除掉 2010 年前的作品，缩小范围了！",
    });
  };

  const pushRefereeMessage = () => {
    appendMessage({
      channel: "all",
      memberId: "ref-1",
      label: "小岚",
      role: "referee",
      entrantId: null,
      text: "本轮剩余时间不多，请双方把握节奏。",
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-3 sm:p-4">
      {showControls ? (
        <div
          role="group"
          aria-label="聊天实测控制"
          className="flex flex-col gap-2 rounded-md border bg-panel p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              aria-label="场次类型"
              value={mode}
              options={MODE_OPTIONS}
              onValueChange={setMode}
            />
            <SegmentedControl
              aria-label="当前身份"
              value={role}
              options={ROLE_OPTIONS}
              onValueChange={setRole}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl
              aria-label="当前阶段"
              value={phase}
              options={PHASE_OPTIONS}
              onValueChange={setPhase}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <Button type="button" size="xs" variant="outline" onClick={pushTeammateMessage}>
                模拟队友队聊
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={pushRefereeMessage}>
                模拟裁判全场
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      <CEETournamentMatchChat
        match={match}
        selfMemberId={role === "player" ? null : SELF_MEMBER_ID}
        onSend={handleSend}
      />
    </div>
  );
}

const meta = {
  title: "组件/CEE 锦标赛/对局聊天",
  component: InteractiveMatchChat,
  parameters: { layout: "padded" },
} satisfies Meta<typeof InteractiveMatchChat>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 交互实测台: Story = {
  args: {
    initialMode: "formal",
    initialRole: "player",
    initialPhase: "answering",
    showControls: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "收到，我先猜京都系{Enter}");
    await waitFor(() => expect(canvas.getByText("收到，我先猜京都系")).toBeInTheDocument());

    await userEvent.type(input, "保密战术草稿");
    await userEvent.click(
      within(canvas.getByRole("radiogroup", { name: "当前阶段" })).getByRole("radio", {
        name: "结算（全场）",
      })
    );
    await expect(
      await canvas.findByText(/当前已切为全场可见，刚写的队聊草稿已暂停发送/)
    ).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "确认改为全场" }));
    await userEvent.click(canvas.getByRole("button", { name: "发送对局聊天" }));
    await waitFor(() => expect(canvas.getByText("保密战术草稿")).toBeInTheDocument());

    const toggle = canvas.getByRole("button", { name: /^对局聊天/ });
    await userEvent.click(toggle);
    await userEvent.click(canvas.getByRole("button", { name: "模拟队友队聊" }));
    await expect(await canvas.findByLabelText("1 条未读消息")).toBeInTheDocument();
    await userEvent.click(toggle);
    await waitFor(() => expect(canvas.queryByLabelText("1 条未读消息")).toBeNull());
    dropFocus();
  },
};

export const 正式选手队聊: Story = {
  args: {
    initialMode: "formal",
    initialRole: "player",
    initialPhase: "answering",
    showControls: false,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "我来试第二条线索{Enter}");
    await waitFor(() => expect(canvas.getByText("我来试第二条线索")).toBeInTheDocument());
    dropFocus();
  },
};

export const 正式准备全场: Story = {
  args: {
    initialMode: "formal",
    initialRole: "player",
    initialPhase: "before",
    showControls: false,
  },
};

export const 正式裁判与导播: Story = {
  args: {
    initialMode: "formal",
    initialRole: "referee",
    initialPhase: "answering",
    showControls: false,
  },
};

export const 正式观众只读: Story = {
  args: {
    initialMode: "formal",
    initialRole: "spectator",
    initialPhase: "answering",
    showControls: false,
  },
};

export const 正式队聊切全场防误发: Story = {
  args: {
    initialMode: "formal",
    initialRole: "player",
    initialPhase: "answering",
    showControls: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "切阶段前未发出的队聊");
    await userEvent.click(
      within(canvas.getByRole("radiogroup", { name: "当前阶段" })).getByRole("radio", {
        name: "结算（全场）",
      })
    );
    await expect(
      await canvas.findByText(/当前已切为全场可见，刚写的队聊草稿已暂停发送/)
    ).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "发送对局聊天" })).toBeDisabled();
    dropFocus();
  },
};

export const 正式队聊切全场防误发手机: Story = {
  ...正式队聊切全场防误发,
  tags: ["mobile"],
  globals: { viewport: { value: "mobile", isRotated: false } },
};

export const 正式折叠未读与草稿保留: Story = {
  args: {
    initialMode: "formal",
    initialRole: "player",
    initialPhase: "answering",
    showControls: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "折叠期间保留的草稿");
    const toggle = canvas.getByRole("button", { name: /^对局聊天/ });
    await userEvent.click(toggle);
    await userEvent.click(canvas.getByRole("button", { name: "模拟队友队聊" }));
    await expect(await canvas.findByLabelText("1 条未读消息")).toBeInTheDocument();
    await expect(canvas.getByText(/雾切：刚排除掉 2010 年前的作品/)).toBeInTheDocument();
    await userEvent.click(toggle);
    await expect(await canvas.findByRole("textbox", { name: "对局聊天消息" })).toHaveValue(
      "折叠期间保留的草稿"
    );
    await waitFor(() => expect(canvas.queryByLabelText("1 条未读消息")).toBeNull());
    dropFocus();
  },
};

export const 练习房选手队聊: Story = {
  args: {
    initialMode: "practice",
    initialRole: "player",
    initialPhase: "answering",
    showControls: false,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "练习房队聊测试{Enter}");
    await waitFor(() => expect(canvas.getByText("练习房队聊测试")).toBeInTheDocument());
    const toggle = canvas.getByRole("button", { name: /^对局聊天/ });
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    dropFocus();
  },
};

export const 练习房裁判全场与折叠: Story = {
  args: {
    initialMode: "practice",
    initialRole: "referee",
    initialPhase: "answering",
    showControls: false,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "大家准备好下一轮测试{Enter}");
    await waitFor(() => expect(canvas.getByText("大家准备好下一轮测试")).toBeInTheDocument());
    const toggle = canvas.getByRole("button", { name: /^对局聊天/ });
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    dropFocus();
  },
};
