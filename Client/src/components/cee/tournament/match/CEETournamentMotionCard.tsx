import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleX, Gavel, Hourglass, Undo2 } from "lucide-react";
import type { CEETournamentMatchView, CEETournamentMotionView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { bannerRise, readoutSwap } from "@/lib/motion/NamedMoves";
import { motionEndText, rulingText } from "@/lib/tournament/Live";
import { formatTournamentClock } from "@/lib/tournament/Time";
import { cn } from "@/lib/Utils";
import { CEETournamentPickedCharacter } from "./CEETournamentPickedCharacter";
import "../CEETournamentLive.css";

function TimeLeft({ expiresAt }: { expiresAt: number }) {
  const seconds = useSecondsLeft(expiresAt);
  return (
    <span role="timer" className="shrink-0 font-ui text-xs text-muted-foreground tabular-nums">
      {formatTournamentClock(seconds)} 后作废
    </span>
  );
}

/** 在场的裁判各自表态没有：同意的打勾，没表态的等着。 */
function Votes({ approved, pending }: Pick<CEETournamentMotionView, "approved" | "pending">) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {approved.map((name) => (
        <li key={name}>
          <Badge variant="matched" size="sm" className="gap-1">
            <Check aria-hidden="true" className="size-3" />
            {name}
            <span className="sr-only">已同意</span>
          </Badge>
        </li>
      ))}
      {pending.map((name) => (
        <li key={name}>
          <Badge variant="muted" size="sm" className="gap-1">
            <Hourglass aria-hidden="true" className="size-3" />
            {name}
            <span className="sr-only">还没表态</span>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** 轮到自己表态、自己提的，或已经同意过，各有各的按钮。 */
function Actions({ motionId, self }: { motionId: string; self: CEETournamentMotionView["self"] }) {
  const { run, busy } = useCEETournamentAction();
  if (self === null) return null;
  if (self === "approved")
    return <p className="text-sm text-muted-foreground">你已同意，等其他裁判表态</p>;
  if (self === "author")
    return (
      <Button
        variant="outline"
        size="sm"
        loading={busy}
        onClick={() => void run("cee.tournament.motionWithdraw", { motionId })}
      >
        <Undo2 aria-hidden="true" />
        撤回
      </Button>
    );
  const vote = (approve: boolean) =>
    void run("cee.tournament.motionVote", { motionId, approve }, { key: "vote" });
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => vote(false)}>
        不同意
      </Button>
      <Button disabled={busy} onClick={() => vote(true)}>
        <Check aria-hidden="true" />
        同意
      </Button>
    </>
  );
}

/** 裁决附带的原因；开题、继续这类没有。 */
const noteOf = ({ ruling }: CEETournamentMotionView) =>
  "note" in ruling && ruling.note ? ruling.note : null;

function Proposal({
  match,
  proposal,
}: {
  match: CEETournamentMatchView;
  proposal: CEETournamentMotionView;
}) {
  const { id, ruling, by, pick, approved, pending, self, expiresAt, ended } = proposal;
  const what = rulingText(match, ruling);
  const note = noteOf(proposal);
  if (ended)
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <CircleX aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0">
          没有{what}：{motionEndText(ended)}
        </span>
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="min-w-0 flex-1 basis-56 space-y-2">
        <p className="flex items-start gap-2">
          <Gavel aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
          <span className="min-w-0 text-base font-semibold">
            {by} 想{what}
          </span>
        </p>
        {note ? <p className="text-sm break-words text-muted-foreground">{note}</p> : null}
        {pick ? <CEETournamentPickedCharacter character={pick} note="只有裁判看得到" /> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Votes approved={approved} pending={pending} />
          <TimeLeft expiresAt={expiresAt} />
        </div>
      </div>
      <div className="cee-vote flex shrink-0 items-center gap-2 max-sm:w-full">
        <Actions motionId={id} self={self} />
      </div>
    </div>
  );
}

/**
 * 在场的裁判不止一位时，每一项裁决都要其他人同意才执行。
 * 等表态的这一项放在比分板下面，轮到自己表态时描边换成主色；没通过的留几秒说明原因。
 */
export function CEETournamentMotionCard({ match }: { match: CEETournamentMatchView }) {
  const { motion: proposal } = match;
  return (
    <AnimatePresence initial={false} mode="popLayout">
      {proposal ? (
        <motion.section
          key={proposal.id}
          aria-label="等裁判表态"
          variants={bannerRise}
          initial="initial"
          animate="animate"
          exit="exit"
          className={cn(
            "rounded-md border bg-card px-4 py-3 shadow-sm",
            proposal.self === "pending" && !proposal.ended && "border-primary/50"
          )}
        >
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={proposal.ended ? "ended" : "open"}
              variants={readoutSwap}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <Proposal match={match} proposal={proposal} />
            </motion.div>
          </AnimatePresence>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
