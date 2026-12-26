import type { Meta, StoryObj } from "@storybook/react-vite";
import { MessageSquare, Users } from "lucide-react";
import { ChatPanel } from "@/components/common/ChatPanel";
import {
  resetRoomSidebarLayout,
  setRoomSidebarLayout,
  type RoomSidebarLayoutState,
} from "./RoomPanelLayout";
import { ChatColumn, PlayerColumn, RoomShell } from "./RoomShell";

const SAMPLE_PLAYERS = [
  { id: "p1", name: "房主小明" },
  { id: "p2", name: "玩家小红" },
  { id: "p3", name: "玩家阿青" },
];

const SAMPLE_MESSAGES = [
  {
    id: "m1",
    playerId: "p1",
    playerName: "房主小明",
    text: "拖动两侧与游戏区之间的间隙可以调宽，拖小会自动收起。",
    createdAt: 1_700_000_000_000,
    system: false,
  },
  {
    id: "m2",
    playerId: "p2",
    playerName: "玩家小红",
    text: "双击分界线还能一键恢复默认宽度。",
    createdAt: 1_700_000_005_000,
    system: false,
  },
];

function RoomShellDemo({ chatBadge }: { chatBadge?: number }) {
  return (
    <RoomShell
      onLeave={() => {}}
      title="三栏布局演示"
      roomId="1024"
      player={
        <PlayerColumn>
          <div className="space-y-2 p-3 text-sm">
            {SAMPLE_PLAYERS.map((player) => (
              <div key={player.id} className="rounded-md bg-muted/50 px-3 py-2">
                {player.name}
              </div>
            ))}
          </div>
        </PlayerColumn>
      }
      game={
        <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
          游戏主舞台（保底最小宽 20rem）
        </div>
      }
      chat={
        <ChatColumn>
          <ChatPanel
            messages={SAMPLE_MESSAGES}
            players={SAMPLE_PLAYERS}
            myPlayerId="p1"
            onSendMessage={() => {}}
          />
        </ChatColumn>
      }
      drawers={[
        {
          key: "players",
          icon: Users,
          label: "玩家列表",
          side: "left",
          title: "玩家",
          closeFrom: "md",
          content: <p className="p-3 text-sm">玩家列表</p>,
        },
        {
          key: "chat",
          icon: MessageSquare,
          label: "聊天",
          side: "right",
          title: "聊天",
          closeFrom: "xl",
          badge: chatBadge,
          content: (
            <ChatPanel
              messages={SAMPLE_MESSAGES}
              players={SAMPLE_PLAYERS}
              myPlayerId="p1"
              onSendMessage={() => {}}
            />
          ),
        },
      ]}
    />
  );
}

const presetLayout = (layout: RoomSidebarLayoutState) => () => {
  setRoomSidebarLayout(layout);
  return () => resetRoomSidebarLayout();
};

const meta = {
  title: "公共组件/房间三栏骨架",
  component: RoomShellDemo,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof RoomShellDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "默认三栏",
  beforeEach: presetLayout({
    player: { widthRem: 16, collapsed: false },
    chat: { widthRem: 20, collapsed: false },
  }),
};

export const Resized: Story = {
  name: "自定义调宽",
  beforeEach: presetLayout({
    player: { widthRem: 14, collapsed: false },
    chat: { widthRem: 25, collapsed: false },
  }),
};

export const PlayerCollapsed: Story = {
  name: "玩家栏已收起",
  beforeEach: presetLayout({
    player: { widthRem: 16, collapsed: true },
    chat: { widthRem: 20, collapsed: false },
  }),
};

export const ChatCollapsedWithUnread: Story = {
  name: "聊天栏已收起 · 含未读",
  args: { chatBadge: 7 },
  beforeEach: presetLayout({
    player: { widthRem: 16, collapsed: false },
    chat: { widthRem: 20, collapsed: true },
  }),
};

export const BothCollapsed: Story = {
  name: "两侧均已收起",
  args: { chatBadge: 12 },
  beforeEach: presetLayout({
    player: { widthRem: 16, collapsed: true },
    chat: { widthRem: 20, collapsed: true },
  }),
};
