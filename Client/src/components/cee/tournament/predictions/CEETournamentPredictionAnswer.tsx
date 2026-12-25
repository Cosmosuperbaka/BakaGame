import { useId, useState } from "react";
import { motion } from "framer-motion";
import { Check } from "lucide-react";
import type { CEETournamentPredictionView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingTextArea } from "@/components/common/room/settings/TextFields";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { optionTappable } from "@/lib/motion/Feedback";
import type { OriginPoint } from "@/lib/motion/Origin";
import { predictionOption, predictionTitle } from "@/lib/tournament/Predictions";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";
import "../CEETournament.css";

/** 一个答案：公布了马上结算，选没选上要一眼分得清，选中的铺实底、打勾。 */
function Answer({
  name,
  note,
  chosen,
  first,
  onToggle,
}: {
  name: string;
  /** 多少人押了它；「都不算」没有。 */
  note?: string;
  chosen: boolean;
  /** 打开时焦点落在这里。 */
  first: boolean;
  onToggle: () => void;
}) {
  return (
    <motion.button
      type="button"
      {...optionTappable}
      autoFocus={first}
      aria-pressed={chosen}
      onClick={onToggle}
      className={cn(
        "cee-tag flex w-full cursor-pointer items-center gap-2 rounded-md border px-3 text-left transition-colors",
        chosen
          ? "border-primary bg-primary text-primary-foreground"
          : "bg-background hover:border-primary/40"
      )}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-serif text-base",
          (note || chosen) && "font-semibold"
        )}
      >
        {name}
      </span>
      {chosen ? (
        <Check aria-hidden="true" className="size-4 shrink-0" />
      ) : note ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{note}</span>
      ) : null}
    </motion.button>
  );
}

function AnswerForm({
  prediction: { id, spec, options, winners, status, note: known },
  onClose,
}: {
  prediction: CEETournamentPredictionView;
  onClose: () => void;
}) {
  const { view, entrants } = useCEETournamentScope();
  const context = { view, entrants };
  const label = useId();
  const form = useCEETournamentForm(onClose);
  const [chosen, setChosen] = useState<readonly string[]>(winners);
  const [drawn, setDrawn] = useState(status === "void");
  const [note, setNote] = useState(known ?? "");
  // 打开时停在已经公布的那一个上，还没公布过的停在头一个。
  const [first] = useState(() => (drawn ? null : (winners[0] ?? options[0]?.id)));
  const nameOf = (option: string) => predictionOption(spec, option, context);
  const submit = async () => {
    const done = await form.submit("cee.tournament.predictionAnswer", {
      tournamentId: view.id,
      predictionId: id,
      answer: { winners: drawn ? [] : [...chosen], note: note.trim() || null },
    });
    if (done)
      useCEEStore.getState().showToast(drawn ? "已作废，押的都退回了" : "结果已公布", "success");
  };
  const toggle = (option: string) => {
    setDrawn(false);
    setChosen(
      !drawn && chosen.includes(option)
        ? chosen.filter((entry) => entry !== option)
        : [...chosen.filter((entry) => entry !== option), option]
    );
  };
  const answer = chosen.length > 1 ? `这 ${chosen.length} 个` : chosen.map(nameOf).join("");
  return (
    <CEETournamentStepFrame
      title={predictionTitle(spec, context)}
      description={
        status === "open"
          ? "还没截止，公布之后马上截止并结算。"
          : "公布之后马上结算，写错了还能再改。"
      }
      problem={drawn || chosen.length ? null : "选出猜对的选项"}
      error={form.error}
      busy={form.busy}
      submitLabel={drawn ? "全部退回" : answer ? `公布：${answer}` : "公布结果"}
      onBack={null}
      onSubmit={submit}
    >
      <div className="grid gap-2">
        <span id={label} className="text-sm">
          哪个对了
          <span className="ml-2 text-xs text-muted-foreground">对的不止一个就都选上</span>
        </span>
        <div role="group" aria-labelledby={label} className="grid gap-2 sm:grid-cols-2">
          {options.map(({ id: option, backers }) => (
            <Answer
              key={option}
              name={nameOf(option)}
              note={backers ? `${backers} 人押` : "没人押"}
              chosen={!drawn && chosen.includes(option)}
              first={first === option}
              onToggle={() => toggle(option)}
            />
          ))}
        </div>
        <Answer
          name="都不算，押的全部退回"
          chosen={drawn}
          first={first === null}
          onToggle={() => setDrawn(!drawn)}
        />
      </div>
      <SettingTextArea
        label="说明（可以不写）"
        value={note}
        onChange={setNote}
        placeholder="大家看到结果时会一起看到"
        rows={2}
        maxLength={LIMITS.noteLength}
      />
    </CEETournamentStepFrame>
  );
}

/** 公布自己出的题的结果，也用来改。 */
export function CEETournamentPredictionAnswer({
  open,
  origin,
  prediction,
  onClose,
}: {
  open: boolean;
  origin: OriginPoint | null;
  prediction: CEETournamentPredictionView | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent framed>
        {prediction ? (
          <AnswerForm key={prediction.id} prediction={prediction} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
