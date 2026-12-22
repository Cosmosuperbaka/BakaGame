import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { isCEECount, toCEERecord } from "@/lib/CEEPrivateDuelView";

const metrics = [
  ["total", "统计范围内角色"],
  ["known", "已确认主要归属"],
  ["cameoOnly", "仅客串"],
  ["conflict", "归属冲突"],
  ["unresolved", "未能确认"],
  ["unreviewed", "待审核"],
] as const;

type Metric = (typeof metrics)[number][0];
type Status = "complete" | "incomplete" | "unknown";
interface Coverage {
  readonly catalogVersion: string;
  readonly status: Status;
  readonly counts: Readonly<Record<Metric, number>>;
}

function decode(value: unknown): Coverage | null {
  const row = toCEERecord(value);
  const counts = toCEERecord(row?.counts);
  if (
    !row ||
    !counts ||
    typeof row.catalogVersion !== "string" ||
    !/^[\w.:-]{1,128}$/u.test(row.catalogVersion)
  )
    return null;
  const status = row.status;
  if (status !== "complete" && status !== "incomplete" && status !== "unknown") return null;
  const { total, known, cameoOnly, conflict, unresolved, unreviewed } = counts;
  if (
    !isCEECount(total) ||
    !isCEECount(known) ||
    !isCEECount(cameoOnly) ||
    !isCEECount(conflict) ||
    !isCEECount(unresolved) ||
    !isCEECount(unreviewed) ||
    known + cameoOnly + conflict + unresolved + unreviewed !== total
  )
    return null;
  return {
    catalogVersion: row.catalogVersion,
    status:
      status === "complete"
        ? total === 0
          ? "unknown"
          : known !== total
            ? "incomplete"
            : status
        : status,
    counts: { total, known, cameoOnly, conflict, unresolved, unreviewed },
  };
}

const labels: Record<Status, string> = {
  complete: "固定候选池已覆盖",
  incomplete: "固定候选池覆盖不完整",
  unknown: "覆盖范围未知",
};

/** The owner-only preflight is optional. Never substitute public API data. */
export function CEEPrivateMatchSeriesPreflightCard({ matchId }: { matchId: string }) {
  const [result, setResult] = useState<{ matchId: string; coverage: Coverage | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function fetchCoverage() {
      try {
        const response = await fetch(
          `/api/cee/private-matches/${encodeURIComponent(matchId)}/series-preflight`,
          {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
            credentials: "same-origin",
            cache: "no-store",
          }
        );
        if (controller.signal.aborted || response.status === 404) return;
        const coverage = response.ok ? decode(await response.json()) : null;
        if (!controller.signal.aborted) setResult({ matchId, coverage });
      } catch {
        if (!controller.signal.aborted) setResult({ matchId, coverage: null });
      }
    }
    void fetchCoverage();
    return () => controller.abort();
  }, [matchId]);

  if (!result || result.matchId !== matchId) return null;
  const { coverage } = result;
  return (
    <Card asChild>
      <section aria-label="作品系列预检">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle as="h2">作品系列预检</CardTitle>
            <Badge variant="subtle">{coverage ? labels[coverage.status] : "预检暂不可用"}</Badge>
          </div>
          <CardDescription>只检查本场锁定的系列目录，不代表整个题库的覆盖情况。</CardDescription>
        </CardHeader>
        {coverage ? (
          <CardContent className="space-y-3 text-sm">
            {coverage.status === "unknown" ? (
              <p>未能确认固定候选池的覆盖。下方统计仅供参考，不能据此认定整个题库已审核。</p>
            ) : null}
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {metrics.map(([key, title]) => (
                <div key={key}>
                  <dt className="text-muted-foreground">{title}</dt>
                  <dd className="font-medium tabular-nums">{coverage.counts[key]}</dd>
                </div>
              ))}
            </dl>
            <p className="break-all text-xs text-muted-foreground">
              目录版本：{coverage.catalogVersion}
            </p>
          </CardContent>
        ) : null}
      </section>
    </Card>
  );
}
