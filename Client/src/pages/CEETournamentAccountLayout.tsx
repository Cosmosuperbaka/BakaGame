import { ArrowLeft } from "lucide-react";
import { Link, Outlet } from "react-router";
import { AccountButton, AccountDialogs } from "@/components/account/AccountEntry";
import { Button } from "@/components/ui/Button";
import { useAccountStore } from "@/stores/UseAccountStore";

/** Reuse site login; switching accounts remounts and clears private enrollment state. */
export default function CEETournamentAccountLayout() {
  const status = useAccountStore((state) => state.status);
  const userId = useAccountStore((state) => state.profile?.id);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="mx-auto flex w-full max-w-4xl shrink-0 items-center justify-between gap-4 border-b px-4 py-3 sm:px-8">
        <Button asChild variant="ghost" size="sm">
          <Link to="/">
            <ArrowLeft />
            返回首页
          </Link>
        </Button>
        <AccountButton />
      </header>
      <div
        role="region"
        aria-label="赛事管理内容"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {status === "signedIn" && userId ? (
          <Outlet key={userId} />
        ) : (
          <p role="status" className="mx-auto max-w-3xl p-6 text-muted-foreground">
            {status === "loading"
              ? "正在确认登录状态…"
              : "请先使用本站账号登录，才能查看或管理报名。"}
          </p>
        )}
      </div>
      <AccountDialogs />
    </div>
  );
}
