import { motion } from "framer-motion";
import { ScanEye } from "lucide-react";
import type { CEECharacterView, CEETournamentMatchView } from "@bakagame/shared";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { revealCard, xrayScan } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import { CEEAnswerCard } from "@/components/cee/CEEAnswerCard";
import { CEECharacterImage } from "@/components/cee/CEECharacterImage";
import "../CEETournamentLive.css";

/** 出自哪部作品：最早列出的那一部，认人够用。 */
const workOf = ({ appearances: [work] }: CEECharacterView) => work?.nameCn || work?.name;

function StripBody({
  answer,
  label,
  screen,
}: {
  answer: CEECharacterView;
  label: string;
  screen: boolean;
}) {
  const work = workOf(answer);
  return (
    <>
      <CEECharacterImage character={answer} className={screen ? "h-12 w-9" : "h-16 w-12"} />
      <div className={cn("min-w-0 flex-1", screen && "flex items-baseline gap-5")}>
        <p className={cn("shrink-0 font-ui text-primary", screen ? "text-xl" : "text-xs")}>
          {label}
        </p>
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-4">
          <span
            className={cn(
              "max-w-full truncate font-serif font-semibold",
              screen ? "text-3xl" : "text-xl"
            )}
          >
            {answer.nameCn || answer.name}
          </span>
          {work ? (
            <span
              className={cn(
                "max-w-full truncate text-muted-foreground",
                screen ? "text-xl" : "text-sm"
              )}
            >
              {work}
            </span>
          ) : null}
        </p>
      </div>
    </>
  );
}

const STRIP = "flex items-center gap-4 px-4 py-3";

/** 答案压成一条，把高度留给各方的作答：答题中开着 X 光时由光带扫出来，本题结束后随揭晓抬起。 */
export function CEETournamentAnswerStrip({
  answer,
  number,
  scanning,
  screen = false,
  staff = false,
}: {
  answer: CEECharacterView;
  number: number;
  /** 答题还没结束，靠 X 光看到的。 */
  scanning: boolean;
  screen?: boolean;
  /** 工作人员的页面上，操作台已经写着 X 光开着。 */
  staff?: boolean;
}) {
  if (!scanning)
    return (
      <motion.section
        aria-label={`第 ${number} 题的答案`}
        initial={revealCard.initial}
        animate={revealCard.animate}
        transition={revealCard.transition}
        className={cn(STRIP, "rounded-md border bg-card shadow-sm")}
      >
        <StripBody answer={answer} label={`第 ${number} 题答案`} screen={screen} />
      </motion.section>
    );
  return (
    <section
      aria-label="X 光看到的答案"
      className="relative overflow-hidden rounded-md border border-primary/50 bg-primary/5"
    >
      <motion.div {...xrayScan.content} className={STRIP}>
        <StripBody
          answer={answer}
          label={screen ? "X 光" : staff ? "答案" : "导播公开了答案"}
          screen={screen}
        />
        <ScanEye
          aria-hidden="true"
          className={cn("shrink-0 text-primary opacity-60", screen ? "size-10" : "size-8")}
        />
      </motion.div>
      <motion.span aria-hidden="true" className="cee-xray-beam" {...xrayScan.beam} />
    </section>
  );
}

/**
 * 本题答案。答题中只有开着 X 光才有；本题结束后亮出整张答案卡。
 * 裁判在公布之前就看得到，注明还没公开。
 */
export function CEETournamentAnswer({ match }: { match: CEETournamentMatchView }) {
  const { question, xray, rules, duties } = match;
  const answer = question?.answer ?? null;
  const open = xray || rules.flow.reveal === "settled";
  return (
    <CollapsibleRegion open={answer !== null}>
      {answer && question ? (
        <div className="pb-4">
          {question.phase === "guessing" ? (
            <CEETournamentAnswerStrip
              key={question.number}
              answer={answer}
              number={question.number}
              scanning
              staff={duties.length > 0}
            />
          ) : (
            <section aria-label={`第 ${question.number} 题的答案`} className="space-y-2">
              {open ? null : <p className="text-sm text-warning">答案还没公布，只有裁判看得到。</p>}
              <CEEAnswerCard key={`${question.number}-${open}`} answer={answer} sealed={open} />
            </section>
          )}
        </div>
      ) : null}
    </CollapsibleRegion>
  );
}
