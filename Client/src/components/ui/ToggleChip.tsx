import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { tappable } from "@/lib/motion/Feedback";
import { cn } from "@/lib/Utils";

const CHIP = "rounded-full border px-3 py-1 text-xs";
const PRESSED = "border-primary/40 bg-primary/10 font-medium text-primary";

/**
 * 可按下的胶囊：`aria-pressed` 表达选中，用于多选。选中是主色浅底与描边；
 * 未选是虚线描边，悬停时描边变实。`idleClassName` 只覆盖未选态（例如暗色弹窗底上要更醒目的虚线色）。
 */
export function ToggleChip({
  pressed,
  onPressedChange,
  idleClassName = "border-border",
  children,
}: {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  idleClassName?: string;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      {...tappable}
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        CHIP,
        "transition-colors",
        pressed
          ? PRESSED
          : cn(
              "border-dashed bg-transparent text-muted-foreground hover:border-solid hover:text-foreground",
              idleClassName
            )
      )}
    >
      {children}
    </motion.button>
  );
}

/** 选中了、但此刻不许取消的一枚：和旁边选中的一个样子，只是按不动。 */
export function LockedChip({ children }: { children: ReactNode }) {
  return <span className={cn(CHIP, PRESSED)}>{children}</span>;
}
