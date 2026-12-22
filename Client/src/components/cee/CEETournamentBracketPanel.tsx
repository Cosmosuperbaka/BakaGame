import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { roomPath, type EventView } from "@/lib/CEETournamentEvents";
import type {
  BracketGroup,
  BracketMatch,
  BracketSource,
  BracketStage,
  SeriesLength,
} from "@/lib/CEETournamentBracket";

type Change = (suffix: string, body: Record<string, unknown>) => Promise<boolean>;
const groupNames: Record<BracketGroup, string> = {
  upper: "胜者组",
  lower: "败者组",
  final: "总决赛",
};
const statusNames = {
  pending: "等待晋级",
  ready: "待安排",
  scheduled: "已安排",
  complete: "已结束",
  bye: "轮空晋级",
  skipped: "无需加赛",
} as const;
const nodeName = (m: BracketMatch) =>
  m.group === "final"
    ? m.round === 1
      ? "总决赛"
      : "重置总决赛"
    : groupNames[m.group] + "第 " + m.round + " 轮 · " + (m.index + 1) + " 场";
const sourceName = (s: BracketSource) =>
  "seed" in s ? "种子 " + (s.seed + 1) : s.match + " " + (s.outcome === "winner" ? "胜者" : "败者");
function SeriesSelect({
  label,
  value,
  change,
  disabled,
}: {
  label: string;
  value: SeriesLength;
  change: (n: SeriesLength) => void;
  disabled: boolean;
}) {
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <select
        className="h-9 rounded-md border bg-background px-2"
        value={value}
        disabled={disabled}
        onChange={(e) => change(Number(e.target.value) as SeriesLength)}
      >
        {[1, 3, 5].map((n) => (
          <option key={n} value={n}>
            BO{n}
          </option>
        ))}
      </select>
    </label>
  );
}
function StageSetup({ view, busy, change }: { view: EventView; busy: boolean; change: Change }) {
  const eligible = view.teams.filter((t) =>
    view.applications?.some((a) => a.status === "approved" && a.teamId === t.id)
  );
  const [seeds, setSeeds] = useState(() => view.stage?.seeds ?? eligible.map((t) => t.id));
  const [bestOf, setBestOf] = useState<SeriesLength>(view.stage?.bestOf ?? 3);
  const [finalBestOf, setFinalBestOf] = useState<SeriesLength>(view.stage?.finalBestOf ?? 5);
  const [resetFinal, setResetFinal] = useState(view.stage?.resetFinal ?? true);
  const moving = (id: string, dir: number) =>
    setSeeds((prev) => {
      const i = prev.indexOf(id),
        j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label="赛事阶段设置">
      <div>
        <h3 className="font-semibold">阶段 · 双败淘汰</h3>
        <p className="text-sm text-muted-foreground">
          选择队伍及种子顺序，自动生成胜者组和败者组。首次安排对局后锁定。
        </p>
      </div>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">种子顺序</legend>
        {seeds.map((id, i) => (
          <div key={id} className="flex items-center gap-2 rounded-md border px-2 py-1">
            <span className="w-7 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="flex-1 text-sm">{eligible.find((t) => t.id === id)?.label ?? id}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || i === 0}
              onClick={() => moving(id, -1)}
              aria-label={"上移种子 " + (i + 1)}
            >
              ↑
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || i === seeds.length - 1}
              onClick={() => moving(id, 1)}
              aria-label={"下移种子 " + (i + 1)}
            >
              ↓
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setSeeds((prev) => prev.filter((v) => v !== id))}
            >
              移除
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {eligible
            .filter((t) => !seeds.includes(t.id))
            .map((t) => (
              <Button
                key={t.id}
                variant="outline"
                size="sm"
                disabled={busy || seeds.length >= 32}
                onClick={() => setSeeds((prev) => [...prev, t.id])}
              >
                添加 {t.label}
              </Button>
            ))}
        </div>
        {!eligible.length && (
          <p className="text-sm text-muted-foreground">先在报名与分队中为至少两支队伍批准选手。</p>
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <SeriesSelect label="普通对局 BO" value={bestOf} change={setBestOf} disabled={busy} />
        <SeriesSelect
          label="总决赛 BO"
          value={finalBestOf}
          change={setFinalBestOf}
          disabled={busy}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={resetFinal}
          disabled={busy}
          onChange={(e) => setResetFinal(e.target.checked)}
        />
        败者组冠军赢下总决赛时，再进行一场重置总决赛
      </label>
      <Button
        disabled={
          busy ||
          seeds.length < 2 ||
          seeds.length > 32 ||
          seeds.some((id) => !eligible.some((t) => t.id === id))
        }
        onClick={() =>
          void change("/stage/elimination", { seeds, bestOf, finalBestOf, resetFinal })
        }
      >
        {view.stage ? "重新生成对阵表" : "生成双败对阵表"}
      </Button>
    </section>
  );
}
function MatchCard({
  m,
  view,
  busy,
  onSchedule,
}: {
  m: BracketMatch;
  view: EventView;
  busy: boolean;
  onSchedule: (id: string) => void;
}) {
  return (
    <article
      aria-label={nodeName(m)}
      className="relative w-60 rounded-lg border bg-card p-2 shadow-sm"
    >
      <div className="mb-2 flex items-center justify-between gap-1 text-xs">
        <strong>
          {m.id} · BO{m.bestOf}
        </strong>
        <Badge variant="outline">{statusNames[m.status]}</Badge>
      </div>
      {m.teams.map((team, i) => (
        <div
          key={i}
          className={
            "flex min-h-10 items-center gap-2 rounded px-2 py-1 " +
            (team && team === m.winner ? "bg-emerald-500/15 font-semibold" : "bg-muted/35")
          }
        >
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">
              {team
                ? (view.teams.find((t) => t.id === team)?.label ?? team)
                : m.status === "bye"
                  ? "轮空"
                  : "待定"}
            </div>
            <div className="truncate text-[10px] text-muted-foreground">
              {sourceName(m.sources[i]!)}
            </div>
          </div>
          {m.wins && <span className="font-mono text-lg tabular-nums">{m.wins[i]}</span>}
        </div>
      ))}
      {m.matchId ? (
        <Button asChild size="sm" variant="outline" className="mt-2 w-full">
          <Link to={roomPath(m.matchId, view.role === "owner" ? "owner" : "player", view.eventId)}>
            {view.role === "owner" ? "管理对局" : "进入对局"}
          </Link>
        </Button>
      ) : m.status === "ready" && view.role === "owner" ? (
        <Button size="sm" className="mt-2 w-full" disabled={busy} onClick={() => onSchedule(m.id)}>
          安排对局
        </Button>
      ) : null}
    </article>
  );
}
function bracketEdges(container: HTMLDivElement, matches: BracketMatch[]) {
  const base = container.getBoundingClientRect();
  const boxes = new Map(
    [...container.querySelectorAll<HTMLElement>("[data-bracket-match]")].map((el) => [
      el.dataset.bracketMatch,
      el.getBoundingClientRect(),
    ])
  );
  return matches.flatMap((target) =>
    target.sources.flatMap((source, i) => {
      if (!("match" in source)) return [];
      const a = boxes.get(source.match),
        b = boxes.get(target.id);
      if (!a || !b) return [];
      const x1 = a.right - base.left,
        y1 = a.top + a.height / 2 - base.top,
        x2 = b.left - base.left,
        y2 = b.top + 28 + (i + 0.5) * 32 - base.top,
        mid = (x1 + x2) / 2;
      return [
        {
          id: source.match + "-" + target.id + "-" + i,
          d: `M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`,
        },
      ];
    })
  );
}
function useBracketLines(matches: BracketMatch[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ id: string; d: string }[]>([]);
  const graph = JSON.stringify(matches.map(({ id, sources }) => ({ id, sources })));
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const nodes = JSON.parse(graph) as BracketMatch[];
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = bracketEdges(container, nodes);
        setLines((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next
        );
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    for (const card of container.querySelectorAll("[data-bracket-match]")) observer.observe(card);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [graph]);
  return { ref, lines };
}
function BracketLane({
  group,
  stage,
  view,
  busy,
  onSchedule,
}: {
  group: BracketGroup;
  stage: BracketStage;
  view: EventView;
  busy: boolean;
  onSchedule: (id: string) => void;
}) {
  const matches = stage.matches.filter((m) => m.group === group);
  const { ref, lines } = useBracketLines(matches);
  if (!matches.length) return null;
  const rounds = [...new Set(matches.map((m) => m.round))];
  return (
    <section aria-label={groupNames[group]} className="rounded-lg border bg-muted/15 p-3">
      <h3 className="mb-3 font-semibold">{groupNames[group]}</h3>
      <div className="overflow-x-auto pb-2">
        <div ref={ref} className="relative flex w-max gap-7">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
          >
            {lines.map((line) => (
              <path key={line.id} d={line.d} className="text-muted-foreground/60" />
            ))}
          </svg>
          {rounds.map((round) => (
            <div key={round} className="flex w-60 flex-col gap-3">
              <h4 className="text-center text-sm font-medium text-muted-foreground">
                {group === "final" ? (round === 1 ? "冠军赛" : "重置赛") : "第 " + round + " 轮"}
              </h4>
              <div className="flex flex-1 flex-col justify-around gap-3">
                {matches
                  .filter((m) => m.round === round)
                  .map((m) => (
                    <div key={m.id} data-bracket-match={m.id} className="relative">
                      <MatchCard m={m} view={view} busy={busy} onSchedule={onSchedule} />
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
export function CEETournamentBracketPanel({
  view,
  busy,
  change,
  onSchedule,
}: {
  view: EventView;
  busy: boolean;
  change: Change;
  onSchedule: (id: string) => void;
}) {
  if (view.role === "applicant" || (!view.stage && view.role !== "owner")) return null;
  const stage = view.stage,
    locked = stage?.matches.some((m) => m.status === "scheduled" || m.status === "complete");
  return (
    <Card>
      <CardHeader>
        <CardTitle>赛事阶段与对阵表</CardTitle>
        <CardDescription>
          赛果由已结算的正式比赛房间自动读取，胜者与败者按阶段规则晋级。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {view.role === "owner" && !locked && (
          <details open={!stage} className="space-y-3">
            <summary className="cursor-pointer text-sm font-medium">
              {stage ? "调整阶段设置" : "配置赛制与种子"}
            </summary>
            <StageSetup key={view.revision} view={view} busy={busy} change={change} />
          </details>
        )}
        {stage && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="outline">双败淘汰 · {stage.seeds.length} 队</Badge>
              {stage.champion && (
                <p role="status" className="font-semibold">
                  冠军：{view.teams.find((t) => t.id === stage.champion)?.label}
                </p>
              )}
            </div>
            {(["upper", "lower", "final"] as const).map((group) => (
              <BracketLane
                key={group}
                group={group}
                stage={stage}
                view={view}
                busy={busy}
                onSchedule={onSchedule}
              />
            ))}
            <p className="text-xs text-muted-foreground">
              已安排对局的赛果每隔数秒同步；败者组参赛者再次落败即淘汰。
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
