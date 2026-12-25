import { useRef } from "react";
import type { CEETournamentMatchRules } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import { tournamentRuleExceptions } from "@/lib/tournament/RuleExceptions";
import {
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  rulesProblem,
  type RuleSection,
} from "@/lib/tournament/Rules";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentDraftBar } from "./CEETournamentDraftBar";
import { CEETournamentFieldSection } from "./CEETournamentFieldSection";
import { CEETournamentRuleExceptions } from "./CEETournamentRuleExceptions";
import { CEETournamentRuleFields } from "./CEETournamentRuleFields";
import { useCEETournamentScope } from "../CEETournamentScope";

const HINT: Record<RuleSection, string> = {
  scoring: "怎么得分、怎么算赢、打平了怎么办。",
  settings: "从哪里出题、每题能猜几次。",
  clues: "猜错后告诉选手什么。",
  flow: "谁来开题、观众能看到什么。",
};

/** 哪些阶段、哪些对局另有规定；点阶段名直接去改。 */
function Specials({ rules }: { rules: CEETournamentMatchRules }) {
  const { view } = useCEETournamentScope();
  const special = tournamentRuleExceptions(view, rules);
  return (
    <aside aria-label="另有规定的地方" className="cee-panel border-l">
      <h3 className="text-xs font-semibold text-muted-foreground">另有规定的地方</h3>
      {special.length ? (
        <CEETournamentRuleExceptions
          exceptions={special}
          stagePath={(stageId) => `${tournamentManagePath(view.id, "format")}?stage=${stageId}`}
        />
      ) : (
        <p className="pt-3 text-sm leading-relaxed text-muted-foreground">
          每个阶段、每场对局都照这份规则打。想让某个阶段不一样，就在赛制图上点开它单独规定；某一场不一样，就在安排那场对局时单独规定。
        </p>
      )}
    </aside>
  );
}

/** 整个赛事通用的规则；阶段与单场没有单独规定的都照它。 */
export function CEETournamentRulesPanel({
  draft,
}: {
  draft: CEETournamentDraft<CEETournamentMatchRules>;
}) {
  const { view } = useCEETournamentScope();
  const { value: rules, change, form, revision } = draft;
  const problem = rulesProblem(rules);
  const wrong = useRef<HTMLElement>(null);
  const save = async () => {
    const done = await form.submit("cee.tournament.rules", {
      tournamentId: view.id,
      revision,
      rules,
    });
    if (done) useCEEStore.getState().showToast("规则已保存", "success");
  };
  return (
    <div>
      <CEETournamentDraftBar
        draft={draft}
        subject="规则"
        problems={problem ? 1 : 0}
        onNextProblem={() => wrong.current?.scrollIntoView({ behavior: "smooth" })}
        onSave={() => void save()}
      >
        <p className="cee-toolbar-note px-2 text-sm text-muted-foreground">
          还没开打的对局都跟着改，已经开打的不变。
        </p>
      </CEETournamentDraftBar>
      <div className="cee-editor">
        <div className="min-w-0 divide-y">
          {RULE_SECTIONS.map((section) => (
            <CEETournamentFieldSection
              key={section}
              ref={section === "settings" ? wrong : undefined}
              title={RULE_SECTION_TEXT[section]}
              hint={HINT[section]}
            >
              {section === "settings" && problem ? <FormAlert>{problem}</FormAlert> : null}
              <CEETournamentRuleFields
                section={section}
                rules={rules}
                onChange={(patch) => change({ ...rules, ...patch }, section)}
              />
            </CEETournamentFieldSection>
          ))}
        </div>
        <Specials rules={rules} />
      </div>
    </div>
  );
}
