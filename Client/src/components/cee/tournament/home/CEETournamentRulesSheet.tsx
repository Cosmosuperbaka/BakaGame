import { useMemo } from "react";
import { tournamentPath } from "@/lib/tournament/Labels";
import { playedRules, tournamentRuleExceptions } from "@/lib/tournament/RuleExceptions";
import { tournamentContest } from "@/lib/tournament/Rules";
import { CEETournamentRuleBoard } from "../CEETournamentRuleBoard";
import { CEETournamentRuleExceptions } from "../manage/CEETournamentRuleExceptions";
import { CEETournamentSection } from "../CEETournamentShell";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 赛事通用的规则；哪个阶段、哪一场不一样另外列出。 */
export function CEETournamentRulesSheet() {
  const { view } = useCEETournamentScope();
  const rules = useMemo(() => playedRules(view.rules, view.stages), [view.rules, view.stages]);
  const exceptions = useMemo(() => tournamentRuleExceptions(view, rules), [view, rules]);
  return (
    <CEETournamentSection title="规则">
      <CEETournamentRuleBoard rules={rules} contest={tournamentContest(view.stages)} heading="h3" />
      {exceptions.length ? (
        <div className="pt-4">
          <h3 className="border-b pb-2 text-sm font-semibold">这些地方另有规定</h3>
          <CEETournamentRuleExceptions
            exceptions={exceptions}
            stagePath={(stageId) => `${tournamentPath(view.id, "bracket")}?stage=${stageId}`}
          />
        </div>
      ) : null}
    </CEETournamentSection>
  );
}
