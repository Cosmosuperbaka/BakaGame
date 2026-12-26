import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { OverlayBackdrop } from "@/components/ui/OverlayBackdrop";
import { Spinner } from "@/components/ui/Spinner";
import { collapsible, popover } from "@/lib/motion/Choreography";
import type { ServerRestartPhase } from "@/stores/room/RoomCoreSlice";

/** 等待超过该时长仍未恢复时，温和展开刷新与返回首页的兜底入口。 */
export const SERVER_RESTART_SLOW_MS = 20_000;

interface ServerRestartCopy {
  title: string;
  description: string;
  status: string;
}

function restartCopy(
  phase: ServerRestartPhase,
  connected: boolean,
  inRoom: boolean
): ServerRestartCopy {
  if (phase === "restoring") {
    return {
      title: inRoom ? "正在恢复房间" : "正在恢复连接",
      description: inRoom
        ? "服务已重新上线，正在重新接入房间并同步状态。"
        : "服务已重新上线，正在同步页面状态。",
      status: "已重新连接，马上回来…",
    };
  }
  return {
    title: "服务器正在重启",
    description: inRoom
      ? "对局状态已自动保存，重启完成后会自动回到房间，请稍候。"
      : "重启通常只需几秒钟，完成后会自动恢复连接，请稍候。",
    status: connected ? "正在保存状态并等待服务重启…" : "等待服务重新上线…",
  };
}

const preventDismiss = (event: Event) => {
  event.preventDefault();
};

export interface ServerRestartOverlayProps {
  phase: ServerRestartPhase | null;
  connected: boolean;
  inRoom: boolean;
  onGoHome: () => void;
  onReload?: () => void;
  slowAfterMs?: number;
}

/**
 * 服务端重启全屏等待层：覆盖房间/大厅并阻止误操作，等重启完成且自动回座后再收起。
 * 使用 Radix Dialog 锁定背景交互与焦点，但禁用 Esc 与点遮罩关闭，避免误关停留在不可用现场。
 */
export function ServerRestartOverlay({
  phase,
  connected,
  inRoom,
  onGoHome,
  onReload,
  slowAfterMs = SERVER_RESTART_SLOW_MS,
}: ServerRestartOverlayProps) {
  return (
    <DialogPrimitive.Root open={phase !== null}>
      <AnimatePresence>
        {phase ? (
          <ServerRestartContent
            key="restart"
            phase={phase}
            connected={connected}
            inRoom={inRoom}
            onGoHome={onGoHome}
            onReload={onReload}
            slowAfterMs={slowAfterMs}
          />
        ) : null}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

function ServerRestartContent({
  phase,
  connected,
  inRoom,
  onGoHome,
  onReload,
  slowAfterMs,
}: Omit<ServerRestartOverlayProps, "phase" | "slowAfterMs"> & {
  phase: ServerRestartPhase;
  slowAfterMs: number;
}) {
  const [slow, setSlow] = useState(slowAfterMs <= 0);

  useEffect(() => {
    if (slowAfterMs <= 0) return;
    const timer = window.setTimeout(() => setSlow(true), slowAfterMs);
    return () => window.clearTimeout(timer);
  }, [slowAfterMs]);

  const copy = restartCopy(phase, connected, inRoom);
  const handleReload = () => {
    if (onReload) {
      onReload();
      return;
    }
    window.location.reload();
  };

  return (
    <DialogPrimitive.Portal forceMount>
      <div className="relative z-modal">
        <DialogPrimitive.Overlay forceMount asChild>
          <OverlayBackdrop placement="viewport" />
        </DialogPrimitive.Overlay>
        <DialogPrimitive.Content
          forceMount
          asChild
          role="alertdialog"
          aria-busy="true"
          onEscapeKeyDown={preventDismiss}
          onPointerDownOutside={preventDismiss}
          onInteractOutside={preventDismiss}
        >
          <motion.div
            variants={popover}
            initial="initial"
            animate="animate"
            exit="exit"
            className="fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-md border bg-popover p-6 text-center text-popover-foreground shadow-lg outline-none"
          >
            <div className="flex flex-col items-center gap-3">
              <Spinner className="size-8 text-primary" />
              <div className="space-y-1.5">
                <DialogPrimitive.Title className="text-lg font-semibold leading-snug">
                  {copy.title}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-sm text-muted-foreground">
                  {copy.description}
                </DialogPrimitive.Description>
              </div>
              <p
                role="status"
                aria-live="polite"
                className="flex items-center justify-center gap-2 pt-1 text-xs text-muted-foreground"
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary motion-safe:animate-breathe"
                />
                <span>{copy.status}</span>
              </p>
            </div>
            <AnimatePresence initial={false}>
              {slow ? (
                <motion.div
                  key="slow-fallback"
                  variants={collapsible}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="mt-5 border-t pt-4"
                >
                  <p className="text-xs text-muted-foreground">
                    等待时间比平时久，可能更新仍在继续或遇到异常。你可以继续等待，或刷新页面重试；若长时间不可用，请加入
                    QQ 群反馈。
                  </p>
                  <div className="mt-3 flex items-center justify-center gap-2">
                    <Button variant="outline" size="sm" className="gap-1.5" onClick={handleReload}>
                      <RefreshCw className="size-3.5" />
                      刷新页面
                    </Button>
                    <Button variant="ghost" size="sm" onClick={onGoHome}>
                      返回首页
                    </Button>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </motion.div>
        </DialogPrimitive.Content>
      </div>
    </DialogPrimitive.Portal>
  );
}
