import { Bot, Crown, DoorOpen, Eye, Lock, UserMinus, type LucideIcon } from "lucide-react";
import type { AdminRoom } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { Hint } from "@/components/ui/Tooltip";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import {
  AdminPanelHeader,
  AdminSegmentedFilter,
  QueryState,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { roomPhaseLabel } from "@/components/admin/AdminPhases";
import { useAdminQuery } from "@/hooks/UseAdminQuery";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { apiErrorMessage } from "@/lib/Api";
import { GAME_FILTER, formatAgo, formatDateTime } from "@/lib/AdminFormat";
import { GAME_LABELS } from "@/lib/GameLabels";
import { adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";
import { cn } from "@/lib/Utils";

type RoomPlayer = AdminRoom["players"][number];
type Pending =
  { kind: "close"; room: AdminRoom } | { kind: "kick"; room: AdminRoom; player: RoomPlayer };

/** 移出过的人还留在名单里，但不算房里的人。 */
const seatedIn = (room: AdminRoom) =>
  room.players.filter((player) => player.membership !== "kicked");

/** 「猜歌阶段，第 17 轮」；还没开打的只写「等待中」。 */
const progressOf = (room: AdminRoom) => {
  const phase = roomPhaseLabel(room.game, room.phase);
  if (!room.roundNumber) return phase;
  return room.phase === "waiting"
    ? `${phase}，已打 ${room.roundNumber} 轮`
    : `${phase}，第 ${room.roundNumber} 轮`;
};

/** 「12 人，2 人掉线」。 */
const headcountOf = (room: AdminRoom) => {
  const seated = seatedIn(room);
  if (!seated.length) return "没有人";
  const offline = seated.filter((player) => !player.online).length;
  return offline ? `${seated.length} 人，${offline} 人掉线` : `${seated.length} 人`;
};

const describePending = (pending: Pending) => {
  const { room } = pending;
  if (pending.kind === "kick") return `「${pending.player.name}」会马上离开「${room.name}」。`;
  const seated = seatedIn(room).length;
  return `关掉${GAME_LABELS[room.game]}房间「${room.name}」（${room.roomId}）。${
    seated ? `房里的 ${seated} 人会马上退出，并收到房间已关闭的提示。` : "房里现在没有人。"
  }`;
};

function SeatMark({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <Hint label={label}>
      <span role="img" aria-label={label} className="shrink-0">
        <Icon aria-hidden="true" className="size-3.5" />
      </span>
    </Hint>
  );
}

/** 一名玩家：身份用图标，掉线的退成虚线框，移出过的划掉。 */
function Seat({ player, onKick }: { player: RoomPlayer; onKick: () => void }) {
  const kicked = player.membership === "kicked";
  const away = kicked || !player.online;
  return (
    <li
      className={cn(
        "flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md border pl-2.5 text-sm md:h-7",
        away
          ? "border-dashed text-muted-foreground"
          : "border-transparent bg-foreground/6 text-foreground",
        kicked && "pr-2.5"
      )}
    >
      {player.host ? <SeatMark icon={Crown} label="房主" /> : null}
      {player.membership === "spectator" ? <SeatMark icon={Eye} label="旁观" /> : null}
      {player.bot ? <SeatMark icon={Bot} label="机器人" /> : null}
      <Hint label={player.name}>
        <span className={cn("max-w-52 truncate", kicked && "line-through")}>{player.name}</span>
      </Hint>
      {away ? <span className="sr-only">{kicked ? "已移出" : "掉线"}</span> : null}
      {kicked ? null : (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive md:size-7 [&_svg]:size-3"
          aria-label={`移出 ${player.name}`}
          onClick={onKick}
        >
          <UserMinus />
        </Button>
      )}
    </li>
  );
}

function RoomCard({
  room,
  onClose,
  onKick,
}: {
  room: AdminRoom;
  onClose: () => void;
  onKick: (player: RoomPlayer) => void;
}) {
  return (
    // min-w-0：卡片是网格项，长房名或长昵称不折行时会按内容撑宽整列，手机上把页面撑出右缘。
    <li className="min-w-0 rounded-md border bg-card px-4 pb-4 pt-3 shadow-2xs">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {/* 房名是关房确认里核对对象的依据，折行完整显示，不截断。不用标题缺省的均衡换行：长房名在窄屏会多折一行。 */}
          <h3 className="min-w-0 text-pretty break-words font-semibold leading-snug max-md:text-sm">
            {room.name}
          </h3>
          {room.hasPassword ? <SeatMark icon={Lock} label="有密码" /> : null}
          {room.visibility === "private" ? (
            <Badge variant="subtle" size="xs">
              私密
            </Badge>
          ) : null}
          {room.hidden ? (
            <Badge variant="subtle" size="xs">
              不在大厅
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-mr-2 shrink-0 px-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          onClick={onClose}
        >
          关闭房间
        </Button>
      </div>
      <p className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground max-md:mt-1.5">
        <span>{GAME_LABELS[room.game]}</span>
        <span className="font-mono">{room.roomId}</span>
        <span>{progressOf(room)}</span>
        <span>{headcountOf(room)}</span>
        <Hint label={formatDateTime(room.lastActiveAt)}>
          <span>{formatAgo(room.lastActiveAt)}活跃</span>
        </Hint>
      </p>
      {room.players.length ? (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={`${room.name} 的玩家`}>
          {room.players.map((player) => (
            <Seat key={player.id} player={player} onKick={() => onKick(player)} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** 占位房间的人数，错落一点，不像三张一样的卡。 */
const SKELETON_SEATS = [9, 4, 6];

function RoomsSkeleton() {
  return (
    <div className="grid gap-3">
      {SKELETON_SEATS.map((seats) => (
        <div key={seats} className="rounded-md border bg-card p-4 shadow-2xs">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="mt-3 h-3 w-3/5" />
          <div className="mt-4 flex flex-wrap gap-1.5">
            {Array.from({ length: seats }, (_, index) => (
              <Skeleton key={index} className="h-8 w-28 md:h-7" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 房间：现在开着哪些、谁在里面；可以关掉一间，或把谁移出去。 */
export function RoomsPanel() {
  const [filters, setFilters] = useTabFilters("rooms", { game: "" });
  const game = knownOption(GAME_FILTER, filters.game, "");
  const dialog = usePanelDialog<Pending>();
  const pending = dialog.value;
  const rooms = useAdminQuery(adminQueries.rooms(game), "房间列表没有读出来");
  const list = rooms.data ?? [];

  const confirm = async () => {
    if (!pending) return null;
    const { game: kind, roomId } = pending.room;
    try {
      if (pending.kind === "close") await adminWrites.closeRoom({ game: kind, roomId });
      else await adminWrites.kickPlayer({ game: kind, roomId, playerId: pending.player.id });
      return null;
    } catch (cause) {
      return apiErrorMessage(cause, "操作失败，请稍后重试");
    }
  };

  return (
    <div>
      <AdminPanelHeader title="房间" count={rooms.data ? list.length : null} query={rooms}>
        <AdminSegmentedFilter
          label="游戏"
          value={game}
          options={GAME_FILTER}
          onChange={(value) => setFilters({ game: value })}
        />
      </AdminPanelHeader>
      <SwitchingContent query={rooms}>
        <QueryState
          query={rooms}
          empty={!list.length}
          emptyIcon={DoorOpen}
          emptyText={
            game === "cee"
              ? "现在没有增强房。原版房开在别人的服务器上，这里看不到"
              : game
                ? `现在没有${GAME_LABELS[game]}的房间`
                : "现在没有开着的房间"
          }
          onClearFilters={game ? () => setFilters({ game: "" }) : undefined}
          skeleton={<RoomsSkeleton />}
        />
        {list.length ? (
          <ul className="grid gap-3" aria-label="房间">
            {list.map((room) => (
              <RoomCard
                key={`${room.game}:${room.roomId}`}
                room={room}
                onClose={() => dialog.show({ kind: "close", room })}
                onKick={(player) => dialog.show({ kind: "kick", room, player })}
              />
            ))}
          </ul>
        ) : null}
      </SwitchingContent>
      <ConfirmDialog
        key={dialog.key}
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) dialog.close();
        }}
        title={pending?.kind === "kick" ? "移出玩家" : "关闭房间"}
        description={pending ? describePending(pending) : ""}
        confirmLabel={pending?.kind === "kick" ? "移出" : "关闭房间"}
        onConfirm={confirm}
      />
    </div>
  );
}
