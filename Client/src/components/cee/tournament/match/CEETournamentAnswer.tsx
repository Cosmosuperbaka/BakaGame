import { motion } from "framer-motion";
import { EyeOff, ScanEye } from "lucide-react";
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
      <CEECharacterImage character={answer} className={screen ? "h-11 w-8" : "h-16 w-12"} />
      <div className={cn("min-w-0 flex-1", screen && "flex items-baseline gap-5")}>
        <p className={cn("shrink-0 font-ui text-primary", screen ? "text-xl" : "text-xs")}>
          {label}
        </p>
        {/* 直播画面只有一行高：先写全角色名，余下的宽度给作品名。 */}
        <p className={cn("flex min-w-0 items-baseline gap-x-4", screen ? "flex-1" : "flex-wrap")}>
          <span
            className={cn(
              "max-w-full truncate font-serif font-semibold",
              screen ? "shrink-0 text-3xl" : "text-xl"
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

/** 在公开答案的原位说明隐藏原因，不读取裁判的核题资料。 */
export function CEETournamentXrayOff({
  screen = false,
  limited = false,
}: {
  screen?: boolean;
  /** X 光开着，但当前身份不能提前看答案。 */
  limited?: boolean;
}) {
  const Icon = limited ? ScanEye : EyeOff;
  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-3 rounded-md border bg-panel px-4 text-muted-foreground",
        screen ? "cee-screen-answer text-xl" : "py-3 text-sm"
      )}
    >
      <Icon aria-hidden="true" className={cn("shrink-0", screen ? "size-6" : "size-4")} />
      <span className="shrink-0 font-semibold text-foreground">
        {limited ? "X 光开启" : "X 光关闭"}
      </span>
      <span className="flex flex-wrap gap-x-3">
        {limited ? <span>仅裁判和导播可提前查看</span> : null}
        <span>本题结束后公布答案</span>
      </span>
    </div>
  );
}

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
        className={cn(
          STRIP,
          "shrink-0 rounded-md border bg-card shadow-sm",
          screen && "cee-screen-answer"
        )}
      >
        <StripBody answer={answer} label={`第 ${number} 题答案`} screen={screen} />
      </motion.section>
    );
  return (
    <section
      aria-label="X 光看到的答案"
      className="relative shrink-0 overflow-hidden rounded-md border border-primary/50 bg-primary/5"
    >
      <motion.div {...xrayScan.content} className={cn(STRIP, screen && "cee-screen-answer")}>
        <StripBody answer={answer} label={staff && !screen ? "答案" : "X 光"} screen={screen} />
        <ScanEye
          aria-hidden="true"
          className={cn("shrink-0 text-primary opacity-60", screen ? "size-10" : "size-8")}
        />
      </motion.div>
      <motion.span aria-hidden="true" className="cee-xray-beam" {...xrayScan.beam} />
    </section>
  );
}

/** 裁判核题只放在操作台，不能沿用公开答案或随退场动效留在画面上。 */
export function CEETournamentRefereeAnswer({ match }: { match: CEETournamentMatchView }) {
  const { question, seatId, duties, xray } = match;
  if (
    seatId !== null ||
    !duties.includes("referee") ||
    xray ||
    question?.phase !== "guessing" ||
    !question.refereeAnswer
  )
    return null;
  return (
    <section aria-label="裁判核题" className={cn(STRIP, "border-b")}>
      <StripBody
        answer={question.refereeAnswer}
        label={`第 ${question.number} 题答案 · 仅裁判可见`}
        screen={false}
      />
    </section>
  );
}

/** 仅展示服务端发给当前身份的答案，不从裁判私有核题资料补齐。 */
export function CEETournamentAnswer({
  match,
  showClosed = false,
}: {
  match: CEETournamentMatchView;
  showClosed?: boolean;
}) {
  const { question, duties } = match;
  const answer = question?.answer ?? null;
  if (showClosed && !answer && question?.phase === "guessing" && !match.result)
    return (
      <div className="pb-4">
        <CEETournamentXrayOff limited={match.xray} />
      </div>
    );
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
              <CEEAnswerCard key={question.number} answer={answer} sealed />
            </section>
          )}
        </div>
      ) : null}
    </CollapsibleRegion>
  );
}
