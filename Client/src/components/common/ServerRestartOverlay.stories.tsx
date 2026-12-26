import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ChatPanel } from "@/components/common/ChatPanel";
import { ChatColumn, PlayerColumn, RoomShell } from "@/components/common/room/RoomShell";
import { ServerRestartOverlay, type ServerRestartOverlayProps } from "./ServerRestartOverlay";

const SAMPLE_PLAYERS = [
  { id: "p1", name: "房主小布丁" },
  { id: "p2", name: "海豹" },
  { id: "p3", name: "桃子" },
];

const SAMPLE_MESSAGES = [
  {
    id: "m1",
    playerId: "p1",
    playerName: "房主小布丁",
    text: "刚刚系统提示要重启更新，等等看",
    createdAt: 1_700_000_000_000,
    system: false,
  },
  {
    id: "m2",
    playerId: "p2",
    playerName: "海豹",
    text: "好耶，不用重新开房了",
    createdAt: 1_700_000_005_000,
    system: false,
  },
];

function RoomBackdrop() {
  return (
    <RoomShell
      onLeave={() => {}}
      title="周五晚上的卧底局"
      roomId="1234"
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
        <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
          <h2 className="text-xl font-semibold">描述阶段</h2>
          <p className="text-sm text-muted-foreground">第 2 天 · 当前进度已保留</p>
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
    />
  );
}

function LobbyBackdrop() {
  return (
    <div className="flex min-h-dvh flex-col bg-background p-6">
      <div className="mx-auto w-full max-w-4xl space-y-4">
        <div className="flex items-center justify-between border-b pb-4">
          <h1 className="text-2xl font-semibold">游戏大厅</h1>
          <span className="text-sm text-muted-foreground">共 3 个房间</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {["周五晚上的卧底局", "周末猜歌房", "角色问答局"].map((title) => (
            <div key={title} className="rounded-lg border bg-card p-4">
              <div className="font-semibold">{title}</div>
              <p className="mt-1 text-sm text-muted-foreground">等待开局</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function RestartDemo(props: ServerRestartOverlayProps) {
  return (
    <>
      {props.inRoom ? <RoomBackdrop /> : <LobbyBackdrop />}
      <ServerRestartOverlay {...props} />
    </>
  );
}

const meta = {
  title: "公共组件/服务端重启等待",
  component: RestartDemo,
  args: {
    phase: "waiting",
    connected: false,
    inRoom: true,
    onGoHome: fn(),
    onReload: fn(),
  },
  tags: ["overlay"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof RestartDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InRoomWaiting: Story = {
  name: "房内等待重启",
  args: { phase: "waiting", connected: false, inRoom: true },
};

export const InRoomRestoring: Story = {
  name: "正在恢复房间",
  args: { phase: "restoring", connected: true, inRoom: true },
};

export const LobbyWaiting: Story = {
  name: "大厅等待重启",
  args: { phase: "waiting", connected: true, inRoom: false },
};

export const SlowRestartFallback: Story = {
  name: "等待较久兜底",
  args: { phase: "waiting", connected: false, inRoom: true, slowAfterMs: 0 },
};
