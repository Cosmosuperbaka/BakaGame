import { useMemo } from "react";
import type { CEETournamentStageView } from "@bakagame/shared";
import { stageBracket } from "@/lib/tournament/Bracket";
import { nodeTitle } from "@/lib/tournament/Labels";
import { matchTitle } from "@/lib/tournament/Locate";
import { nodeMatchup } from "@/lib/tournament/Matchup";
import { CEETournamentMatchCard } from "../CEETournamentMatchCard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentBracketTree } from "./CEETournamentBracketTree";
import { CEETournamentEarlierRounds } from "./CEETournamentEarlierRounds";
import { useCEEEarlierRounds } from "./UseCEEEarlierRounds";

/** 淘汰树：一对一、按种子排的单败与双败。打开就停在正在打的那一轮，手机上从那一轮画起。 */
export function CEETournamentBracket({ stage }: { stage: CEETournamentStageView }) {
  const { view, entrants, own, now, openMatch } = useCEETournamentScope();
  const whole = useMemo(() => stageBracket(stage), [stage]);
  const current = whole.cells.find(({ node }) => node.status !== "done");
  const earlier = useCEEEarlierRounds(current?.column ?? 0);
  const layout = useMemo(
    () => (earlier.hidden ? stageBracket(stage, earlier.hidden) : whole),
    [stage, whole, earlier.hidden]
  );
  const matches = new Map(view.matches.map((match) => [match.id, match]));
  const matchOf = (matchId: string | null) => (matchId === null ? undefined : matches.get(matchId));
  return (
    <div className="space-y-3">
      <CEETournamentEarlierRounds {...earlier} />
      <CEETournamentBracketTree
        key={earlier.hidden}
        label={`${stage.name}对阵图`}
        layout={layout}
        current={earlier.open ? null : current?.node.id}
        winnerOf={({ matchId }) => matchOf(matchId)?.result?.ranking[0]?.[0] ?? null}
      >
        {(node) => {
          const match = matchOf(node.matchId);
          const title = matchTitle(node, stage, match);
          // 这一栏的轮次写在栏头上；季军赛另占一格，主办方另起了名字的也写出来。
          const named = node.lane === "third" || title !== nodeTitle(node, stage);
          return (
            <CEETournamentMatchCard
              matchup={nodeMatchup(node, match, stage, view.stages, entrants, now)}
              title={`${stage.name}${title}`}
              heading={named ? { tag: null, title } : undefined}
              own={own}
              onOpen={(event) => openMatch({ nodeId: node.id, matchId: node.matchId }, event)}
            />
          );
        }}
      </CEETournamentBracketTree>
    </div>
  );
}
