import { useState, type MouseEvent } from "react";
import {
  ArrowLeftRight,
  Ban,
  Gavel,
  LockOpen,
  Play,
  SkipForward,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import type {
  CEETournamentCrewMember,
  CEETournamentMatchView,
  CEETournamentRuling,
} from "@bakagame/shared";
import { protocolErrorCode } from "@bakagame/shared/values";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useCEETournamentConfirm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { absenceText, nextRuling, refereePicks, rulingText } from "@/lib/tournament/Live";
import { reportTournamentError, tournamentErrorMessage } from "@/lib/tournament/Practice";
import {
  CEETournamentMatchSubstituteStep,
  CEETournamentPickStep,
  CEETournamentRulingAwardStep,
  CEETournamentSwapCrewStep,
  CEETournamentVoidStep,
} from "./CEETournamentRefereeSteps";

/**
 * 推着比赛往前走的那一个按钮，一直在同一个位置，现在还不能按时也写着接下来是什么。
 * 有人不在场时服务端先拒绝并说明原因，确认不等之后再带上确认重发。
 */
function NextStep({ match }: { match: CEETournamentMatchView }) {
  const { run, busy } = useCEETournamentAction();
  const { origin, capture } = useOriginTracker();
  // 问「不等了吗」时这一步已经定下，确认时不跟着推送换成别的题。
  const [forcing, setForcing] = useState<{
    open: boolean;
    ruling: CEETournamentRuling;
    reason: string;
  } | null>(null);
  const ruling = nextRuling(match);
  // 裁判出题时先选角色；题号跟着点开的那一刻走，选的工夫别的裁判开了题就由服务端拒绝。
  const [picking, setPicking] = useState<{ open: boolean; number: number } | null>(null);
  const press = (event: MouseEvent<HTMLButtonElement>) => {
    capture(event);
    if (ruling.kind === "start" && refereePicks(match)) {
      setPicking({ open: true, number: ruling.number });
      return;
    }
    void run(
      "cee.tournament.ruling",
      { ruling },
      {
        onError: (error) => {
          if (protocolErrorCode(error) === "MATCH_WAITING" && ruling.kind !== "nextGame")
            setForcing({
              open: true,
              ruling: { ...ruling, force: true },
              reason: tournamentErrorMessage(error),
            });
          else reportTournamentError(error);
        },
      }
    );
  };
  const force = useCEETournamentConfirm();
  const Icon = ruling.kind === "nextGame" ? SkipForward : Play;
  return (
    <>
      <Button
        size="lg"
        disabled={!match.actions[ruling.kind]}
        loading={busy}
        className="tabular-nums max-sm:w-full"
        onClick={press}
      >
        <Icon aria-hidden="true" />
        {rulingText(match, ruling)}
      </Button>
      <ConfirmDialog
        open={forcing?.open ?? false}
        onOpenChange={(open) => setForcing((current) => current && { ...current, open })}
        origin={origin}
        title="不等他们了？"
        description={[forcing?.reason, absenceText(match)].filter(Boolean).join("。")}
        cancelLabel="再等等"
        confirmLabel={forcing?.ruling.kind === "resume" ? "直接继续" : "直接开题"}
        onConfirm={() =>
          forcing ? force("cee.tournament.ruling", { ruling: forcing.ruling }) : undefined
        }
      />
      <Dialog
        open={picking?.open ?? false}
        origin={origin}
        onOpenChange={(open) => setPicking((current) => current && { ...current, open })}
      >
        <DialogContent framed>
          {picking ? (
            <CEETournamentPickStep
              key={picking.number}
              match={match}
              number={picking.number}
              onDone={() => setPicking((current) => current && { ...current, open: false })}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

type Step =
  | { kind: "void"; number: number }
  | { kind: "resetBans"; number: number }
  | { kind: "award" | "crew" | "substitute" };

/** 出了岔子或要换人才用的几个，都先问一次。 */
function MoreSteps({ match }: { match: CEETournamentMatchView }) {
  const { origin, capture } = useOriginTracker();
  const confirm = useCEETournamentConfirm();
  const [asking, setAsking] = useState<{ open: boolean; step: Step } | null>(null);
  const { actions, question, crew } = match;
  const number = question?.number ?? 0;
  const close = () => setAsking((current) => current && { ...current, open: false });
  const steps: { step: Step; icon: LucideIcon; text: string }[] = [
    { step: { kind: "void", number }, icon: Ban, text: "作废本题" },
    { step: { kind: "resetBans", number }, icon: LockOpen, text: "清空已锁系列" },
    { step: { kind: "award" }, icon: Gavel, text: "裁定赛果" },
    { step: { kind: "substitute" }, icon: ArrowLeftRight, text: "安排替补" },
    { step: { kind: "crew" }, icon: UserCog, text: "换裁判与导播" },
  ];
  const { open = false, step } = asking ?? {};
  return (
    <>
      {steps.map(({ step: entry, icon: Icon, text }) =>
        actions[entry.kind] && !(match.practice && entry.kind === "crew") ? (
          <Button
            key={entry.kind}
            variant="ghost"
            className="text-muted-foreground"
            onClick={(event) => {
              capture(event);
              setAsking({ open: true, step: entry });
            }}
          >
            <Icon aria-hidden="true" />
            {text}
          </Button>
        ) : null
      )}
      <ConfirmDialog
        open={open && step?.kind === "resetBans"}
        onOpenChange={(next) => !next && close()}
        origin={origin}
        title="清空已锁的系列？"
        description="各方锁住的系列全部解开，下一题起又能猜、又能得分。"
        confirmLabel="清空"
        onConfirm={() =>
          step?.kind === "resetBans"
            ? confirm("cee.tournament.ruling", { ruling: step })
            : undefined
        }
      />
      <Dialog
        open={open && step?.kind !== "resetBans"}
        origin={origin}
        onOpenChange={(next) => !next && close()}
      >
        <DialogContent framed>
          {step?.kind === "void" ? (
            <CEETournamentVoidStep number={step.number} onDone={close} />
          ) : null}
          {step?.kind === "award" ? (
            <CEETournamentRulingAwardStep match={match} onDone={close} />
          ) : null}
          {step?.kind === "crew" && crew ? (
            <CEETournamentSwapCrewStep match={match} crew={crew} onDone={close} />
          ) : null}
          {step?.kind === "substitute" ? (
            <CEETournamentMatchSubstituteStep match={match} onDone={close} />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 为什么还不能往下走；没有拦着的就说明在场的裁判要一起定。 */
function hintOf({ motion, hold, startBlock, actions, referees }: CEETournamentMatchView) {
  if (motion && !motion.ended) return "这一项有结果之后才能提下一项";
  if (hold && (actions.start || actions.resume)) return hold;
  if (startBlock && !actions.resume && !actions.nextGame) return startBlock;
  const here = referees.filter(({ online }: CEETournamentCrewMember) => online);
  return here.length > 1
    ? `在场 ${here.length} 位裁判（${here.map(({ label }) => label).join("、")}），每一步都要一起同意`
    : null;
}

/** 裁判的操作。能做什么由服务端给，界面只照着出按钮。 */
export function CEETournamentRefereeDesk({ match }: { match: CEETournamentMatchView }) {
  const hint = hintOf(match);
  return (
    <section aria-label="裁判操作" className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        {match.duties.includes("referee") ? <NextStep match={match} /> : null}
        <MoreSteps match={match} />
      </div>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      {match.staffRole === undefined &&
      match.refereeStandby !== undefined &&
      match.duties.includes("referee") ? (
        <p className="text-sm text-muted-foreground">
          {match.refereeStandby
            ? "监看时无需表态。提出裁决或表态后加入合议。"
            : "你已参与合议，离开执裁页后退出。"}
        </p>
      ) : null}
    </section>
  );
}
