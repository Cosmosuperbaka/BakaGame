import type { ReactNode, RefObject } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { phaseSwap } from "@/lib/motion/Choreography";

/**
 * 盖住整页的放映：底下的房间不离开、不断线，合上就回到原处。
 * 布局动画另起一组，放映里的玩家行、记分牌不会和底下房间里的同一个人连在一起飞。
 */
export function ReplayOverlay({
  open,
  title,
  onClose,
  trigger,
  instant = false,
  children,
}: {
  open: boolean;
  /** 读屏念出的名字。 */
  title: string;
  onClose: () => void;
  /** 打开它的那枚按钮，合上后焦点回到这里。 */
  trigger: RefObject<HTMLElement | null>;
  /** 第一帧就盖严、不演入场：底下那一页写着结果，不能先露出来。 */
  instant?: boolean;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AnimatePresence>
        {open ? (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Content
              asChild
              aria-describedby={undefined}
              // 焦点落在放映本身，不落在头一枚「退出回放」上：否则一按空格就退出去了。
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement).focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                trigger.current?.focus();
              }}
            >
              <motion.div
                variants={phaseSwap}
                initial={instant ? false : "initial"}
                animate="animate"
                exit="exit"
                className="fixed inset-0 z-modal bg-background outline-none"
              >
                <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
                <LayoutGroup id="replay">{children}</LayoutGroup>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        ) : null}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
