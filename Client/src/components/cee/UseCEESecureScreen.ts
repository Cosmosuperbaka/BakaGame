import { useLayoutEffect } from "react";
import { setSecureScreen } from "@/lib/BakaChannel";

/**
 * 只在进行中的反作弊对局保护窗口。阶段切换时在绘制前通知壳，及时放开结算画面。
 * 必须由「与该画面同时在树上」的组件调用：路由层的兄弟页不会同时挂载，放错页面就静默失效。
 * 关闭放在清理里，卸载、切房与开关翻转都会恢复；网页环境没有壳对象，底层静默跳过。
 */
export function useCEESecureScreen(enabled: boolean) {
  useLayoutEffect(() => {
    const release = () => setSecureScreen(false);
    if (!enabled) {
      release();
      return;
    }
    setSecureScreen(true);
    // 整页退出或刷新可能不经过 React 卸载，不能把窗口保护带到新页面。
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [enabled]);
}
