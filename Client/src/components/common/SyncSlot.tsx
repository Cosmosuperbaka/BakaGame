import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CircleAlert, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";

/**
 * 服务端状态就绪之前的占位：连接中是一块呼吸的骨架加一行字，请求失败换成说明与重试。
 * 两态同一块固定高度、叠在同一格里交叉显影，来回切换时下方不跳。
 * 外层是常驻的 status 区：失败说明换上来时读屏会读到，焦点不被挪走。
 */
export function SyncSlot({
  failure,
  retrying = false,
  connectingText,
  placeholder,
  onRetry,
}: {
  /** 失败时的一句结论；null 表示还在连接。 */
  failure: string | null;
  retrying?: boolean;
  connectingText: string;
  /** 取到以后是一列卡片的，给一份同样排法的骨架；说明只留给读屏。 */
  placeholder?: ReactNode;
  onRetry: () => void;
}) {
  return (
    <div role="status" className={cn("grid", placeholder ? "min-h-40" : "h-40")}>
      <AnimatePresence initial={false}>
        {failure ? (
          <motion.div
            key="failed"
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border bg-muted/40 px-6 text-center [grid-area:1/1]"
          >
            <p className="flex items-center gap-1.5 text-sm text-destructive">
              <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
              {failure}
            </p>
            <Button variant="outline" size="sm" loading={retrying} onClick={onRetry}>
              {/* 在途由按钮自己的转圈表示，刷新图标让位：两枚旋转图标并排读不出哪个在转。 */}
              {retrying ? null : <RotateCw aria-hidden="true" />}
              重试
            </Button>
          </motion.div>
        ) : (
          <motion.div
            key="connecting"
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn(
              "relative [grid-area:1/1]",
              !placeholder && "flex items-center justify-center"
            )}
          >
            {/* 呼吸只落在底板上：文字不跟着明暗起伏，减弱动效下底板静止、文字照常说明状态。 */}
            {placeholder ?? (
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-md bg-muted motion-safe:animate-breathe"
              />
            )}
            <p className={placeholder ? "sr-only" : "relative text-sm text-muted-foreground"}>
              {connectingText}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
