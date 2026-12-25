import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentMemberView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { listContainer, listItem, listItemExit } from "@/lib/motion/Choreography";
import { memberChange, wishedTeam } from "@/lib/tournament/Roster";
import { useCEETournamentScope } from "../CEETournamentScope";

type Verdict = "approved" | "rejected";

/** 待审核的报名：逐份通过或不通过，也能一次全部通过。想去的队伍已经有了的，通过时直接分进去。 */
export function CEETournamentPendingList({
  members,
}: {
  members: readonly CEETournamentMemberView[];
}) {
  const { view } = useCEETournamentScope();
  const { run, isPending } = useCEETournamentAction();
  const [all, setAll] = useState(false);
  const decide = (member: CEETournamentMemberView, player: Verdict) =>
    run(
      "cee.tournament.member",
      {
        tournamentId: view.id,
        ...memberChange(member, { player, teamId: wishedTeam(member, view.teams)?.id ?? null }),
      },
      { key: member.id }
    );
  // 一份一份地发：有一份不成就停下，原因已经提示出来，后面的留着自己看。
  const approveAll = async () => {
    setAll(true);
    for (const member of members) if (!(await decide(member, "approved"))) break;
    setAll(false);
  };
  return (
    <section aria-label="待审核的报名" className="rounded-md border border-primary/40 bg-primary/5">
      <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        <h3 className="text-base font-semibold tabular-nums">{members.length} 份报名待审核</h3>
        {members.length > 1 ? (
          <Button size="sm" className="ml-auto" loading={all} onClick={() => void approveAll()}>
            全部通过
          </Button>
        ) : null}
      </div>
      <motion.ul variants={listContainer(members.length)} initial="initial" animate="animate">
        <AnimatePresence initial={false} mode="popLayout">
          {members.map((member) => {
            const wish = wishedTeam(member, view.teams);
            const busy = all || isPending(member.id);
            return (
              <motion.li
                key={member.id}
                layout="position"
                variants={listItem}
                exit={listItemExit}
                className="flex items-center gap-3 border-t border-primary/30 px-4 py-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{member.label}</span>
                  {member.teamWish ? (
                    <span className="block text-xs text-muted-foreground">
                      {wish
                        ? `想去「${wish.name}」，通过后直接分进去`
                        : `想去「${member.teamWish}」，还没有这支队伍`}
                    </span>
                  ) : null}
                </span>
                <span className="ml-auto flex shrink-0 gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void decide(member, "rejected")}
                  >
                    不通过
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void decide(member, "approved")}
                  >
                    通过
                  </Button>
                </span>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </motion.ul>
    </section>
  );
}
