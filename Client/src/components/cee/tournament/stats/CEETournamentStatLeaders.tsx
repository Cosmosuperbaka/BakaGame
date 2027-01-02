import type { MouseEvent } from "react";
import { motion } from "framer-motion";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { METRIC_TEXT, ratingName, type Ranked, type statLeaders } from "@/lib/tournament/Stats";
import { cn } from "@/lib/Utils";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

type Leader = ReturnType<typeof statLeaders>[number];
type OnOpen = (row: Ranked["row"], event: MouseEvent) => void;

const VALUE_CLASS = "block py-1 font-serif text-3xl leading-tight font-semibold tabular-nums";
const NAME_CLASS = "block truncate font-serif text-base font-semibold";
const LIST_CLASS = "space-y-0.5 pt-2 text-xs text-muted-foreground tabular-nums";

/** 一个人领先：把他放大，后两名跟在下面。 */
function Single({ metric, top: [first, ...rest], onOpen }: Leader & { onOpen: OnOpen }) {
  return (
    <>
      <button
        type="button"
        className="cee-leader-button block w-full cursor-pointer text-left"
        onClick={(event) => onOpen(first!.row, event)}
      >
        <span className={VALUE_CLASS}>
          <CEETournamentMetricValue metric={metric} value={first!.value} />
        </span>
        <span className={NAME_CLASS}>{first!.row.name}</span>
        {first!.row.note ? (
          <span className="block truncate text-xs text-muted-foreground">{first!.row.note}</span>
        ) : null}
      </button>
      <ol className={cn(LIST_CLASS, "max-sm:hidden")}>
        {rest.map(({ row, value }) => (
          <li key={row.id} className="flex gap-2">
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            <CEETournamentMetricValue metric={metric} value={value} />
          </li>
        ))}
      </ol>
    </>
  );
}

/** 几个人一样多：不单把谁放大，名字挨个列，各自点得开。 */
function Tied({ metric, tied, top, onOpen }: Leader & { onOpen: OnOpen }) {
  return (
    <>
      <p className={VALUE_CLASS}>
        <CEETournamentMetricValue metric={metric} value={top[0]!.value} />
      </p>
      <p className={NAME_CLASS}>{tied} 人并列</p>
      <ul className={LIST_CLASS}>
        {top.slice(0, tied).map(({ row }) => (
          <li key={row.id}>
            <button
              type="button"
              className="cee-leader-button block w-full cursor-pointer truncate text-left"
              onClick={(event) => onOpen(row, event)}
            >
              {row.name}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 各项领跑：每项最突出的一个人放大；并列第一的写明几人并列。 */
export function CEETournamentStatLeaders({
  leaders,
  modern,
  onOpen,
}: {
  leaders: readonly Leader[];
  /** 用的是 Rating1.1。 */
  modern: boolean;
  onOpen: OnOpen;
}) {
  return (
    <motion.ul
      variants={listContainer(leaders.length)}
      initial="initial"
      animate="animate"
      className="cee-leaders"
    >
      {leaders.map((leader) => (
        <motion.li key={leader.metric} variants={listItem} className="cee-leader min-w-0 font-ui">
          <h4 className="text-sm text-muted-foreground">
            {leader.metric === "rating" ? ratingName(modern) : METRIC_TEXT[leader.metric]}
          </h4>
          {leader.tied > 1 ? (
            <Tied {...leader} onOpen={onOpen} />
          ) : (
            <Single {...leader} onOpen={onOpen} />
          )}
        </motion.li>
      ))}
    </motion.ul>
  );
}
