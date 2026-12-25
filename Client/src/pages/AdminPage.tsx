import { useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ShieldCheck, ShieldOff, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BackToHomeButton } from "@/components/common/BackToHomeButton";
import { Spinner } from "@/components/ui/Spinner";
import { Tabs, TabsKeepAlive } from "@/components/ui/Tabs";
import { Seo } from "@/components/common/Seo";
import { LoginDialog } from "@/components/account/LoginDialog";
import { AdminNav } from "@/components/admin/AdminNav";
import { AntiCheatPanel } from "@/components/admin/AntiCheatPanel";
import { AuditPanel } from "@/components/admin/AuditPanel";
import { BangumiMirrorPanel } from "@/components/admin/BangumiMirrorPanel";
import { FeedbackPanel } from "@/components/admin/FeedbackPanel";
import { GamesPanel } from "@/components/admin/GamesPanel";
import { OverviewPanel } from "@/components/admin/OverviewPanel";
import { RoomsPanel } from "@/components/admin/RoomsPanel";
import { RuntimeSettingsPanel } from "@/components/admin/RuntimeSettingsPanel";
import { StatusEventsPanel } from "@/components/admin/StatusEventsPanel";
import { TournamentsPanel } from "@/components/admin/TournamentsPanel";
import { UsersPanel } from "@/components/admin/UsersPanel";
import { useAddressMemory } from "@/hooks/UseAddressMemory";
import { useAdminIdlePrefetch } from "@/hooks/UseAdminIdlePrefetch";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { useScrollMemory } from "@/hooks/UseScrollMemory";
import { ADMIN_TABS, type AdminTab } from "@/lib/AdminQueries";
import { useAccountStore } from "@/stores/UseAccountStore";

// 面板元素建一次就不再换：切标签时藏着的与露出来的面板都不必重新渲染，切回去只剩显示那一步。
const PANELS: Record<AdminTab, ReactNode> = {
  overview: <OverviewPanel />,
  rooms: <RoomsPanel />,
  games: <GamesPanel />,
  tournaments: <TournamentsPanel />,
  users: <UsersPanel />,
  feedback: <FeedbackPanel />,
  anticheat: <AntiCheatPanel />,
  statusEvents: <StatusEventsPanel />,
  runtime: <RuntimeSettingsPanel />,
  bangumi: <BangumiMirrorPanel />,
  audit: <AuditPanel />,
};

/** 当前标签在地址栏的 `?tab=` 里，认不出的值一律回概览。 */
const useAdminTab = (): AdminTab => {
  const requested = useSearchParams()[0].get("tab");
  return ADMIN_TABS.find((tab) => tab === requested) ?? "overview";
};

/** 返回主页与页名：窄屏一行，宽屏叠在导航上方。 */
function AdminHeading() {
  const navigate = usePageNavigate();
  return (
    <header className="flex items-center gap-3 py-3 lg:grid lg:justify-items-start lg:gap-1 lg:px-3 lg:pb-3 lg:pt-0">
      <BackToHomeButton onClick={() => void navigate("/")} />
      <h1 className="text-lg font-bold sm:text-xl">管理后台</h1>
    </header>
  );
}

/** 未登录、无权限与账号系统未启用时的居中提示。 */
function Gate({
  title,
  icon: Icon = ShieldCheck,
  children,
}: {
  title: string;
  /** 拒绝类提示用划掉的盾牌：带勾的盾牌读作「已通过」，与「没有权限」「未启用」意思相反。 */
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto grid max-w-sm justify-items-center gap-3 py-20 text-center">
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </div>
  );
}

/** 还不能进后台时的页面：抬头照旧，正文是一句说明。 */
function AdminGate() {
  const status = useAccountStore((state) => state.status);
  const [loginOpen, setLoginOpen] = useState(false);

  let body: ReactNode;
  if (status === "loading") {
    body = (
      <div role="status" className="flex justify-center py-20">
        <Spinner className="size-5 text-muted-foreground" />
        <span className="sr-only">加载中</span>
      </div>
    );
  } else if (status === "unavailable") {
    body = (
      <Gate title="账号系统没有启用" icon={ShieldOff}>
        <p className="text-sm text-muted-foreground">
          这个环境没有接数据库，不能登录，也就进不了后台。
        </p>
      </Gate>
    );
  } else if (status === "guest") {
    body = (
      <Gate title="请先登录">
        <p className="text-sm text-muted-foreground">管理后台只对管理员开放。</p>
        <Button type="button" onClick={() => setLoginOpen(true)}>
          登录
        </Button>
        <LoginDialog open={loginOpen} onOpenChange={setLoginOpen} />
      </Gate>
    );
  } else {
    body = (
      <Gate title="没有访问权限" icon={ShieldOff}>
        <p className="text-sm text-muted-foreground">当前账号不是管理员。</p>
      </Gate>
    );
  }
  return (
    <>
      <AdminHeading />
      <main>{body}</main>
    </>
  );
}

/** 切标签。每个标签记着自己离开时的地址，切回去筛选还在；从别的页跳过来时以跳的为准。 */
function useTabSwitch(tab: AdminTab) {
  const navigate = useNavigate();
  const lastAddress = useAddressMemory(tab);
  return (next: string) =>
    void navigate(lastAddress(next) ?? (next === "overview" ? "/admin" : `/admin?tab=${next}`), {
      replace: true,
      // 路由默认把跳转放进过渡更新，机器忙的时候会一片片慢慢渲染；点标签是直接操作，要当场就换。
      flushSync: true,
    });
}

function AdminTabs() {
  const tab = useAdminTab();
  const switchTab = useTabSwitch(tab);
  const wide = useMinWidth("lg");
  useAdminIdlePrefetch();
  return (
    <Tabs
      value={tab}
      orientation={wide ? "vertical" : "horizontal"}
      onValueChange={switchTab}
      className="overflow-x-visible lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-x-10"
    >
      {/* 宽屏抬头与导航合成一列粘在左侧；窄屏抬头随页面滚走，只有标签条粘在顶上。 */}
      <div className="max-lg:contents lg:sticky lg:top-0 lg:self-start lg:py-8">
        <AdminHeading />
        <div className="max-lg:sticky max-lg:top-0 max-lg:z-sticky max-lg:-mx-6 max-lg:bg-background max-lg:px-6 md:max-lg:-mx-10 md:max-lg:px-10">
          <AdminNav current={tab} vertical={wide} />
        </div>
      </div>
      <main className="min-w-0 pb-12 pt-5 lg:pt-8">
        {ADMIN_TABS.map((value) => (
          <TabsKeepAlive key={value} value={value}>
            {PANELS[value]}
          </TabsKeepAlive>
        ))}
      </main>
    </Tabs>
  );
}

/** 管理后台（`/admin`）：页面本身不设权限，数据全部经服务端按管理员身份校验。 */
function AdminPage() {
  const profile = useAccountStore((state) => (state.status === "signedIn" ? state.profile : null));
  const scrollerRef = useScrollMemory<HTMLDivElement>(useAdminTab());
  return (
    <div
      ref={scrollerRef}
      className="scrollbar-hidden h-full min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      <Seo
        path="/admin"
        title="管理后台 - BakaGame"
        description="BakaGame 管理后台"
        indexable={false}
      />
      <div className="mx-auto w-full max-w-6xl px-6 md:px-10">
        {/* 换了管理员账号就整个重来：上一位的筛选、打开过的标签都不留。 */}
        {profile?.role === "admin" ? <AdminTabs key={profile.id} /> : <AdminGate />}
      </div>
    </div>
  );
}

export default AdminPage;
