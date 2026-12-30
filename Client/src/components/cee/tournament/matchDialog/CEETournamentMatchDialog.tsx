import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FormAlert } from "@/components/account/FormAlert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { phaseSwap } from "@/lib/motion/Choreography";
import type { OriginPoint } from "@/lib/motion/Origin";
import type { MatchAction } from "@/lib/tournament/Arrange";
import { locateMatch, type MatchPlace } from "@/lib/tournament/Locate";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentArrangeStep } from "./CEETournamentArrangeStep";
import { CEETournamentAwardStep } from "./CEETournamentAwardStep";
import { CEETournamentCrewStep } from "./CEETournamentCrewStep";
import { CEETournamentExtendStep } from "./CEETournamentExtendStep";
import { CEETournamentMatchDetail } from "./CEETournamentMatchDetail";
import { CEETournamentSubstituteStep } from "./CEETournamentSubstituteStep";
import { CEETournamentForceDialog } from "../CEETournamentForceDialog";
import { useCEETournamentScope, type TournamentMatchTarget } from "../CEETournamentScope";

type Step = Exclude<MatchAction, "remove">;
const STEPS = {
  arrange: CEETournamentArrangeStep,
  substitute: CEETournamentSubstituteStep,
  crew: CEETournamentCrewStep,
  extend: CEETournamentExtendStep,
  award: CEETournamentAwardStep,
} satisfies Record<Step, unknown>;

/** 换到另一步时，按过的按钮已经不在了：焦点落到新的这一步上，读屏从它的标题接着读。 */
function StepBody({ focus, children }: { focus: boolean; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) body.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <div ref={body} tabIndex={-1} className="flex min-h-0 flex-col gap-4 outline-none">
      {children}
    </div>
  );
}

/** 详情与各项管理操作是同一个弹窗里的几步，做完或返回都回到详情。 */
function MatchSteps({
  target,
  found,
  onClose,
}: {
  target: TournamentMatchTarget;
  found: MatchPlace;
  onClose: () => void;
}) {
  const { view, self } = useCEETournamentScope();
  const { origin, capture } = useOriginTracker();
  const [step, setStep] = useState<Step | null>(null);
  const [moved, setMoved] = useState(false);
  const [removing, setRemoving] = useState(false);
  const removal = useCEETournamentForm(() => {
    useCEEStore.getState().showToast("已删除", "success");
    onClose();
  });
  const { match, node, stage, title } = found;
  const manage = self?.manage ?? false;
  if (manage && view.locked && node?.status === "ready" && !match)
    return <CEETournamentArrangeStep {...found} onBack={null} onDone={onClose} />;
  const remove = async (force?: true) => {
    if (!match) return;
    await removal.submit("cee.tournament.matchRemove", {
      tournamentId: view.id,
      matchId: match.id,
      force,
    });
  };
  const refund = "押了这一场的会全部退回。";
  const act = (action: MatchAction, event: { currentTarget: EventTarget | null }) => {
    if (action === "remove") {
      capture(event);
      removal.reset();
      // 开过题的只有站点管理员能删，服务端会先列出跟着作废的再问一次，这里不必先问。
      if (match?.begun) void remove();
      else setRemoving(true);
      return;
    }
    setMoved(true);
    setStep(action);
  };
  const Form = step && STEPS[step];
  const back = () => setStep(null);
  return (
    <>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={step ?? "detail"}
          variants={phaseSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="flex min-h-0 min-w-0 flex-col"
        >
          <StepBody focus={moved}>
            {Form && match ? (
              <Form
                match={match}
                node={node}
                stage={stage}
                title={title}
                onBack={back}
                onDone={back}
              />
            ) : (
              <CEETournamentMatchDetail
                target={target}
                onClose={onClose}
                busy={removal.busy && !removing}
                error={removing ? null : removal.error}
                onAction={manage ? act : null}
              />
            )}
          </StepBody>
        </motion.div>
      </AnimatePresence>
      <ConfirmDialog
        open={removing && !removal.loss}
        onOpenChange={setRemoving}
        origin={origin}
        title={`删除「${title}」？`}
        description={`${node ? "这一场会回到待安排，可以重新定时间。" : "这场表演赛会从赛程里去掉。"}${refund}`}
        confirmLabel="删除"
        busy={removal.busy}
        onConfirm={() => void remove()}
      >
        {removal.error ? <FormAlert>{removal.error}</FormAlert> : null}
      </ConfirmDialog>
      <CEETournamentForceDialog
        loss={removal.loss}
        origin={origin}
        title={`强行删除「${title}」？`}
        description={`打出来的比分与各人的数据会一起删掉，${refund}`}
        confirmLabel="强行删除"
        busy={removal.busy}
        onCancel={() => {
          setRemoving(false);
          removal.reset();
        }}
        onConfirm={() => {
          setRemoving(false);
          void remove(true);
        }}
      />
    </>
  );
}

/** 点开一场对局：谁对谁、各局比分、什么时候打；能管理的人在这里安排、裁定与删除。 */
export function CEETournamentMatchDialog({
  open,
  target,
  origin,
  onClose,
}: {
  open: boolean;
  target: TournamentMatchTarget | null;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  const { view, self } = useCEETournamentScope();
  const found = target && locateMatch(view, target);
  // 空场次会跟随新安排；换了对局或管理权限，旧步骤与二次确认必须同时退出。
  const key = JSON.stringify([
    view.id,
    target?.nodeId,
    found?.match?.id,
    self?.manage,
    self?.admin,
  ]);
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent framed>
        {target &&
          (found ? (
            <MatchSteps key={key} target={target} found={found} onClose={onClose} />
          ) : (
            <DialogTitle>这场对局已经被删除</DialogTitle>
          ))}
      </DialogContent>
    </Dialog>
  );
}
