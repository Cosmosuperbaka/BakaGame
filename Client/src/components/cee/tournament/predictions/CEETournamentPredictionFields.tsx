import { AnimatePresence, motion } from "framer-motion";
import { Check } from "lucide-react";
import type { CEETournamentBetMetric } from "@bakagame/shared";
import {
  CEE_TOURNAMENT_BET_METRICS,
  CEE_TOURNAMENT_LIMITS as LIMITS,
} from "@bakagame/shared/values";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { SettingTextArea, SettingTextField } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { iconToggle } from "@/lib/motion/NamedMoves";
import { matchEntrants } from "@/lib/tournament/Entrants";
import {
  chosenMembers,
  parseLine,
  type PredictionChoices,
  type PredictionDraft,
} from "@/lib/tournament/PredictionDraft";
import { matchName } from "@/lib/tournament/Predictions";
import { METRIC_TEXT } from "@/lib/tournament/Stats";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentTimeField } from "../CEETournamentTimeField";

interface FieldProps {
  draft: PredictionDraft;
  choices: PredictionChoices;
  onChange: (patch: Partial<PredictionDraft>) => void;
}

function MatchField({ choices: { matches, match }, onChange }: FieldProps) {
  const { view, entrants } = useCEETournamentScope();
  return (
    <SettingSelect
      label="哪一场"
      value={match?.id ?? ""}
      options={matches.map((entry) => ({
        value: entry.id,
        label: matchName(entry, { view, entrants }),
      }))}
      // 换了一场，能选的人也换了。
      onChange={(matchId) => onChange({ matchId, memberIds: null })}
    />
  );
}

function StageField({ choices: { stages, stage }, onChange }: FieldProps) {
  return (
    <SettingSelect
      label="哪个阶段"
      value={stage?.id ?? ""}
      options={stages.map(({ id, name }) => ({ value: id, label: name }))}
      onChange={(stageId) => onChange({ stageId })}
    />
  );
}

function LineField({ draft, onChange }: FieldProps) {
  return (
    <SettingTextField
      label="以多少为界"
      value={draft.line}
      onChange={(line) => onChange({ line })}
      placeholder="例如 12.5"
      description="正好等于就全部退回，一般填半个数。"
      error={draft.line && parseLine(draft.line) === null ? "填一个数，最多两位小数" : null}
    />
  );
}

/** 从几个人里猜谁最高。 */
function MembersField({ draft, choices, onChange }: FieldProps) {
  const { entrants } = useCEETournamentScope();
  const chosen = chosenMembers(draft, choices);
  return (
    <div className="space-y-2">
      <p className="text-sm">
        从哪几个人里猜
        <span className="ml-2 text-xs text-muted-foreground tabular-nums">
          选了 {chosen.length} 人，最多 {LIMITS.predictionOptions} 人
        </span>
      </p>
      <div
        role="group"
        aria-label="从哪几个人里猜"
        className="scrollbar-hidden flex cee-short-list flex-wrap gap-1.5 overflow-y-auto"
      >
        {choices.memberIds.map((id) => (
          <ToggleChip
            key={id}
            pressed={chosen.includes(id)}
            onPressedChange={(on) =>
              onChange({ memberIds: on ? [...chosen, id] : chosen.filter((entry) => entry !== id) })
            }
          >
            {entrants.get(id)?.name}
          </ToggleChip>
        ))}
      </div>
    </div>
  );
}
/** 选手数据：猜哪一项，猜谁的，或从哪几个人里猜。 */
function StatFields(props: FieldProps) {
  const { entrants } = useCEETournamentScope();
  const { draft, choices, onChange } = props;
  return (
    <>
      <SettingSelect
        label="哪一项数据"
        value={draft.metric}
        options={CEE_TOURNAMENT_BET_METRICS.map((value) => ({ value, label: METRIC_TEXT[value] }))}
        onChange={(metric) => onChange({ metric: metric as CEETournamentBetMetric })}
      />
      {draft.kind === "statTop" || draft.kind === "totalTop" ? (
        <MembersField {...props} />
      ) : (
        <>
          <SettingSelect
            label="谁的"
            value={choices.memberId ?? ""}
            options={choices.memberIds.map((id) => ({
              value: id,
              label: entrants.get(id)?.name ?? "",
            }))}
            onChange={(memberId) => onChange({ memberId })}
          />
          <LineField {...props} />
        </>
      )}
    </>
  );
}

