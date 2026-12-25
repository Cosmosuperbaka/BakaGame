import { ceeGuessResultLabel } from "@bakagame/shared/values";
import { Check, Lightbulb, X } from "lucide-react";
import { motion } from "framer-motion";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { cn } from "@/lib/Utils";

export interface CEENamedGuess {
  id: string;
  name: string;
  correct: boolean;
  partial: boolean;
}

/** 只写名字与结果的猜测清单，按先后从上往下：排位复盘双方并排，回放里没有反馈可摆的旧记录也用它。 */
export function CEEGuessNameList({ guesses }: { guesses: readonly CEENamedGuess[] }) {
  return (
    <motion.ol
      variants={listContainer(guesses.length)}
      initial="initial"
      animate="animate"
      className="space-y-1"
    >
      {guesses.map((guess, index) => {
        const Icon = guess.correct ? Check : guess.partial ? Lightbulb : X;
        return (
          <motion.li
            key={guess.id}
            variants={listItem}
            className={cn(
              "flex items-center gap-2 rounded-md border px-2 py-1 text-sm",
              guess.correct ? "border-success/50 bg-success/5" : "bg-panel"
            )}
          >
            <span className="w-5 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1 truncate">{guess.name}</span>
            <Icon
              className={cn(
                "size-3.5 shrink-0",
                guess.correct
                  ? "text-success"
                  : guess.partial
                    ? "text-warning"
                    : "text-muted-foreground"
              )}
              role="img"
              aria-label={ceeGuessResultLabel(guess.correct, guess.partial)}
            />
          </motion.li>
        );
      })}
    </motion.ol>
  );
}
