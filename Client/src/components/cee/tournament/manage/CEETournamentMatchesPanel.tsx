import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarClock, Lock, Plus } from "lucide-react";
import { Link } from "react-router";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useActiveTabIntoView, useScrollFade } from "@/hooks/UseScrollFade";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { listItem, listItemExit } from "@/lib/motion/Choreography";
import type { OriginPoint } from "@/lib/motion/Origin";
import { TOURNAMENT_MANAGE_STATUS_TEXT, tournamentManagePath } from "@/lib/tournament/Labels";
import {
  laterText,
  PROGRAM_STATES,
  programRows,
  programSections,
  tournamentProgram,
  type ProgramFilter,
  type ProgramState,
} from "@/lib/tournament/Program";
import { CEETournamentBatchDialog } from "./CEETournamentBatchDialog";
import { CEETournamentExhibitionDialog } from "./CEETournamentExhibitionDialog";
import { CEETournamentProgramGroup } from "./CEETournamentProgramGroup";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty, CEETournamentSection } from "../CEETournamentShell";

type Opened = { open: boolean; origin: OriginPoint | null };
type Trigger = { currentTarget: EventTarget | null };

/** 勾上几场之后贴在屏幕下沿的一条。 */
function ChosenBar({
  count,
  onArrange,
  onClear,
}: {
  count: number;
  onArrange: (event: Trigger) => void;
  onClear: () => void;
}) {
  const over = count > LIMITS.matchesPerCommand;
  return (
    <AnimatePresence initial={false}>
      {count ? (
        <motion.div
          variants={listItem}
          initial="initial"
          animate="animate"
          exit={listItemExit}
          className="cee-chosen sticky z-sticky flex flex-wrap items-center gap-2 rounded-md border bg-popover px-4 py-2 shadow-md"
        >
          <span className="text-sm tabular-nums">
            选了 {count} 场{over ? `，一次最多排 ${LIMITS.matchesPerCommand} 场` : ""}
          </span>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onClear}>
            不选了
          </Button>
          <Button size="sm" disabled={over} onClick={onArrange}>
            一起安排
          </Button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** 对局：要处理的在最前，同一种情形的归在一段；待安排的可以勾上一起排。 */
export function CEETournamentMatchesPanel() {
  const { view, entrants, now } = useCEETournamentScope();
  const [params, setParams] = useTabSearchParams();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [arranging, setArranging] = useState<Opened>({ open: false, origin: null });
  const [adding, setAdding] = useState<Opened>({ open: false, origin: null });
  const [scroller, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  const program = tournamentProgram(view, entrants, now);
  const rows = programRows(program);
  const counts = new Map<ProgramState, number>();
  for (const { state } of rows) counts.set(state, (counts.get(state) ?? 0) + 1);
  const open = rows.length - (counts.get("done") ?? 0);
  // 先看还要过问的；全都打完了就直接看结果。
  const usual: ProgramFilter = open || !rows.length ? "open" : "done";
  const show = PROGRAM_STATES.find((state) => state === params.get("show")) ?? usual;
  const shown = programSections(program, show);
  const later = show === "open" || show === "ready" ? laterText(program) : null;
  // 排好了赛制却没锁定：赛程里的对局一场都还不能安排。
  const unlocked = !view.locked && view.stages.length > 0 && show !== "done";
  useActiveTabIntoView(scroller, show);
  // 勾上之后被别的管理员排掉的，不再算数。
  const ready = rows.filter(({ state }) => state === "ready");
  const chosen = new Set(ready.map(({ key }) => key).filter((key) => picked.has(key)));
  const choose = (keys: readonly string[], on: boolean) => {
    const next = new Set(chosen);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    setPicked(next);
  };
  const label = (text: string, count: number) => (
    <>
      {text}
      <span className="ml-1.5 text-muted-foreground tabular-nums">{count}</span>
    </>
  );
  return (
    <div className="space-y-6 pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {rows.length ? (
          <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x min-w-0">
            {/* 按内容撑开，窄屏放不下时横滑，而不是挤成一团。 */}
            <div className="w-max">
              <SegmentedControl<ProgramFilter>
                aria-label="只看哪些对局"
                value={show}
                options={[
                  ...(open ? [{ value: "open" as const, label: label("没打完", open) }] : []),
                  // 正看着的那一种打完清空了也留着，不会忽然跳走。
                  ...PROGRAM_STATES.filter((state) => counts.has(state) || state === show).map(
                    (state) => ({
                      value: state,
                      label: label(TOURNAMENT_MANAGE_STATUS_TEXT[state], counts.get(state) ?? 0),
                    })
                  ),
                ]}
                onValueChange={(next) =>
                  setParams(next === "open" ? {} : { show: next }, { replace: true })
                }
              />
            </div>
          </div>
        ) : null}
        <Button
          variant="outline"
          className="ml-auto"
          onClick={(event) => setAdding({ open: true, origin: originOfEvent(event) })}
        >
          <Plus aria-hidden="true" />
          加一场表演赛
        </Button>
      </div>
      {shown.map(({ state, count, groups }) => (
        <CEETournamentSection
          key={state}
          title={TOURNAMENT_MANAGE_STATUS_TEXT[state]}
          hint={`${count} 场`}
          action={
            state === "ready" && groups.length > 1 ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() =>
                  choose(
                    ready.map(({ key }) => key),
                    chosen.size < count
                  )
                }
              >
                {chosen.size < count ? `选上全部 ${count} 场` : "都不选"}
              </Button>
            ) : undefined
          }
        >
          <div className="cee-program grid gap-3">
            {groups.map((group) => (
              <CEETournamentProgramGroup
                key={group.key}
                group={group}
                chosen={chosen}
                onChoose={choose}
              />
            ))}
          </div>
        </CEETournamentSection>
      ))}
      {shown.length || later || unlocked ? null : (
        <CEETournamentEmpty
          icon={CalendarClock}
          action={
            show === "open" ? (
              <Button asChild variant="outline">
                <Link to={tournamentManagePath(view.id, "format")}>去排赛制</Link>
              </Button>
            ) : undefined
          }
        >
          {show === "open"
            ? "排好赛制之后，能安排的对局会列在这里。"
            : `没有${TOURNAMENT_MANAGE_STATUS_TEXT[show]}的对局。`}
        </CEETournamentEmpty>
      )}
      {unlocked ? (
        <CEETournamentEmpty
          icon={Lock}
          action={
            <Button asChild variant="outline">
              <Link to={tournamentManagePath(view.id, "format")}>去锁定赛制</Link>
            </Button>
          }
        >
          整个赛制锁定之后，才能安排赛程里的对局。
        </CEETournamentEmpty>
      ) : null}
      {later && !unlocked ? (
        <p className="text-sm text-muted-foreground tabular-nums">{later}</p>
      ) : null}
      <ChosenBar
        count={chosen.size}
        onArrange={(event) => setArranging({ open: true, origin: originOfEvent(event) })}
        onClear={() => setPicked(new Set())}
      />
      <CEETournamentBatchDialog
        {...arranging}
        rows={ready.filter(({ key }) => chosen.has(key))}
        onClose={() => setArranging((current) => ({ ...current, open: false }))}
        onDone={() => setPicked(new Set())}
      />
      <CEETournamentExhibitionDialog
        {...adding}
        onClose={() => setAdding((current) => ({ ...current, open: false }))}
      />
    </div>
  );
}
