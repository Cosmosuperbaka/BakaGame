import { useEffect, useId, useState, type CSSProperties } from "react";
import { LayoutGroup, motion, useReducedMotion } from "framer-motion";
import type { CEETournamentDrawView, CEETournamentStageView } from "@bakagame/shared";
import { ceeTournamentDrawOrder } from "@bakagame/shared/values";
import { slipFlip } from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import {
  drawColumns,
  drawGroups,
  drawPots,
  drawRule,
  type DrawGroup,
} from "@/lib/tournament/Draws";
import { drawsPlaces, drawTitle } from "@/lib/tournament/Labels";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentDrawTable } from "./CEETournamentDrawTable";
import "../CEETournament.css";

/** 已经落位几签：进来时揭晓过的直接在位，之后每来一签先在台上亮一会儿，看清是谁再落下去。 */
function useLanded(revealed: number): number {
  const still = useReducedMotion();
  const [landed, setLanded] = useState(revealed);
  useEffect(() => {
    if (landed >= revealed) return;
    const timer = setTimeout(() => setLanded(revealed), slipFlip.hold * 1000);
    return () => clearTimeout(timer);
  }, [landed, revealed]);
  return still ? revealed : Math.max(landed, revealed - 1);
}

function Pool({
  draw,
  stage,
  drawn,
  active,
}: {
  draw: CEETournamentDrawView;
  stage: CEETournamentStageView;
  drawn: ReadonlySet<string | null>;
  /** 正在抽第几档，从 0 起；没在抽、或不分档时没有。 */
  active: number | undefined;
}) {
  const { entrants, own } = useCEETournamentScope();
  const pots = drawPots(draw, stage);
  if (!draw.pool.length)
    return <p className="text-sm text-muted-foreground">前面打完、人齐了才知道有谁来抽。</p>;
  const tiered = pots.length > 1;
  return (
    <div
      className="space-y-2"
      style={tiered ? ({ "--cee-pot": pots[0]!.length } as CSSProperties) : undefined}
    >
      {pots.map((ids, pot) => (
        <div key={ids[0]} className={cn(tiered && "cee-pot")}>
          {tiered ? (
            <span
              className={cn(
                "text-sm",
                pot === active ? "font-semibold text-primary" : "text-muted-foreground"
              )}
            >
              第 {pot + 1} 档
            </span>
          ) : null}
          <ul className="cee-pot-entries">
            {ids.map((id) => (
              <li
                key={id}
                data-drawn={drawn.has(id)}
                className={cn(
                  "cee-pot-entry rounded-md border bg-background px-2 py-1 text-center text-sm break-words",
                  own.has(id) && "border-primary/50"
                )}
              >
                {entrants.get(id)?.name}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** 三档宽度下一行各排几个。 */
const columnsOf = (count: number) =>
  ({
    "--cee-cols": drawColumns(count, 2),
    "--cee-cols-md": drawColumns(count, 3),
    "--cee-cols-lg": drawColumns(count, 4),
  }) as CSSProperties;

/** 台下各组（各场）的签位；刚落位的那一格留着底色，下一签要落进去的那一格描出来。 */
function Groups({
  groups,
  draw,
  stage,
  landed,
}: {
  groups: readonly DrawGroup[];
  draw: CEETournamentDrawView;
  stage: CEETournamentStageView;
  landed: number;
}) {
  const { entrants, own } = useCEETournamentScope();
  const order = ceeTournamentDrawOrder(stage.format.kind, draw.groups);
  const places = new Map(order.map(([group, slot], index) => [`${group} ${slot}`, index]));
  if (!groups.length) return null;
  const numbered = drawsPlaces(stage);
  const mark = (place: number) => {
    if (draw.status === "scheduled" || landed === draw.total) return undefined;
    return place === landed ? "next" : place === landed - 1 ? "fresh" : undefined;
  };
  return (
    <ul className={cn("cee-draw-cols", numbered && "flex-1")} style={columnsOf(groups.length)}>
      {groups.map(({ title, slots }, group) => (
        <li key={group} className="cee-draw-group rounded-md border bg-card">
          <h5 className="border-b px-3 py-1 font-serif text-base font-semibold">{title}</h5>
          <ol
            className={cn("p-1.5", numbered && "cee-draw-cols cee-draw-places")}
            style={numbered ? columnsOf(slots.length) : undefined}
          >
            {slots.map((id, slot) => {
              const place = places.get(`${group} ${slot}`) ?? Infinity;
              const seated = place < landed ? id : null;
              return (
                <li key={slot} data-mark={mark(place)} className="cee-draw-slot">
                  <span className="cee-draw-index shrink-0 text-right font-serif text-xs text-muted-foreground tabular-nums">
                    {slot + 1}
                  </span>
                  {seated ? (
                    <motion.span
                      layoutId={seated}
                      transition={spring.settle}
                      className={cn(
                        "cee-draw-name min-w-0 truncate font-serif text-base font-semibold",
                        own.has(seated) && "text-primary"
                      )}
                    >
                      {entrants.get(seated)?.name}
                    </motion.span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ul>
  );
}

/** 抽签台：上面一张签翻开见名字，亮一会儿再落进下面的格子。全场看到的是同一次抽签，抽过不能重来。 */
export function CEETournamentDrawStage({
  draw,
  stage,
}: {
  draw: CEETournamentDrawView;
  stage: CEETournamentStageView;
}) {
  const { view } = useCEETournamentScope();
  const group = useId();
  const landed = useLanded(draw.revealed);
  const order = ceeTournamentDrawOrder(stage.format.kind, draw.groups);
  const groups = drawGroups(draw, stage, view.stages);
  const ids = order.map(([index, slot]) => draw.groups[index]![slot]!);
  const split = stage.format.kind === "split";
  return (
    <LayoutGroup id={group}>
      <section aria-label={drawTitle(draw.round, stage)} className="cee-draw pb-4 font-ui">
        <CEETournamentDrawTable
          draw={draw}
          stage={stage}
          groups={groups}
          order={order}
          ids={ids}
          landed={landed}
        />
        <div className="flex min-w-0 flex-col gap-3">
          <Groups groups={groups} draw={draw} stage={stage} landed={landed} />
          <div
            className={cn(
              "space-y-3 rounded-md border bg-card p-4 shadow-sm",
              !drawsPlaces(stage) && "flex-1"
            )}
          >
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h4 className="font-serif text-lg font-semibold">签池</h4>
              <p className="text-sm text-muted-foreground">{drawRule(stage, draw.round)}</p>
            </div>
            <Pool
              draw={draw}
              stage={stage}
              drawn={new Set(ids.slice(0, landed))}
              // 每一档各组分到一个，抽到第几档就是组里的第几位。
              active={split && draw.status === "drawing" ? order[landed]?.[1] : undefined}
            />
          </div>
        </div>
      </section>
    </LayoutGroup>
  );
}
