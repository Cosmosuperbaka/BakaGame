import type { ReactNode } from "react";
import type { CEETournamentBestOf, CEETournamentMatchDraft } from "@bakagame/shared";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { Collapsible } from "@/components/ui/Collapsible";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { toggleLineup, type LineupSide } from "@/lib/tournament/Arrange";
import { applyRules, contestOf, stageContest } from "@/lib/tournament/Rules";
import { moveStart } from "@/lib/tournament/Schedule";
import { CEETournamentExhibitionFields } from "./CEETournamentExhibitionFields";
import { CEETournamentRuleOverrideFields } from "./CEETournamentRuleFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentTimeField } from "../CEETournamentTimeField";

const BEST_OF: readonly CEETournamentBestOf[] = [1, 3, 5, 7];

type Change = (patch: Partial<CEETournamentMatchDraft>) => void;

/** 什么时候打；挪开打时间时，留的时长跟着走。 */
function CEETournamentWindowFields({
  window,
  onChange,
}: {
  window: Pick<CEETournamentMatchDraft, "startAt" | "endAt">;
  onChange: (window: Pick<CEETournamentMatchDraft, "startAt" | "endAt">) => void;
}) {
  const { startAt, endAt } = window;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <CEETournamentTimeField
        label="开打"
        value={startAt}
        onChange={(next) => onChange(moveStart({ startAt, endAt }, next))}
      />
      <CEETournamentTimeField
        label="最晚打完"
        value={endAt}
        onChange={(next) => onChange({ startAt, endAt: next })}
      />
    </div>
  );
}

/** 每队谁上场：不点就是全员。 */
function LineupFields({
  sides,
  chosen,
  onChange,
}: {
  sides: readonly LineupSide[];
  chosen: string[] | null;
  onChange: (memberIds: string[] | null) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm">出场选手</p>
      {sides.map(({ id, name, members }) => (
        <div key={id} className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-sm text-muted-foreground">{name}</span>
          {members.map((member) => (
            <ToggleChip
              key={member.id}
              pressed={chosen === null || chosen.includes(member.id)}
              onPressedChange={() => onChange(toggleLineup(chosen, member.id, sides))}
            >
              {member.label}
            </ToggleChip>
          ))}
          {members.length ? null : (
            <span className="text-sm text-warning">还没有队员，开打前要先分好队</span>
          )}
        </div>
      ))}
    </div>
  );
}

function BestOfField({
  value,
  usual,
  onChange,
}: {
  value: CEETournamentBestOf | null;
  usual: number;
  onChange: (bestOf: CEETournamentBestOf | null) => void;
}) {
  return (
    <SettingSelect
      label="打几局"
      value={value === null ? "" : `${value}`}
      options={[
        { value: "", label: `照赛制的，BO${usual}` },
        ...BEST_OF.map((count) => ({
          value: `${count}`,
          label: count === 1 ? "BO1，一局定胜负" : `BO${count}，先赢 ${(count + 1) / 2} 局`,
        })),
      ]}
      onChange={(next) => onChange(BEST_OF.find((count) => `${count}` === next) ?? null)}
    />
  );
}

/** 一场对局怎么打：时间、谁上场、打几局、单独的规则。`children` 是新安排时一并定下的裁判与导播。 */
export function CEETournamentMatchForm({
  draft,
  sides,
  usualBestOf,
  excludeMatchId,
  onChange,
  children,
}: {
  draft: CEETournamentMatchDraft;
  /** 赛程里的场次各队可以上场的人；个人参赛与表演赛为空。 */
  sides: readonly LineupSide[];
  /** 赛制定的局数；混战只打一局，为 null。 */
  usualBestOf: number | null;
  excludeMatchId?: string;
  onChange: Change;
  children?: ReactNode;
}) {
  const { view } = useCEETournamentScope();
  const { contest, title, bestOf, rules } = draft;
  const stage = view.stages.find(({ id, nodes }) =>
    contest.mode === "node"
      ? nodes.some((node) => node.id === contest.nodeId)
      : id === contest.stageId
  );
  const special = Object.keys(rules).length > 0;
  const parties = contest.mode === "exhibition" ? contest.sides.length : 2;
  return (
    <>
      {contest.mode === "exhibition" ? (
        <CEETournamentExhibitionFields
          title={title}
          contest={contest}
          onTitle={(next) => onChange({ title: next })}
          onChange={(next) => onChange({ contest: next })}
        />
      ) : null}
      <CEETournamentWindowFields window={draft} onChange={onChange} />
      {contest.mode === "node" && sides.length ? (
        <LineupFields
          sides={sides}
          chosen={contest.memberIds}
          onChange={(memberIds) => onChange({ contest: { ...contest, memberIds } })}
        />
      ) : null}
      {usualBestOf === null ? null : (
        <BestOfField
          value={bestOf}
          usual={usualBestOf}
          onChange={(next) => onChange({ bestOf: next })}
        />
      )}
      {children}
      <Collapsible title="这一场的规则" defaultOpen={special}>
        <CEETournamentRuleOverrideFields
          base={applyRules(view.rules, stage?.rules ?? {})}
          from={stage ? "这个阶段的规则" : "赛事规则"}
          contest={contest.mode === "node" && stage ? stageContest(stage) : contestOf(parties)}
          overrides={rules}
          excludeMatchId={excludeMatchId}
          onChange={(next) => onChange({ rules: next })}
        />
      </Collapsible>
    </>
  );
}
