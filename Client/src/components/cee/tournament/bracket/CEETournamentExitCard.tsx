import { motion } from "framer-motion";
import { CircleCheck, CircleX } from "lucide-react";
import { listItem } from "@/lib/motion/Choreography";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 瑞士轮里打满胜场或负场的几方：战绩、去向与名字，有积分的写在名字右边。 */
export function CEETournamentExitCard({
  record,
  label,
  advanced,
  rows,
}: {
  record: string;
  /** 去哪里；去处都一样时不写，只写战绩。 */
  label: string | null;
  advanced: boolean;
  rows: ReadonlyArray<{ entrantId: string; points?: number | null }>;
}) {
  const { entrants, own } = useCEETournamentScope();
  const passed = label !== null && advanced;
  const Icon = advanced ? CircleCheck : CircleX;
  return (
    <section
      className={cn(
        "space-y-1 rounded-md border px-3 py-2",
        passed ? "border-success/40 bg-success/10" : "border-border bg-muted/40"
      )}
    >
      <h5
        className={cn(
          "flex items-center gap-1.5 text-sm font-semibold tabular-nums",
          passed ? "text-success" : !advanced && "text-muted-foreground"
        )}
      >
        {label === null ? null : <Icon aria-hidden="true" className="size-4 shrink-0" />}
        {record}
        {label === null ? null : <span className="ml-auto">{label}</span>}
      </h5>
      <ul className="space-y-1">
        {rows.map(({ entrantId, points = null }) => (
          <motion.li
            key={entrantId}
            variants={listItem}
            initial="initial"
            animate="animate"
            data-entrant={entrantId}
            className={cn(
              "flex items-baseline gap-2 rounded-sm px-1 text-sm",
              !advanced && "text-muted-foreground",
              own.has(entrantId) && "font-semibold"
            )}
          >
            <span className="min-w-0 truncate">{entrants.get(entrantId)?.name}</span>
            {points === null ? null : (
              <span className="ml-auto shrink-0 font-serif text-muted-foreground tabular-nums">
                {points}
              </span>
            )}
          </motion.li>
        ))}
      </ul>
    </section>
  );
}
