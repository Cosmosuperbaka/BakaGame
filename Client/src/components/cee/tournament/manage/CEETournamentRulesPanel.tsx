import { useRef } from "react";
import { Layers, Swords } from "lucide-react";
import type { CEETournamentMatchRules } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { RULES_FOCUS, tournamentManagePath } from "@/lib/tournament/Labels";
import { tournamentRuleExceptions } from "@/lib/tournament/RuleExceptions";
import { copyFullRules } from "@/lib/tournament/RuleCopy";
import {
  patchFullRules,
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  ruleProblems,
} from "@/lib/tournament/Rules";
import type { StageDraft } from "@/lib/tournament/StageDraft";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentDraftBar } from "./CEETournamentDraftBar";
import { CEETournamentFieldSection } from "./CEETournamentFieldSection";
import { CEETournamentRuleCopyBar } from "./CEETournamentRuleCopyBar";
import { CEETournamentRuleExceptions } from "./CEETournamentRuleExceptions";
import { CEETournamentRuleFields } from "./CEETournamentRuleFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";

/** 哪里能单独规定。 */
const TIPS: readonly CEETournamentTip[] = [
  { icon: Layers, lead: "某个阶段", text: "在赛制图上点开它单独规定" },
  { icon: Swords, lead: "某一场", text: "在安排那场对局时单独规定" },
];

/** 哪些阶段、哪些对局另有规定；点阶段名直接去改。 */
function Specials({
  rules,
  stagePath,
}: {
  rules: CEETournamentMatchRules;
  stagePath: (stageId: string) => string | null;
}) {
  const { view } = useCEETournamentScope();
  const special = tournamentRuleExceptions(view, rules);
  return (
    <aside aria-label="另有规定的地方" className="cee-panel border-l">
      <h3 className="text-xs font-semibold text-muted-foreground">另有规定的地方</h3>
      {special.length ? (
        <CEETournamentRuleExceptions exceptions={special} stagePath={stagePath} />
      ) : (
        <div className="space-y-3 pt-3 text-sm text-muted-foreground">
          <p>还没有，都照这份规则打。</p>
          <CEETournamentTips tips={TIPS} className="sm:grid-cols-1" />
        </div>
      )}
    </aside>
  );
}

/** 整个赛事通用的规则；阶段与单场没有单独规定的都照它。 */
export function CEETournamentRulesPanel({
  draft,
  stages,
}: {
  draft: CEETournamentDraft<CEETournamentMatchRules>;
  stages: StageDraft;
}) {
  const { view } = useCEETournamentScope();
  const { value: rules, change, form, revision } = draft;
  const problems = ruleProblems(rules);
  const question = problems.find(({ section }) => section === "settings");
  const wrong = useRef<HTMLElement>(null);
  // 已保存的来源仍能复制，但赛制草稿里已删掉或改成只分组的阶段不能再去改规则。
  const stagePath = (stageId: string) =>
    stages.some(({ id, format }) => id === stageId && format.kind !== "split")
      ? `${tournamentManagePath(view.id, "format")}?stage=${encodeURIComponent(stageId)}&${RULES_FOCUS}`
      : null;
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
        problems={problems.length}
        onNextProblem={() => wrong.current?.scrollIntoView({ behavior: "smooth" })}
        onSave={() => void save()}
      >
        <p className="cee-toolbar-note px-2 text-sm text-muted-foreground">
          <strong className="font-semibold text-foreground">正在编辑赛事通用规则</strong>
          <span className="ml-2">单独规定的部分和已开打的对局不变。</span>
        </p>
      </CEETournamentDraftBar>
      <div className="cee-editor">
        <div className="min-w-0 divide-y">
          <div className="py-4">
            <CEETournamentRuleCopyBar
              target="通用规则"
              stagePath={stagePath}
              onCopy={(source, scope) =>
                change(copyFullRules(source, scope, rules), scope === "all" ? undefined : scope)
              }
            />
          </div>
          {RULE_SECTIONS.map((section) => (
            <CEETournamentFieldSection
              key={section}
              ref={section === problems[0]?.section ? wrong : undefined}
              title={RULE_SECTION_TEXT[section]}
            >
              {section === "settings" && question ? <FormAlert>{question.text}</FormAlert> : null}
              <CEETournamentRuleFields
                section={section}
                rules={rules}
                onChange={(patch) => change(patchFullRules(rules, patch), section)}
              />
            </CEETournamentFieldSection>
          ))}
        </div>
        <Specials rules={rules} stagePath={stagePath} />
      </div>
    </div>
  );
}
