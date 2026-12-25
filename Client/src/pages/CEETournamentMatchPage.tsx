import { Medal } from "lucide-react";
import { useParams } from "react-router";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import { CEETournamentBroadcast } from "@/components/cee/tournament/match/CEETournamentBroadcast";
import { CEETournamentDesk } from "@/components/cee/tournament/match/CEETournamentDesk";
import { CEETournamentPlay } from "@/components/cee/tournament/match/CEETournamentPlay";
import {
  CEETournamentEmpty,
  CEETournamentShell,
} from "@/components/cee/tournament/CEETournamentShell";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { useCEETournamentMatch } from "@/components/cee/tournament/UseCEETournamentSync";
import { useCEESecureScreen } from "@/components/cee/UseCEESecureScreen";
import { Badge } from "@/components/ui/Badge";
import { DotSeparated } from "@/components/ui/DotSeparated";
import { TOURNAMENT_DUTY_TEXT, tournamentMatchPath, tournamentPath } from "@/lib/tournament/Labels";
import { ownSideId, type LiveLoss } from "@/lib/tournament/Live";
import { matchNameText, matchViewName } from "@/lib/tournament/Locate";
import { formatMatchTime } from "@/lib/tournament/Time";

/** 混战加赛里已经没他的事了：余下的题按观众看。 */
const sittingOut = (match: CEETournamentMatchView) =>
  match.result === null &&
  (match.board.rows.find(({ entrantId }) => entrantId === ownSideId(match))?.benched ?? false);

/** 同一场对局按身份给不同的正文：选手作答，裁判、导播与管理员在比分下面多一块操作台，其余人只看。 */
function MatchBody({ match, loss }: { match: CEETournamentMatchView; loss: LiveLoss | null }) {
  const playing = match.seatId !== null;
  useCEESecureScreen(playing && match.result === null);
  if (playing && !sittingOut(match)) return <CEETournamentPlay match={match} loss={loss} />;
  if (playing)
    return (
      <div className="space-y-4">
        <CEETournamentEmpty icon={Medal} className="min-h-0">
          你的名次已定，剩下几方正在加赛。
        </CEETournamentEmpty>
        <CEETournamentBroadcast match={match} loss={loss} />
      </div>
    );
  return (
    <CEETournamentBroadcast
      match={match}
      loss={loss}
      desk={match.duties.length ? <CEETournamentDesk match={match} /> : undefined}
    />
  );
}

/** 一场对局：选手、裁判、导播与管理员从这里进场。 */
export default function CEETournamentMatchPage() {
  const { tournamentId = "", matchId = "" } = useParams();
  const {
    view: match,
    loss,
    live,
    error,
    gone,
    retry,
  } = useCEETournamentMatch(tournamentId, matchId);
  const title = match ? matchNameText(matchViewName(match)) : "对局";
  const back = { label: "返回赛事", to: tournamentPath(tournamentId, "bracket") };
  return (
    <CEETournamentShell
      path={tournamentMatchPath(tournamentId, matchId)}
      title={title}
      badge={
        match?.duties.length ? (
          <Badge variant="subtle" className="shrink-0 font-ui max-sm:hidden">
            {match.duties.map((duty) => TOURNAMENT_DUTY_TEXT[duty]).join("、")}
          </Badge>
        ) : null
      }
      back={back}
      meta={
        match ? (
          <span>
            <DotSeparated
              itemClassName="whitespace-nowrap"
              items={[
                match.tournamentTitle,
                ...(match.stageName && !title.includes(match.stageName) ? [match.stageName] : []),
                ...(match.exhibition ? ["表演赛"] : []),
                formatMatchTime(match.startAt),
              ]}
            />
          </span>
        ) : null
      }
      stale={match !== null && !live}
      failure={error}
      onRetry={retry}
    >
      {match ? (
        <CEEDataSourceContext.Provider value={tournamentCEEDataSource}>
          <MatchBody match={match} loss={loss} />
        </CEEDataSourceContext.Provider>
      ) : (
        <CEETournamentSync
          error={error}
          gone={gone}
          goneText="这场对局已经被主办方撤掉。"
          connectingText="正在进入对局"
          back={back}
          onRetry={retry}
        />
      )}
    </CEETournamentShell>
  );
}
