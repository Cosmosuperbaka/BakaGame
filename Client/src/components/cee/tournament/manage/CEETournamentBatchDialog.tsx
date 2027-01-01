import { useState } from "react";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import type { OriginPoint } from "@/lib/motion/Origin";
import { canArrangeNode, nodeDraft, OPEN_CREW, PLAN_NOTICE } from "@/lib/tournament/Arrange";
import { locateMatch } from "@/lib/tournament/Locate";
import type { ProgramRow } from "@/lib/tournament/Program";
import { applyRules, paceText } from "@/lib/tournament/Rules";
import { batchWindows, nextStart, windowProblem } from "@/lib/tournament/Schedule";
import { formatTournamentTime } from "@/lib/tournament/Time";
import { useCEEStore } from "@/stores/UseCEEStore";
import { serverNow } from "@/stores/UseServerClock";
import { CEETournamentCrewFields } from "./CEETournamentCrewFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";
import { CEETournamentTimeField } from "../CEETournamentTimeField";

const USUAL = { everyMinutes: 60, lastMinutes: 180 };
const MAX_MINUTES = 7 * 24 * 60;

function BatchForm({
  rows,
  onClose,
  onDone,
}: {
  rows: readonly ProgramRow[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { view } = useCEETournamentScope();
  const form = useCEETournamentForm(() => {
    onDone();
    onClose();
  });
  const [now] = useState(serverNow);
  const [plan, setPlan] = useState(() => ({
    startAt: nextStart(now, view.info.startAt),
    ...USUAL,
  }));
  const [crew, setCrew] = useState(OPEN_CREW);
  const windows = batchWindows(rows.length, plan);
  const places = rows.map(({ nodeId }) => locateMatch(view, { nodeId, matchId: null }));
  // 各阶段的规则可能不同，说法一样的只写一次。
  const paces = new Map<string, Set<string>>();
  for (const { stage } of places.flatMap((place) => place ?? [])) {
    if (!stage) continue;
    const pace = paceText(applyRules(view.rules, stage.rules));
    paces.set(pace, (paces.get(pace) ?? new Set()).add(stage.name));
  }
  const matches = places.flatMap((found, index) => {
    return found?.node && found.stage && !found.match && canArrangeNode(found.node, view.locked)
      ? [{ match: nodeDraft(found.node, found.stage, windows[index]!), crew }]
      : [];
  });
  // 其他管理员可能已排完所选场次。自己的安排也可能先收到赛况、后收到回执。
  if (!matches.length || matches.length !== rows.length)
    return (
      <>
        <DialogHeader>
          <DialogTitle>{form.busy ? "正在安排对局" : "所选场次已变化"}</DialogTitle>
          <DialogDescription>
            {form.busy
              ? "正在等待安排结果。"
              : (form.error ?? "请返回列表，重新选择待安排的场次。")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button loading={form.busy} onClick={onClose}>
            返回列表
          </Button>
        </DialogFooter>
      </>
    );
  const submit = async () => {
    const done = await form.submit("cee.tournament.matchCreate", {
      tournamentId: view.id,
      matches,
    });
    if (done) useCEEStore.getState().showToast(`排好了 ${matches.length} 场`, "success");
  };
  const problem = windows.map((window) => windowProblem(window, now)).find(Boolean) ?? null;
  return (
    <CEETournamentStepFrame
      title={`一起安排 ${rows.length} 场`}
      description={
        rows.some(({ matchup }) => matchup.status !== "ready")
          ? `名单未定的场次先预排。${PLAN_NOTICE}`
          : "依次开打，排好后每一场还能单独改。"
      }
      problem={problem}
      error={form.error}
      busy={form.busy}
      submitLabel={`安排这 ${rows.length} 场`}
      onBack={null}
      onSubmit={submit}
    >
      <CEETournamentTimeField
        label="第一场开打"
        value={plan.startAt}
        onChange={(startAt) => setPlan({ ...plan, startAt })}
      />
      <SettingStepper
        label="每场隔多久"
        description="设成 0 就是同时开打。"
        unit="分钟"
        value={plan.everyMinutes}
        minimum={0}
        maximum={MAX_MINUTES}
        step={15}
        onChange={(everyMinutes) => setPlan({ ...plan, everyMinutes })}
      />
      <SettingStepper
        label="每场最多打多久"
        description="过了这么久还没打完，就要由你延长或裁定。"
        unit="分钟"
        value={plan.lastMinutes}
        minimum={5}
        maximum={MAX_MINUTES}
        step={15}
        onChange={(lastMinutes) => setPlan({ ...plan, lastMinutes })}
      />
      <div className="space-y-0.5 text-xs leading-relaxed text-muted-foreground tabular-nums">
        {[...paces].map(([pace, stages]) => (
          <p key={pace}>
            {paces.size > 1 ? `${[...stages].join("、")}：` : "照现在的规则，"}
            {pace}。
          </p>
        ))}
      </div>
      <ol className="scrollbar-hidden cee-short-list divide-y overflow-y-auto rounded-md border text-sm">
        {rows.map(({ key, title, matchup }, index) => (
          <li key={key} className="flex items-baseline gap-3 px-3 py-1.5">
            <span className="w-24 shrink-0 font-ui text-xs tabular-nums">
              {formatTournamentTime(windows[index]!.startAt, now)}
            </span>
            <span className="min-w-0 flex-1">
              {matchup.status !== "ready" ? (
                <span className="mr-2 text-muted-foreground">预排</span>
              ) : null}
              {matchup.rows.map(({ name }) => name).join(matchup.rows.length > 2 ? "、" : " 对 ")}
            </span>
            <span className="hidden max-w-36 shrink-0 truncate text-xs text-muted-foreground sm:block">
              {title}
            </span>
          </li>
        ))}
      </ol>
      <CEETournamentCrewFields staff={view.staff} crew={crew} onChange={setCrew} />
    </CEETournamentStepFrame>
  );
}

/** 勾上的几场一次排好。 */
export function CEETournamentBatchDialog({
  open,
  origin,
  rows,
  onClose,
  onDone,
}: {
  open: boolean;
  origin: OriginPoint | null;
  rows: readonly ProgramRow[];
  onClose: () => void;
  /** 排好了，勾选可以清掉。 */
  onDone: () => void;
}) {
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent framed>
        <BatchForm rows={rows} onClose={onClose} onDone={onDone} />
      </DialogContent>
    </Dialog>
  );
}
