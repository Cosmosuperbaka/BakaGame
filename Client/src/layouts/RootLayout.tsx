import { Suspense, useEffect } from "react";
import { Outlet } from "react-router";
import { PageControlHost } from "@/components/common/PageControlHost";
import { PageLoadingFallback } from "@/components/common/PageLoadingFallback";
import { SnowBackdrop } from "@/components/common/snow/SnowSlots";
import { useAccountBootstrap } from "@/hooks/UseAccountBootstrap";
import { usePageTransitionDirection } from "@/hooks/UsePageTransition";
import { useShellParentBack } from "@/hooks/UseShellBack";
import { connectSiteSocket } from "@/lib/SiteWs";

/** 全部页面的根布局：把页面过渡方向写到根元素、引导账号状态，页面本身由子路由渲染。 */
export function RootLayout() {
  usePageTransitionDirection();
  useShellParentBack();
  useAccountBootstrap();
  // 站点通道在根布局建连：首页就有 ws（不必先进某个游戏），Agent 活动与页面接管才有落点。
  useEffect(() => connectSiteSocket(), []);
  return (
    <>
      {/* 标签页接管的执行端与接管层：只在人类把配对码交给 Agent 之后才有动作。 */}
      <PageControlHost />
      <SnowBackdrop />
      <Suspense fallback={<PageLoadingFallback />}>
        <Outlet />
      </Suspense>
    </>
  );
}
