import { useState, type MouseEvent } from "react";
import type { CEETournamentStageView } from "@bakagame/shared";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useCEETournamentConfirm, useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { drawPlans, type DrawPlan } from "@/lib/tournament/Draws";
import { drawTitle } from "@/lib/tournament/Labels";
import { nextStart } from "@/lib/tournament/Schedule";
import { formatMatchTime } from "@/lib/tournament/Time";
import { useCEEStore } from "@/stores/UseCEEStore";
import { serverNow } from "@/stores/UseServerClock";
import { CEETournamentChoiceCards } from "../manage/CEETournamentChoiceCards";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";
import { CEETournamentTimeField } from "../CEETournamentTimeField";
import { CEETournamentVoidButton } from "./CEETournamentVoidButton";

const REVEALS = [
  { value: "manual", title: "在场揭晓", note: "到点后由主办方一签一签翻开。" },
  { value: "auto", title: "无人值守", note: "到点自动开始，每几秒翻开一签。" },
] as const;

function PlanForm({
  entry: { round, plan },
  stage,
  onClose,
}: {
  entry: DrawPlan;
  stage: CEETournamentStageView;
  onClose: () => void;
}) {
  const { view } = useCEETournamentScope();
  const form = useCEETournamentForm(onClose);
  const [now] = useState(serverNow);
  const [at, setAt] = useState(() => plan?.at ?? nextStart(now, 0));
  const [reveal, setReveal] = useState<"manual" | "auto">(
    plan?.reveal === "auto" ? "auto" : "manual"
  );
  const submit = async () => {
    const done = await form.submit("cee.tournament.drawPlan", {
      tournamentId: view.id,
      stageId: stage.id,
      round,
      live: { at, reveal },
    });
    if (done) useCEEStore.getState().showToast("抽签约好了", "success");
  };
  return (
    <CEETournamentStepFrame
      title={`${plan ? "改" : "约"}${drawTitle(round, stage)}`}
      description="所有人都能在对阵图上看抽签，抽出来就不能重抽。"
      problem={at <= now ? "时间要晚于现在" : null}
      error={form.error}
      busy={form.busy}
      submitLabel={plan ? "保存" : "约好"}
      onBack={null}
      onSubmit={submit}
    >
      <CEETournamentTimeField label="抽签时间" value={at} onChange={setAt} />
      <CEETournamentChoiceCards
        label="怎么揭晓"
        value={reveal}
        options={REVEALS}
        onChange={setReveal}
      />
    </CEETournamentStepFrame>
  );
}

function planText({ ready, plan }: DrawPlan): string {
  if (plan)
    return `${formatMatchTime(plan.at!)}，${plan.reveal === "auto" ? "到点自动揭晓" : "在场揭晓"}`;
  return ready ? "人齐了，可以抽" : "等人齐了才能抽，可以先约时间";
}

/** 主办方安排这个阶段还没抽的各轮：约个时间直播，或者当场抽好直接公布。 */
export function CEETournamentDrawPlans({ stage }: { stage: CEETournamentStageView }) {
  const { view, self } = useCEETournamentScope();
  const { run, isPending } = useCEETournamentAction();
  const confirm = useCEETournamentConfirm();
  const { origin, capture } = useOriginTracker();
  const [dialog, setDialog] = useState<{ kind: "plan" | "now"; entry: DrawPlan } | null>(null);
  // 关掉时内容留到退场播完。
  const [shown, setShown] = useState(dialog);
  if (dialog && dialog !== shown) setShown(dialog);
  const plans = drawPlans(stage);
  // 抽出来的不能重抽，只有站点管理员还能整轮作废。
  const drawn = self?.admin ? stage.draws.filter(({ status }) => status !== "scheduled") : [];
  if (!plans.length && !drawn.length) return null;
  const target = (round: string) => ({ tournamentId: view.id, stageId: stage.id, round });
  const open = (kind: "plan" | "now", entry: DrawPlan) => (event: MouseEvent) => {
    capture(event);
    setDialog({ kind, entry });
  };
  const close = () => setDialog(null);
  return (
    <section aria-label="安排抽签" className="font-ui">
      <ul className="rounded-md border border-dashed px-4">
        {plans.map((entry) => {
          const { round, ready, plan } = entry;
          return (
            <li
              key={round}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b py-2.5 last:border-b-0"
            >
              <span className="text-sm font-semibold">{drawTitle(round, stage)}</span>
              <span className="text-sm text-muted-foreground tabular-nums">{planText(entry)}</span>
              <span className="ml-auto flex flex-wrap justify-end gap-2">
                {ready ? (
                  <Button variant="ghost" size="sm" onClick={open("now", entry)}>
                    不直播，直接抽
                  </Button>
                ) : null}
                {plan ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={isPending(round)}
                    onClick={() =>
                      void run(
                        "cee.tournament.drawPlan",
                        { ...target(round), live: null },
                        { key: round }
                      )
                    }
                  >
                    取消约定
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" onClick={open("plan", entry)}>
                  {plan ? "改时间" : "约直播抽签"}
                </Button>
              </span>
            </li>
          );
        })}
        {drawn.map(({ round, status }) => (
          <li
            key={round}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b py-2.5 last:border-b-0"
          >
            <span className="text-sm font-semibold">{drawTitle(round, stage)}</span>
            <span className="text-sm text-muted-foreground">
              {status === "done" ? "已经抽好" : "正在抽"}
            </span>
            <span className="ml-auto flex flex-wrap justify-end gap-2">
              <CEETournamentVoidButton
                stageId={stage.id}
                round={round}
                title={drawTitle(round, stage)}
              />
            </span>
          </li>
        ))}
      </ul>
      <Dialog
        open={dialog?.kind === "plan"}
        origin={origin}
        onOpenChange={(next) => next || close()}
      >
        <DialogContent framed>
          {shown ? <PlanForm entry={shown.entry} stage={stage} onClose={close} /> : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={dialog?.kind === "now"}
        origin={origin}
        onOpenChange={(next) => next || close()}
        title={shown ? `现在就${drawTitle(shown.entry.round, stage)}？` : ""}
        description="结果马上公布给所有人，不能重抽。想让大家看着揭晓，可以约个时间直播抽签。"
        cancelLabel="先不抽"
        confirmLabel="直接抽"
        onConfirm={() =>
          shown ? confirm("cee.tournament.drawNow", target(shown.entry.round)) : undefined
        }
      />
    </section>
  );
}
