import { motion } from "framer-motion";
import { Crown } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { podiumRise } from "@/lib/motion/NamedMoves";
import type { PodiumSide, PodiumStep } from "@/lib/tournament/Podium";
import { cn } from "@/lib/Utils";
import { CEETournamentName } from "./CEETournamentName";
import "./CEETournament.css";

/** 第三名先站上去，冠军最后。 */
const riseDelay = (rank: number) => (3 - rank) * podiumRise.step;
/** 并列的一级最多写几个名字，其余只报数：名字一多就站得比冠军还高。 */
const TIED_SHOWN = 2;

const OwnMark = ({ side: { members } }: { side: PodiumSide }) => (
  <Badge variant="active" size="xs" className="shrink-0 whitespace-nowrap">
    {members.length ? "我方" : "我"}
  </Badge>
);

const RANK_TEXT = { 1: "冠军", 2: "亚军", 3: "季军" } as Record<number, string>;

/** 站在这一级的：独占的写名字与队员，并列的只写名字，本人在内的排在前面。 */
function Sides({ step: { rank, sides } }: { step: PodiumStep }) {
  const [first] = sides;
  if (sides.length === 1)
    return (
      <>
        <CEETournamentName
          name={first!.name}
          className={rank === 1 ? "text-xl sm:text-2xl" : "text-base sm:text-xl"}
        />
        {first!.members.length ? (
          <p className="cee-names mt-0.5 text-xs text-balance text-muted-foreground sm:text-sm">
            {first!.members.join("、")}
          </p>
        ) : null}
      </>
    );
  const shown = [...sides]
    .sort((left, right) => Number(right.own) - Number(left.own))
    .slice(0, TIED_SHOWN);
  return (
    // 折了行的名字行距收紧，两方之间隔开，看得出谁是谁。
    <div className="space-y-2">
      {shown.map((side) => (
        <CEETournamentName key={side.id} name={side.name} className="text-base leading-tight">
          {side.own ? (
            <span className="ml-1.5 inline-flex align-middle">
              <OwnMark side={side} />
            </span>
          ) : null}
        </CEETournamentName>
      ))}
      {sides.length > shown.length ? (
        <p className="text-xs text-muted-foreground tabular-nums sm:text-sm">
          等 {sides.length} {first!.members.length ? "队" : "人"}
        </p>
      ) : null}
    </div>
  );
}

function Step({ step }: { step: PodiumStep }) {
  const { rank, sides, note } = step;
  const delay = riseDelay(rank);
  const landing = {
    initial: podiumRise.name.initial,
    animate: podiumRise.name.animate,
    transition: { ...podiumRise.transition, delay: delay + podiumRise.land },
  };
  return (
    <li data-rank={rank} className="flex min-w-0 flex-col items-center">
      <motion.div {...landing} className="w-full px-1 pb-3 text-center">
        {rank === 1 ? (
          <Crown aria-hidden="true" className="mx-auto mb-1 size-6 text-primary sm:size-7" />
        ) : null}
        <span className="sr-only">{RANK_TEXT[rank]}：</span>
        <Sides step={step} />
      </motion.div>
      <div className="cee-step relative flex w-full items-center justify-center">
        <motion.span
          aria-hidden="true"
          initial={podiumRise.initial}
          animate={podiumRise.animate}
          transition={{ ...podiumRise.transition, delay }}
          className="cee-riser absolute inset-0 rounded-t-md border"
        />
        <motion.span {...landing} className="relative flex flex-col items-center tabular-nums">
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                "font-serif leading-none font-semibold",
                rank === 1 ? "text-3xl text-primary" : "text-2xl text-muted-foreground"
              )}
            >
              {rank}
            </span>
            {/* 独占一级的写在台阶上：写在名字旁边会把这一级垫高。 */}
            {sides.length === 1 && sides[0]!.own ? <OwnMark side={sides[0]!} /> : null}
          </span>
          {note === null ? null : (
            <span className="mt-1 font-ui text-xs text-muted-foreground sm:text-sm">{note}</span>
          )}
        </motion.span>
      </div>
    </li>
  );
}

/** 领奖台：前三名，并列的站在同一级。台阶上写名次，几胜几负或得分写在下面。还没决出冠军时什么都不画。 */
export function CEETournamentPodium({
  steps,
  className,
}: {
  steps: readonly PodiumStep[];
  className?: string;
}) {
  if (!steps.length) return null;
  return (
    <ol
      className={cn("cee-podium mx-auto grid w-full items-end gap-2 border-b sm:gap-3", className)}
    >
      {steps.map((step) => (
        <Step key={step.rank} step={step} />
      ))}
    </ol>
  );
}
