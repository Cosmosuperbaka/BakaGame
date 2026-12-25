import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/Button";
import { tournamentPath, type TournamentTab } from "@/lib/tournament/Labels";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 一节右端去别的页签看全部的入口。 */
export function CEETournamentMore({ tab, children }: { tab: TournamentTab; children: ReactNode }) {
  const { view } = useCEETournamentScope();
  const navigate = useNavigate();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-mr-2 text-muted-foreground"
      onClick={() => void navigate(tournamentPath(view.id, tab), { replace: true })}
    >
      {children}
      <ChevronRight aria-hidden="true" />
    </Button>
  );
}