function PlaceFields({ draft, choices: { match, entrantId }, onChange }: FieldProps) {
  const { entrants } = useCEETournamentScope();
  const sides = match ? matchEntrants(match, entrants) : [];
  return (
    <>
      <SettingSelect
        label="猜哪一方"
        value={entrantId ?? ""}
        options={sides.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(next) => onChange({ entrantId: next })}
      />
      <SettingStepper
        label="能不能进前几名"
        value={draft.top}
        minimum={1}
        maximum={Math.max(1, sides.length - 1)}
        onChange={(top) => onChange({ top })}
      />
    </>
  );
}
function MarginField({ draft, choices, onChange }: FieldProps) {
  // 多局的猜局分，用不上分差。
  if (choices.match?.bestOf !== 1) return null;
  return (
    <SettingStepper
      label="赢多少分算大胜"
      value={draft.margin}
      minimum={1}
      maximum={LIMITS.matchPoint}
      onChange={(margin) => onChange({ margin })}
    />
  );
}

const BOOLEAN_TEMPLATES: readonly { label: string; options: string }[] = [
  { label: "判断题（是 / 否）", options: "是\n否" },
  { label: "判断题（会 / 不会）", options: "会\n不会" },
];

function CustomFields({ draft, onChange }: FieldProps) {
  return (
    <>
      <SettingTextField
        label="题目"
        value={draft.title}
        onChange={(title) => onChange({ title })}
        placeholder="例如：决赛会打满五局吗"
        maxLength={LIMITS.predictionTitleLength}
      />
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="选项快捷模板">
        {BOOLEAN_TEMPLATES.map((template) => {
          const active = draft.options.trim() === template.options;
          return (
            <Button
              key={template.label}
              type="button"
              variant={active ? "secondary" : "outline"}
              size="xs"
              aria-pressed={active}
              onClick={() => onChange({ options: template.options })}
            >
              <AnimatePresence initial={false} mode="wait">
                {active ? (
                  <motion.span
                    key="check"
                    variants={iconToggle}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="inline-flex"
                  >
                    <Check aria-hidden="true" className="text-success" />
                  </motion.span>
                ) : null}
              </AnimatePresence>
              {template.label}
            </Button>
          );
        })}
      </div>
      <SettingTextArea
        label="选项"
        description={`一行一个，2 到 ${LIMITS.predictionOptions} 个。`}
        value={draft.options}
        onChange={(options) => onChange({ options })}
        placeholder={"例如：\n会\n不会"}
        rows={4}
        maxLength={LIMITS.predictionOptions * (LIMITS.predictionOptionLength + 1)}
      />
      <CEETournamentTimeField
        label="几点截止"
        value={draft.closeAt}
        onChange={(closeAt) => onChange({ closeAt })}
      />
    </>
  );
}

const MATCH_FIELDS: Partial<
  Record<PredictionDraft["kind"], (props: FieldProps) => React.ReactNode>
> = {
  score: MarginField,
  place: PlaceFields,
  questions: LineField,
  statLine: StatFields,
  statTop: StatFields,
};
/** 选好猜什么之后，这一种还要填的几项；没有能猜的对象时不列。 */
export function CEETournamentPredictionFields(props: FieldProps) {
  const { draft, choices } = props;
  switch (draft.kind) {
    case "custom":
      return <CustomFields {...props} />;
    case "champion":
      return choices.stages.length ? <StageField {...props} /> : null;
    case "totalLine":
    case "totalTop":
      return <StatFields {...props} />;
    default: {
      const Fields = MATCH_FIELDS[draft.kind];
      return choices.matches.length ? (
        <>
          <MatchField {...props} />
          {Fields ? <Fields {...props} /> : null}
        </>
      ) : null;
    }
  }
}
