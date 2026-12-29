import { motion } from "framer-motion";
import type { CEETournamentStageView } from "@bakagame/shared";
import { shareCEETournament } from "@bakagame/shared/values";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { groupTitles } from "@/lib/tournament/Labels";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 分组阶段：各组名单。抽签抽到一半时，没揭晓的位置留着。 */
export function CEETournamentGroups({
  stage,
  stacked = false,
}: {
  stage: CEETournamentStageView;
  /** 嵌入跨阶段完整流程图时竖排各组。 */
  stacked?: boolean;
}) {
  const { view, entrants, own } = useCEETournamentScope();
  if (stage.format.kind !== "split") return null;
  const sizes = shareCEETournament(stage.seats.length, stage.format.groups);
  const known: readonly (readonly (string | null)[])[] = stage.groups.length
    ? stage.groups
    : (stage.draws[0]?.groups ?? []);
  const titles = groupTitles(stage.id, sizes, view.stages);
  return (
    <div className={stacked ? "flex flex-col gap-3" : "cee-groups grid gap-4"}>
      {sizes.map((size, group) => (
        <section
          key={group}
          data-group={group}
          className="overflow-hidden rounded-md border bg-card shadow-sm"
        >
          <h4 className="border-b px-4 py-2 font-serif text-base font-semibold">{titles[group]}</h4>
          <motion.ol
            variants={listContainer(size)}
            initial="initial"
            animate="animate"
            className="py-1"
          >
            {Array.from({ length: size }, (_, index) => {
              const id = known[group]?.[index] ?? null;
              return (
                <motion.li
                  key={id ?? index}
                  variants={listItem}
                  className="relative flex items-center gap-3 px-4 py-1.5 text-sm"
                >
                  {id && own.has(id) ? <CEETournamentOwnMark className="inset-y-1 left-0" /> : null}
                  <span className="w-4 shrink-0 font-serif text-xs text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  {/* 没抽到人的签位只有编号，行高照旧。 */}
                  <span className="min-w-0 truncate">{id ? entrants.get(id)?.name : "\u00a0"}</span>
                </motion.li>
              );
            })}
          </motion.ol>
        </section>
      ))}
    </div>
  );
}
