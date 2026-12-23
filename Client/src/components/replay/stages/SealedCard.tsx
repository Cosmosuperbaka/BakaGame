import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";

/**
 * 还没揭晓的答案卡：与真正的答案卡同一副骨架（窄屏图在上、字居中，`sm` 起左图右文），
 * 图框与名字空着，揭晓时在原位填上。
 */
export function SealedCard({
  icon: Icon,
  frameClassName,
  corner,
  title,
  note,
  badges,
}: {
  icon: LucideIcon;
  /** 图框的宽高，取对应答案卡的那一档。 */
  frameClassName: string;
  corner?: ReactNode;
  title: string;
  note?: string;
  badges?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-md bg-muted p-4 text-center sm:flex-row sm:text-left">
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center rounded-md border border-dashed bg-background",
          frameClassName
        )}
      >
        <Icon className="size-9 text-muted-foreground/60" aria-hidden="true" />
        {corner}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="text-xl font-semibold">{title}</h3>
        {note ? <p className="mt-1 text-muted-foreground">{note}</p> : null}
        {badges ? (
          <div className="mt-3 flex flex-wrap justify-center gap-2 text-xs sm:justify-start">
            {badges}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 题目卡：平时封着，打开「看答案」时在原位换成答案，关上再换回来。 */
export function SealedSwap({
  revealed,
  sealed,
  answer,
}: {
  revealed: boolean;
  sealed: ReactNode;
  answer: ReactNode;
}) {
  return (
    <section aria-label="题目" className="relative">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={revealed ? "open" : "sealed"}
          variants={readoutSwap}
          initial="initial"
          animate="animate"
          exit="exit"
        >
          {revealed ? answer : sealed}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
