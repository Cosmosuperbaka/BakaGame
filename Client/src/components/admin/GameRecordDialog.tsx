import { useMemo } from "react";
import { AdminDetailDialog, QueryState } from "@/components/admin/AdminParts";
import { RecordRounds } from "@/components/admin/gameRecord/RecordRounds";
import { RecordStandings } from "@/components/admin/gameRecord/RecordStandings";
import { Skeleton } from "@/components/ui/Skeleton";
import { useAdminQuery } from "@/hooks/UseAdminQuery";
import { useLastValue } from "@/hooks/UseLastValue";
import { formatMoment, formatSpan } from "@/lib/AdminFormat";
import { GAME_LABELS } from "@/lib/GameLabels";
import { readGameRecord, type GameRecordView } from "@/lib/AdminGameRecord";
import { adminQueries } from "@/lib/AdminQueries";
import { cn } from "@/lib/Utils";

/** 「今天 10:00 开始，打了 2 回合，用时 24 分 40 秒」；读不出来的那一段不写。 */
const introOf = ({ startedAt, roundCount, duration }: GameRecordView) =>
  [
    startedAt === null ? null : `${formatMoment(startedAt)} 开始`,
    `打了 ${roundCount} 回合`,
    duration === null ? null : `用时 ${formatSpan(duration)}`,
  ]
    .filter(Boolean)
    .join("，");

/** 与笔录同布局的占位：几行名次、几行回合。 */
function RecordSkeleton() {
  return (
    <div className="grid gap-6">
      <div className="grid gap-3.5 pt-1">
        {["w-3/5", "w-2/5", "w-1/2"].map((width) => (
          <Skeleton key={width} className={cn("h-3.5", width)} />
        ))}
      </div>
      <div className="divide-y divide-border rounded-md border bg-card shadow-2xs">
        {["w-2/5", "w-1/2", "w-1/3", "w-2/5"].map((width, index) => (
          <div key={index} className="grid gap-2 px-4 py-3.5">
            <Skeleton className={cn("h-3.5", width)} />
            <Skeleton className="h-3 w-3/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

function RecordDialog({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const query = useAdminQuery(adminQueries.game(id), "这一局没有读出来");
  const { data } = query;
  const record = useMemo(() => (data ? readGameRecord(data) : null), [data]);
  return (
    <AdminDetailDialog
      open={open}
      onClose={onClose}
      contentClassName="sm:max-w-3xl"
      titleClassName="leading-snug break-words"
      title={
        record ? (
          <>
            {GAME_LABELS[record.game]}{" "}
            <span className="font-mono text-base font-normal text-muted-foreground">
              {record.roomId}
            </span>
          </>
        ) : (
          "对局"
        )
      }
      description={record ? introOf(record) : query.error ? "读取失败" : "正在读取这一局"}
    >
      {record ? (
        <div className="grid gap-6 pt-1">
          <RecordStandings standings={record.standings} />
          <RecordRounds rounds={record.rounds} />
          {record.gaps.length ? (
            <p className="text-xs text-muted-foreground">{record.gaps.join("，")}</p>
          ) : null}
        </div>
      ) : (
        <QueryState query={query} skeleton={<RecordSkeleton />} />
      )}
    </AdminDetailDialog>
  );
}

/**
 * 一局的「对局笔录」弹窗，只要对局编号，详情自己取。`id` 为空就是关着。
 * 用在保活面板里时，`usePanelDialog` 给的 `key` 要交给它。
 */
export function GameRecordDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const shown = useLastValue(id);
  if (shown === null) return null;
  return <RecordDialog key={shown} id={shown} open={id !== null} onClose={onClose} />;
}
