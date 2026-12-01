import { ceeGuessResultLabel } from "@bakagame/shared/values";
import { useMemo } from "react";
import { motion } from "framer-motion";
import { ReplayControls } from "@/components/common/ReplayControls";
import { Badge } from "@/components/ui/Badge";
import { useReplayPlayback } from "@/hooks/UseReplayPlayback";
import { buildReplaySteps, isCeeReplayEnabled, type ReplayRound } from "@/lib/CeeReplay";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import { CEECharacterImage } from "./CEECharacterImage";
import { CEEFeedbackChips } from "./CEEFeedbackTable";

/** 每一步的停留时间：够看清角色与判定，又不至于让长局回放拖沓。 */
const STEP_MS = 1_200;

/**
 * 猜测回放：按时间顺序重演本局（可含多个回合）的每次猜测。
 *
 * 数据全部来自结算快照，不新增协议；开关默认关闭（见 `lib/CeeReplay`），
 * 关闭时整个面板不渲染，结算页其余部分不受影响。
 */
export function CEEReplay({ rounds }: { rounds: ReplayRound[] }) {
  const enabled = useMemo(() => isCeeReplayEnabled(), []);
  const steps = useMemo(() => buildReplaySteps(rounds), [rounds]);
  const playback = useReplayPlayback(enabled ? steps.length : 0, STEP_MS);
  const { index, total } = playback;

  if (!enabled) return null;

  const step = steps[index];
  if (!step)
    return (
      <section
        aria-label="猜测回放"
        className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground"
      >
        本局还没有记录到猜测
      </section>
    );

  const { guess } = step;
  const title = guess.character.nameCn || guess.character.name;

  return (
    <section aria-label="猜测回放" className="space-y-3 rounded-md border bg-panel p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <h3 className="font-semibold">猜测回放</h3>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          第 {step.round} 回合 · 第 {step.index} 次猜测 · {index + 1}/{total}
        </p>
      </div>

      <motion.div
        key={step.guess.id}
        variants={readoutSwap}
        initial="initial"
        animate="animate"
        className="flex items-start gap-3"
      >
        <CEECharacterImage
          character={guess.character}
          size="grid"
          className="size-16 shrink-0 rounded-md bg-background"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{title}</span>
            <span className="text-xs text-muted-foreground">{guess.playerName} 猜</span>
            {guess.correct || guess.partial ? (
              <Badge size="sm" variant={guess.correct ? "matched" : "outline"}>
                {ceeGuessResultLabel(guess.correct, guess.partial)}
              </Badge>
            ) : null}
          </div>
          <CEEFeedbackChips feedback={guess.feedback} />
          {guess.feedback.sharedAppearances.length ? (
            <p className="truncate text-xs text-muted-foreground">
              共同作品{" "}
              {guess.feedback.sharedAppearances
                .map((subject) => subject.nameCn || subject.name)
                .join("、")}
            </p>
          ) : null}
        </div>
      </motion.div>

      <ReplayControls playback={playback} />
    </section>
  );
}
