import { Fragment, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Collapsible } from "@/components/ui/Collapsible";
import { useCEETournamentConfirm } from "@/hooks/UseCEETournamentForm";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import type { OriginPoint } from "@/lib/motion/Origin";
import {
  PREDICTION_GROUPS,
  predictionGroup,
  predictionStakes,
  type PredictionGroup,
} from "@/lib/tournament/PredictionDraft";
import {
  closingText,
  isBooleanChoice,
  isFinalChampion,
  isMultipleChoice,
  PREDICTION_STATUS_TEXT,
  predictionChoiceText,
  predictionDetail,
  predictionPlace,
  predictionTitle,
  type BetPrediction,
  type PredictionContext,
} from "@/lib/tournament/Predictions";
import { CEETournamentPredictionAnswer } from "./CEETournamentPredictionAnswer";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSection } from "../CEETournamentShell";

type Prediction = BetPrediction;
type Action = "close" | "remove" | "answer";
type Act = (
  action: Action,
  prediction: Prediction,
  event: { currentTarget: EventTarget | null }
) => void;

const GROUP_TEXT: Record<PredictionGroup, string> = {
  answer: "等你公布结果",
  open: "正开着",
  closed: "已截止，打完自动结算",
  settled: "已有结果",
};

/** 什么时候截止、结果是什么、多少人参加、押了多少。 */
function factsOf(prediction: Prediction, context: PredictionContext, now: number): string[] {
  const { spec, status, backers, winners, note } = prediction;
  const stakes = predictionStakes(prediction);
  const upcoming = status === "open" || status === "waiting";
  const answer = winners.length
    ? predictionChoiceText(spec, isMultipleChoice(spec) ? winners : winners[0]!, context)
    : "";
  const fullAnswer =
    winners.length > 1 && !isMultipleChoice(spec)
      ? winners.map((id) => predictionChoiceText(spec, id, context)).join("、")
      : answer;
  return [
    ...(status === "waiting" || status === "void" ? [PREDICTION_STATUS_TEXT[status]] : []),
    ...(fullAnswer ? [`结果：${fullAnswer}`] : []),
    ...(note ? [note] : []),
    ...(upcoming ? [closingText(prediction, now)] : []),
    backers ? `${backers} 人参加` : "还没有人参加",
    ...(stakes ? [`一共押了 ${stakes}`] : []),
  ];
}

function PredictionRow({ prediction, onAct }: { prediction: Prediction; onAct: Act }) {
  const { view, entrants, now } = useCEETournamentScope();
  const { spec, cancelled } = prediction;
  const context = { view, entrants, cancelled };
  const group = predictionGroup(prediction);
  const detail = group === "open" ? predictionDetail(spec, context) : "";
  const tag = isMultipleChoice(spec)
    ? "多选"
    : isBooleanChoice(spec)
      ? "判断"
      : isFinalChampion(spec, view.stages)
        ? "最终冠军"
        : null;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b py-2">
      <div className="min-w-0 flex-1 basis-56 space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-semibold">{predictionTitle(spec, context)}</span>
          {tag ? <Badge variant="secondary">{tag}</Badge> : null}
          <span className="text-xs text-muted-foreground">{predictionPlace(spec, context)}</span>
        </p>
        <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground tabular-nums">
          {[...(detail ? [detail] : []), ...factsOf(prediction, context, now)].map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
      </div>
      <div className="ml-auto flex shrink-0 gap-1.5">
        {group === "settled" ? null : (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={(event) => onAct("remove", prediction, event)}
          >
            删除
          </Button>
        )}
        {group === "open" ? (
          <Button
            variant="outline"
            size="sm"
            onClick={(event) => onAct("close", prediction, event)}
          >
            提前截止
          </Button>
        ) : null}
        {spec.kind === "custom" ? (
          <Button
            variant={group === "answer" ? "default" : "outline"}
            size="sm"
            onClick={(event) => onAct("answer", prediction, event)}
          >
            {group === "settled" ? "改结果" : "公布结果"}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** 已经开了的预测：等主办方公布的在最前，接着是推荐开的，有了结果的收在最后。 */
export function CEETournamentPredictionList({
  predictions,
  suggest,
}: {
  predictions: readonly Prediction[];
  suggest: ReactNode;
}) {
  const { view, entrants } = useCEETournamentScope();
  const confirm = useCEETournamentConfirm();
  const [{ action, prediction, origin }, setActing] = useState<{
    action: Action | null;
    prediction: Prediction | null;
    origin: OriginPoint | null;
  }>({ action: null, prediction: null, origin: null });
  const stop = () => setActing((current) => ({ ...current, action: null }));
  const act: Act = (next, target, event) =>
    setActing({ action: next, prediction: target, origin: originOfEvent(event) });
  const title = prediction ? predictionTitle(prediction.spec, { view, entrants }) : "";
  const send = async (
    type: "cee.tournament.predictionClose" | "cee.tournament.predictionRemove"
  ) => {
    if (!prediction) return null;
    const failure = await confirm(type, { tournamentId: view.id, predictionId: prediction.id });
    if (failure === null) stop();
    return failure;
  };
  return (
    <>
      {PREDICTION_GROUPS.map((group) => {
        const rows = predictions.filter((entry) => predictionGroup(entry) === group);
        const after = group === "answer" ? suggest : null;
        if (!rows.length) return <Fragment key={group}>{after}</Fragment>;
        const list = (
          <ul className="border-t">
            {rows.map((entry) => (
              <PredictionRow key={entry.id} prediction={entry} onAct={act} />
            ))}
          </ul>
        );
        return group === "settled" ? (
          <Collapsible
            key={group}
            title={`${GROUP_TEXT[group]} ${rows.length} 项`}
            defaultOpen={rows.length === predictions.length}
          >
            {list}
          </Collapsible>
        ) : (
          <Fragment key={group}>
            <CEETournamentSection title={GROUP_TEXT[group]} hint={`${rows.length} 项`}>
              {list}
            </CEETournamentSection>
            {after}
          </Fragment>
        );
      })}
      <ConfirmDialog
        open={action === "close"}
        onOpenChange={stop}
        origin={origin}
        title={`现在就截止「${title}」？`}
        description="截止之后不能再打开，已经押的照常结算。"
        confirmLabel="截止"
        destructive={false}
        onConfirm={() => send("cee.tournament.predictionClose")}
      />
      <ConfirmDialog
        open={action === "remove"}
        onOpenChange={stop}
        origin={origin}
        title={`删除「${title}」？`}
        description="押在上面的会全部退回。"
        confirmLabel="删除"
        onConfirm={() => send("cee.tournament.predictionRemove")}
      />
      <CEETournamentPredictionAnswer
        open={action === "answer"}
        origin={origin}
        prediction={prediction}
        onClose={stop}
      />
    </>
  );
}
