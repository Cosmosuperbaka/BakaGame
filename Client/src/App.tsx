import { RouterProvider } from "react-router/dom";
import { MotionConfig } from "framer-motion";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { VersionUpdateNotice } from "@/components/VersionUpdateNotice";
import type { AppRouter } from "@/AppRouter";

/** 路由实例由入口创建一次再传进来；测试按各自的地址新建，互不共享历史记录。 */
function App({ router }: { router: AppRouter }) {
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <VersionUpdateNotice>
          {/* 路由已在拍快照之前取好页面。页内还有 Suspense 时立即提交占位，
              避免 React 等待子组件、浏览器又在等这次 DOM 更新，直到原生过渡超时。 */}
          <RouterProvider router={router} useTransitions={false} />
        </VersionUpdateNotice>
      </TooltipProvider>
    </MotionConfig>
  );
}

export default App;
