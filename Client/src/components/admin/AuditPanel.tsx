import { ScrollText } from "lucide-react";
import {
  AdminFilterSelect,
  AdminLedger,
  AdminLedgerRow,
  AdminPanelHeader,
  Pager,
  QueryState,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { Skeleton } from "@/components/ui/Skeleton";
import { useAdminList } from "@/hooks/UseAdminList";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { AUDIT_ACTION_OPTIONS, auditSentence, type AuditRecord } from "@/lib/AdminAuditSentence";
import { formatClock, formatDay } from "@/lib/AdminFormat";
import { AUDIT_PAGE_SIZE, adminQueries } from "@/lib/AdminQueries";
import { cn } from "@/lib/Utils";

const ACTION_FILTER = [{ value: "", label: "全部操作" }, ...AUDIT_ACTION_OPTIONS];

type Entry = AuditRecord & { id: number };

/** 按北京时间的自然日分组；列表本来就按时间倒序，挨着的同一天归一组。 */
const byDay = (items: Entry[]) => {
  const days: Array<{ day: string; entries: Entry[] }> = [];
  for (const entry of items) {
    const day = formatDay(entry.createdAt);
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
};

const ROW = "grid-cols-[auto_minmax(0,1fr)]";

function EntryRow({ entry }: { entry: Entry }) {
  return (
    <AdminLedgerRow className="min-h-0 items-baseline">
      <time
        dateTime={entry.createdAt}
        className="font-mono text-xs tabular-nums text-muted-foreground"
      >
        {formatClock(entry.createdAt)}
      </time>
      <p className="leading-relaxed text-muted-foreground wrap-anywhere">
        {auditSentence(entry).map((part, index) =>
          typeof part === "string" ? (
            part
          ) : (
            <span key={index} className="font-medium text-foreground">
              {part.name}
            </span>
          )
        )}
      </p>
    </AdminLedgerRow>
  );
}

function AuditSkeleton() {
  return (
    <div className="grid gap-6">
      {[5, 4].map((rows, section) => (
        <div key={section} className="grid gap-2">
          <Skeleton className="h-3.5 w-10" />
          <div className="divide-y divide-border rounded-md border bg-card shadow-2xs">
            {Array.from({ length: rows }, (_, index) => (
              <div key={index} className="flex h-11 items-center gap-4 px-4">
                <Skeleton className="h-3 w-9 shrink-0" />
                <Skeleton className={cn("h-3.5", ["w-3/5", "w-2/5", "w-1/2"][index % 3])} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 操作记录：谁在什么时候动了什么，一条一句话。 */
export function AuditPanel() {
  const [filters, setFilters] = useTabFilters("audit", { action: "" });
  const action = knownOption(ACTION_FILTER, filters.action, "");
  const list = useAdminList({
    query: adminQueries.audit,
    filters: action ? { action } : {},
    limit: AUDIT_PAGE_SIZE,
    fallback: "操作记录没有读出来",
  });
  const { items, query } = list;

  return (
    <div>
      <AdminPanelHeader title="操作记录" count={list.count} query={query}>
        <AdminFilterSelect
          className="w-40"
          label="操作"
          value={action}
          options={ACTION_FILTER}
          onChange={(value) => setFilters({ action: value })}
        />
      </AdminPanelHeader>
      <SwitchingContent query={query}>
        <QueryState
          query={query}
          empty={!items.length}
          emptyIcon={ScrollText}
          emptyText={action ? "没有这类操作的记录" : "还没有操作记录"}
          onClearFilters={action ? () => setFilters({ action: "" }) : undefined}
          skeleton={<AuditSkeleton />}
        />
        <div className="grid gap-6">
          {byDay(items).map(({ day, entries }) => (
            <section key={day}>
              <h3 className="text-sm font-semibold">{day}</h3>
              <AdminLedger label={day} className={cn("mt-2", ROW)}>
                {entries.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} />
                ))}
              </AdminLedger>
            </section>
          ))}
        </div>
      </SwitchingContent>
      <Pager {...list.pager} />
    </div>
  );
}
