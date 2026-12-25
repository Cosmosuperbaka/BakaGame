import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, CircleAlert, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { popover } from "@/lib/motion/Choreography";
import type { StageNoteKind, StageNotes } from "@/lib/tournament/StageCards";
import { cn } from "@/lib/Utils";

const KINDS = ["save", "start", "optional"] as const;
const KIND_TEXT: Record<StageNoteKind, string> = {
  save: "改好才能保存",
  start: "补齐才能开打",
  optional: "可以先不管",
};

/** 工具条上的「几处要处理、几处提醒」：点开逐条列出，点哪一条就去改哪个阶段。 */
export function CEETournamentStageNotes({
  notes,
  onGo,
}: {
  notes: StageNotes;
  /** 去这个阶段；不属于哪个阶段的是 null。 */
  onGo: (stageId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const must = notes.save.length + notes.start.length;
  const optional = notes.optional.length;
  if (!must && !optional) return null;
  const Icon = notes.save.length ? CircleAlert : TriangleAlert;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="sm" className="tabular-nums">
          <Icon
            aria-hidden="true"
            className={notes.save.length ? "text-destructive" : "text-warning"}
          />
          {must ? <span>{must} 处要处理</span> : null}
          {optional ? (
            <span className={cn(must && "text-muted-foreground")}>{optional} 处提醒</span>
          ) : null}
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <AnimatePresence>
        {open ? (
          <Popover.Portal forceMount>
            <Popover.Content
              forceMount
              side="bottom"
              align="start"
              sideOffset={4}
              collisionPadding={12}
              asChild
            >
              <motion.div
                variants={popover}
                initial="initial"
                animate="animate"
                exit="exit"
                aria-label="要处理的和提醒"
                className="cee-notes z-popover scrollbar-hidden origin-(--radix-popover-content-transform-origin) overflow-y-auto floating-surface p-1.5 shadow-md"
              >
                {KINDS.map((kind) =>
                  notes[kind].length ? (
                    <section key={kind} className="py-1">
                      <h3 className="px-2.5 py-1 font-ui text-xs text-muted-foreground">
                        {KIND_TEXT[kind]}
                      </h3>
                      <ul>
                        {notes[kind].map(({ stageId, name, message }) => (
                          <li key={`${stageId} ${message}`}>
                            <button
                              type="button"
                              className="flex min-h-10 w-full cursor-pointer items-baseline gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent/40"
                              onClick={() => {
                                setOpen(false);
                                onGo(stageId);
                              }}
                            >
                              <span className="shrink-0 font-semibold">{name}</span>
                              <span
                                className={cn(
                                  "min-w-0",
                                  kind === "save" ? "text-destructive" : "text-muted-foreground"
                                )}
                              >
                                {message}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null
                )}
              </motion.div>
            </Popover.Content>
          </Popover.Portal>
        ) : null}
      </AnimatePresence>
    </Popover.Root>
  );
}
