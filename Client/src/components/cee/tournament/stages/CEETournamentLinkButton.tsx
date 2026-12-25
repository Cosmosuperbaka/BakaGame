import type { ComponentProps } from "react";
import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { iconTappable } from "@/lib/motion/Feedback";
import { cn } from "@/lib/Utils";

/** 骑在阶段卡右缘的加号：点一下在后面接一个新阶段；画布上还能按住拖到别的卡上，接过去。 */
export function CEETournamentLinkButton({
  name,
  pulling = false,
  ...handle
}: {
  name: string;
  pulling?: boolean;
} & Pick<
  ComponentProps<typeof motion.button>,
  "onClick" | "onKeyDown" | "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel"
>) {
  return (
    <motion.button
      type="button"
      {...iconTappable}
      aria-label={`在「${name}」后面接一个阶段`}
      {...handle}
      className={cn(
        "cee-port absolute flex size-6 cursor-pointer touch-none items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm transition-colors hover:border-primary/50 hover:text-primary",
        pulling && "border-primary text-primary"
      )}
    >
      <Plus aria-hidden="true" className="size-3.5" />
    </motion.button>
  );
}
