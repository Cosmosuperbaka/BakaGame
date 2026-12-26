import { Suspense, useEffect, type ReactNode } from "react";
import { Outlet } from "react-router";
import { ToastViewport, type ToastItem } from "@/components/Toast";
import { PageLoadingFallback } from "@/components/common/PageLoadingFallback";
import { ServerRestartOverlay } from "@/components/common/ServerRestartOverlay";
import { AccountDialogs } from "@/components/account/AccountEntry";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import type { ServerRestartPhase } from "@/stores/room/RoomCoreSlice";
import type { ToastState } from "@/stores/room/ToastSlice";

interface GameLayoutProps {
  /** 玩法自己的连接初始化，返回清理；幂等门闩在运行时里，重复挂载不会叠订阅。 */
  init: () => () => void;
  soundBridge: ReactNode;
  toasts: readonly ToastItem[];
  /** 玩法 store 的提示动作：关闭钮与悬停暂停都落回同一份切片计时。 */
  toastActions: Pick<ToastState, "dismissToast" | "pauseToast" | "resumeToast">;
  serverRestart?: ServerRestartPhase | null;
  connected?: boolean;
  inRoom?: boolean;
}

/** 玩法房间的外壳：连接生命周期、提示音桥、页面出口、通知、账号弹窗与重启等待层的次序只在这里定义一次。 */
export function GameLayout({
  init,
  soundBridge,
  toasts,
  toastActions,
  serverRestart = null,
  connected = false,
  inRoom = false,
}: GameLayoutProps) {
  const navigate = usePageNavigate();
  useEffect(() => init(), [init]);
  return (
    <>
      {soundBridge}
      <Suspense fallback={<PageLoadingFallback />}>
        <Outlet />
      </Suspense>
      <ToastViewport
        toasts={toasts}
        onDismiss={toastActions.dismissToast}
        onPause={toastActions.pauseToast}
        onResume={toastActions.resumeToast}
      />
      <AccountDialogs />
      <ServerRestartOverlay
        phase={serverRestart}
        connected={connected}
        inRoom={inRoom}
        onGoHome={() => void navigate("/")}
      />
    </>
  );
}
