import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Lock, LockOpen, ShieldAlert, type LucideIcon } from "lucide-react";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";

type LockState = "open" | "blocked" | "locked" | "settled" | "forcing";
const LOCK_ICONS: Record<LockState, LucideIcon> = {
  open: LockOpen,
  blocked: LockOpen,
  locked: Lock,
  settled: Lock,
  forcing: ShieldAlert,
};

/**
 * 整个赛制定没定下来：锁定之后才能抽签、排对阵、安排对局。
 * 还没有阶段用上时随时能解锁；用上之后只剩站点管理员能强行改动。
 */
export function CEETournamentLockBar({
  dirty,
  problems,
  forcing,
  onForcing,
}: {
  /** 赛制图上有还没保存的改动：锁定的是已经存着的那一份，先存好才不会锁错。 */
  dirty: boolean;
  problems: number;
  forcing: boolean;
  onForcing: (forcing: boolean) => void;
}) {
  const { view, self } = useCEETournamentScope();
  const { submit, error, busy } = useCEETournamentForm();
  const settled = view.stages.some(({ locked }) => locked);
  const booked = view.stages.some(({ draws }) =>
    draws.some(({ status }) => status === "scheduled")
  );
  const lock = async (locked: boolean) => {
    const done = await submit("cee.tournament.lock", {
      tournamentId: view.id,
      revision: view.revision,
      locked,
    });
    if (done) useCEEStore.getState().showToast(locked ? "赛制已锁定" : "赛制已解锁", "success");
  };

  const open = problems ? "先改好标出来的地方，再锁定。" : dirty ? "先保存改动，再锁定。" : null;
  const state: LockState = !view.locked
    ? open
      ? "blocked"
      : "open"
    : forcing
      ? "forcing"
      : settled
        ? "settled"
        : "locked";
  const texts: Record<LockState, string> = {
    open: "整个赛制排好后锁定，才能抽签、排对阵和安排对局。",
    blocked: open ?? "",
    locked: booked
      ? "赛制已锁定。要改可以先解锁，约好的直播抽签会一起取消。"
      : "赛制已锁定，可以抽签、排对阵和安排对局了。要改可以先解锁。",
    settled: "赛程已经定下，只能改阶段的名字和规则，以及还没用上的阶段的种子。",
    forcing: "正在强行修改：保存之前会列出哪些对阵和对局要作废。",
  };
  const Icon = LOCK_ICONS[state];
  const actions: Record<LockState, ReactNode> = {
    open: (
      <Button size="sm" variant="outline" loading={busy} onClick={() => void lock(true)}>
        锁定赛制
      </Button>
    ),
    blocked: (
      <Button size="sm" variant="outline" disabled>
        锁定赛制
      </Button>
    ),
    locked: (
      <Button size="sm" variant="outline" loading={busy} onClick={() => void lock(false)}>
        解锁
      </Button>
    ),
    settled: self?.admin ? (
      <Button size="sm" variant="outline" onClick={() => onForcing(true)}>
        强行修改
      </Button>
    ) : null,
    forcing: (
      <Button size="sm" variant="outline" disabled={dirty} onClick={() => onForcing(false)}>
        不改了
      </Button>
    ),
  };
  return (
    <div role="group" aria-label="锁定赛制" className="border-b py-2.5">
      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={state}
          variants={fadeSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 px-2"
        >
          <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm text-pretty text-muted-foreground">
            <Icon
              aria-hidden="true"
              className={
                state === "forcing"
                  ? "mt-0.5 size-4 shrink-0 text-destructive"
                  : "mt-0.5 size-4 shrink-0"
              }
            />
            {texts[state]}
          </p>
          {actions[state]}
        </motion.div>
      </AnimatePresence>
      {error ? <FormAlert className="mt-2 px-2">{error}</FormAlert> : null}
    </div>
  );
}
