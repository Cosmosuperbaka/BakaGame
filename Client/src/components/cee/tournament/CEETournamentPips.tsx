import { motion } from "framer-motion";
import { pipSettle } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";

/** 多局制赢下了几局：一局一个圆点，先攒满的一方拿下整场。 */
export function CEETournamentPips({
  name,
  wins,
  bestOf,
  small = false,
}: {
  /** 哪一方，给读屏。 */
  name: string;
  wins: number;
  bestOf: number;
  /** 卡片的一行里：点小一号。 */
  small?: boolean;
}) {
  const needed = Math.ceil(bestOf / 2);
  return (
    <span
      role="img"
      aria-label={`${name}赢了 ${wins} 局，先赢 ${needed} 局获胜`}
      className={cn("flex shrink-0", small ? "gap-1" : "gap-1.5")}
    >
      {Array.from({ length: needed }, (_, index) => (
        <motion.span
          key={`${index}-${index < wins}`}
          initial={index < wins ? pipSettle.initial : false}
          animate={pipSettle.animate}
          transition={pipSettle.transition}
          className={cn(
            "cee-pip shrink-0 rounded-full border",
            small ? "size-2" : "size-2.5",
            index < wins ? "border-foreground/70 bg-foreground/70" : "border-foreground/30"
          )}
        />
      ))}
    </span>
  );
}
