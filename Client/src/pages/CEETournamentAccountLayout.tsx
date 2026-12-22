import { ArrowLeft, Trophy } from "lucide-react";
import { Link, Outlet, useMatch } from "react-router";
import { AccountButton, AccountDialogs } from "@/components/account/AccountEntry";
import { Button } from "@/components/ui/Button";
import { ceeTournamentPath } from "@/config/CEETournamentEntry";
import { useAccountStore } from "@/stores/UseAccountStore";

/** Invitation deep links have the same account entry as the homepage. A change
 * of identity remounts the child: no one inherits the previous account's view. */
export default function CEETournamentAccountLayout() {
  const identity = useAccountStore((state) => state.profile?.id ?? state.status);
  const creating = useMatch("/cee/tournament/new");
  const managing = useMatch("/cee/tournament/events/:eventId");
  const scrollDocument = !!(creating || managing);
  const nav = (
    <header className="mx-auto flex shrink-0 w-full max-w-4xl items-center justify-between gap-4 border-b px-4 py-3 sm:px-8">
      <Button asChild variant="ghost" size="sm">
        <Link to={ceeTournamentPath}>
          <ArrowLeft />
          锦标赛大厅
        </Link>
      </Button>
      <span className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <Trophy className="size-4" />
        那个游戏
      </span>
      <AccountButton />
    </header>
  );
  if (scrollDocument)
    return (
      <div className="flex h-full min-h-0 flex-col">
        {nav}
        <div
          role="region"
          aria-label="赛事管理内容"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <Outlet key={identity} />
        </div>
        <AccountDialogs />
      </div>
    );
  return (
    <>
      {nav}
      <Outlet key={identity} />
      <AccountDialogs />
    </>
  );
}
