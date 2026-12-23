import { useState } from "react";
import { Swords } from "lucide-react";
import type { GameRecordItem } from "@bakagame/shared";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminLedgerSkeleton,
  AdminPanelHeader,
  AdminSearchField,
  AdminSegmentedFilter,
  Pager,
  QueryState,
  RowButton,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { GameRecordDialog } from "@/components/admin/GameRecordDialog";
import { useAdminList, useDebouncedValue } from "@/hooks/UseAdminList";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { GAME_FILTER, formatDuration, formatMoment } from "@/lib/AdminFormat";
import { GAME_LABELS } from "@/lib/GameLabels";
import { ADMIN_PAGE_SIZE, adminQueries } from "@/lib/AdminQueries";

/** 一行里点名的人数，其余只报总数。 */
const NAMED = 3;

/** 「小布丁、Kotone 等 12 人」：得分高的在前；名字太长时截名字，不截人数。 */
function Attendance({ players }: { players: GameRecordItem["players"] }) {
  const named = [...players].sort((a, b) => b.score - a.score).slice(0, NAMED);
  return (
    <span className="flex min-w-0 text-xs text-muted-foreground md:text-sm">
      <span className="truncate">{named.map((player) => player.name).join("、")}</span>
      {players.length > NAMED ? (
        <span className="shrink-0 whitespace-pre"> 等 {players.length} 人</span>
      ) : null}
    </span>
  );
}

function GameRow({ item, onOpen }: { item: GameRecordItem; onOpen: () => void }) {
  return (
    <AdminLedgerRow>
      <RowButton onClick={onOpen} className="flex items-baseline gap-2 md:gap-3">
        <span className="shrink-0 md:w-16">{GAME_LABELS[item.game]}</span>
        <span className="truncate font-mono text-xs font-normal text-muted-foreground md:text-sm">
          {item.roomId}
        </span>
      </RowButton>
      <Attendance players={item.players} />
      <span className="text-right text-xs tabular-nums text-muted-foreground">
        {item.roundCount} 回合
      </span>
      {/* 窄屏放不下时长，点开的第一行就有。 */}
      <span className="text-right text-xs tabular-nums text-muted-foreground max-md:hidden">
        {formatDuration(item.startedAt, item.endedAt)}
      </span>
      <span className="text-right text-xs tabular-nums text-muted-foreground max-md:col-start-2 max-md:row-start-1">
        {formatMoment(item.endedAt)}
      </span>
    </AdminLedgerRow>
  );
}

/** 对局：一个房间从创建到关闭是一局，点开看笔录。 */
export function GamesPanel() {
  const [filters, setFilters] = useTabFilters("games", { game: "" });
  const game = knownOption(GAME_FILTER, filters.game, "");
  const [roomId, setRoomId] = useState("");
  const dialog = usePanelDialog<string>();
  // 房号是精确匹配，停止输入后再查：输入过程中的中间串不会各发一次请求。
  const room = useDebouncedValue(roomId.trim());
  const list = useAdminList({
    query: adminQueries.games,
    filters: {
      ...(game ? { game } : {}),
      ...(room ? { roomId: room } : {}),
    },
    limit: ADMIN_PAGE_SIZE,
    fallback: "对局记录没有读出来",
  });
  const { items, query } = list;
  const clearFilters = () => {
    setRoomId("");
    setFilters({ game: "" });
  };

  return (
    <div>
      <AdminPanelHeader title="对局" count={list.count} query={query}>
        <AdminSegmentedFilter
          label="游戏"
          value={game}
          options={GAME_FILTER}
          onChange={(value) => setFilters({ game: value })}
        />
        <AdminSearchField
          label="房号"
          placeholder="完整房号"
          value={roomId}
          onChange={setRoomId}
          maxLength={32}
        />
      </AdminPanelHeader>
      <SwitchingContent query={query}>
        <QueryState
          query={query}
          empty={!items.length}
          emptyIcon={Swords}
          emptyText={game || room ? "没有符合条件的对局" : "还没有打完的对局"}
          onClearFilters={game || room ? clearFilters : undefined}
          skeleton={<AdminLedgerSkeleton rows={8} />}
        />
        {items.length ? (
          <AdminLedger
            label="对局"
            columns="minmax(0,1fr) minmax(0,1.4fr) auto auto auto"
            className="md:gap-x-6"
          >
            {items.map((item) => (
              <GameRow key={item.id} item={item} onOpen={() => dialog.show(item.id)} />
            ))}
          </AdminLedger>
        ) : null}
      </SwitchingContent>
      <Pager {...list.pager} />
      <GameRecordDialog key={dialog.key} id={dialog.value} onClose={dialog.close} />
    </div>
  );
}
