import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { CEEPrivateMatchPlayer } from "@/components/cee/CEEPrivateMatchPlayer";
import { ceeTournamentPath, validTournamentId } from "@/config/CEETournamentEntry";

export default function CEETournamentPlayerRoute() {
  const { matchId } = useParams();
  const [params] = useSearchParams();
  const eventId = params.get("event");
  // Navigation context only. Neither this ID nor the back link grants membership.
  const back = validTournamentId(eventId)
    ? ceeTournamentPath + "/events/" + eventId
    : ceeTournamentPath;
  return validTournamentId(matchId) ? (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      <Link
        to={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {validTournamentId(eventId) ? "返回赛事详情" : "返回锦标赛"}
      </Link>
      <CEEPrivateMatchPlayer key={matchId} matchId={matchId} />
    </div>
  ) : (
    <p role="alert">赛事编号无效。</p>
  );
}
