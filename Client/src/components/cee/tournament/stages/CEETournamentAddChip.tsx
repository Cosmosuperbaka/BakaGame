import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { tappable } from "@/lib/motion/Feedback";

/** 点一下就加进来的虚线小牌：待排的参赛方、可以接的来源。 */
export function CEETournamentAddChip({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      {...tappable}
      onClick={onClick}
      className="flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-dashed px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-solid hover:text-foreground"
    >
      <Plus aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{children}</span>
    </motion.button>
  );
}
