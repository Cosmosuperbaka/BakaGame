import { useMemo } from "react";
import { tournamentPath } from "@/lib/tournament/Labels";
import { playedRules, tournamentRuleExceptions } from "@/lib/tournament/RuleExceptions";
import {
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  ruleFacts,
  tournamentContest,
  winText,
} from "@/lib/tournament/Rules";
import { CEETournamentRuleExceptions } from "../manage/CEETournamentRuleExceptions";
import { CEETournamentSection } from "../CEETournamentShell";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 给人看的规则：先说怎么算赢，再分段列其余的；哪个阶段、哪一场不一样另外列出。 */
export function CEETournamentRulesSheet() {
  const { view } = useCEETournamentScope();
  const rules = useMemo(() => playedRules(view.rules, view.stages), [view.rules, view.stages]);
  const exceptions = useMemo(() => tournamentRuleExceptions(view, rules), [view, rules]);
  const goal = winText(rules.scoring.win);
  const contest = tournamentContest(view.stages);
  return (
    <CEETournamentSection title="规则">
      <p className="font-serif text-lg font-semibold sm:text-xl">{goal}</p>
      <div className="grid gap-x-6 gap-y-5 pt-1 sm:grid-cols-2">
        {RULE_SECTIONS.map((section) => (
          <div key={section} className="min-w-0 space-y-1.5">
            <h3 className="text-sm font-semibold">{RULE_SECTION_TEXT[section]}</h3>
            {section === "clues" ? (
              <p className="text-sm leading-relaxed text-muted-foreground">
                猜错后告诉选手：{ruleFacts(section, rules, contest).join("、")}
              </p>
            ) : (
              <ul className="space-y-1 text-sm leading-relaxed text-muted-foreground">
                {ruleFacts(section, rules, contest)
                  .filter((fact) => fact !== goal)
                  .map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {exceptions.length ? (
        <div className="pt-3">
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
