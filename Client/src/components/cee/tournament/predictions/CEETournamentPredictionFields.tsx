import { AnimatePresence, motion } from "framer-motion";
import { Check, Trophy } from "lucide-react";
import type { CEETournamentBetMetric } from "@bakagame/shared";
import {
  CEE_TOURNAMENT_BET_METRICS,
  CEE_TOURNAMENT_LIMITS as LIMITS,
} from "@bakagame/shared/values";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { SettingTextArea, SettingTextField } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { fadeSwap, iconToggle } from "@/lib/motion/NamedMoves";
import { matchEntrants } from "@/lib/tournament/Entrants";
import {
  chosenMembers,
  parseLine,
  type PredictionChoices,
  type PredictionDraft,
} from "@/lib/tournament/PredictionDraft";
import {
  CUSTOM_SELECTION_TEXT,
  isLast,
  matchName,
  type CustomSelection,
} from "@/lib/tournament/Predictions";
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
  const { view } = useCEETournamentScope();
  const champion = stage ? isLast(stage.id, view.stages) : false;
  const teamNames = view.teams.map(({ name }) => name);
  const preview =
    teamNames.length > 6
      ? `${teamNames.slice(0, 6).join("、")} 等 ${teamNames.length} 支队伍`
      : teamNames.join("、");
  return (
    <div className="space-y-2">
      <SettingSelect
        label="哪个阶段"
        value={stage?.id ?? ""}
        options={stages.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(stageId) => onChange({ stageId })}
      />
      <AnimatePresence mode="wait" initial={false}>
        {stage ? (
          <motion.div
            key={champion ? "champion" : "stage"}
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {champion ? (
              <div className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
                <Trophy aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-foreground">最终冠军预测</p>
                  <p className="text-muted-foreground">
                    {teamNames.length
                      ? "玩家可直接从参赛队伍中选出哪支队会是最终冠军，打完该阶段自动结算。"
                      : "玩家可直接选出哪位参赛选手会是最终冠军，打完该阶段自动结算。"}
                  </p>
                  {preview ? <p className="truncate text-muted-foreground">{preview}</p> : null}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                将开出该阶段第一名预测，打完该阶段自动结算。
              </p>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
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

const SELECTION_OPTIONS: { value: CustomSelection; label: string }[] = [
  { value: "single", label: CUSTOM_SELECTION_TEXT.single },
  { value: "multiple", label: CUSTOM_SELECTION_TEXT.multiple },
  { value: "boolean", label: CUSTOM_SELECTION_TEXT.boolean },
];

const BOOLEAN_TEMPLATES: readonly { label: string; pair: readonly [string, string] }[] = [
  { label: "是 / 否", pair: ["是", "否"] },
  { label: "会 / 不会", pair: ["会", "不会"] },
  { label: "能 / 不能", pair: ["能", "不能"] },
];

const CHAMPION_TEMPLATE_TITLE = "哪支队会是最终冠军";

const TITLE_PLACEHOLDER: Record<CustomSelection, string> = {
  single: "例如：哪支队会是最终冠军",
  multiple: "例如：哪几支队能进四强",
  boolean: "例如：决赛会打满五局吗",
};

function TemplateCheck({ active }: { active: boolean }) {
  return (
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
  );
}

function CustomFields({ draft, onChange }: FieldProps) {
  const { view } = useCEETournamentScope();
  const teamNames = view.teams.map(({ name }) => name);
  const hasTeams = teamNames.length > 0;
  const candidates = hasTeams ? teamNames : view.players.map(({ label }) => label);
  const canFillCandidates = candidates.length >= 2 && candidates.length <= LIMITS.predictionOptions;
  const candidateLines = candidates.join("\n");
  const isBoolean = draft.selection === "boolean";
  const [yes, no] = draft.booleanOptions;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">出题方式</span>
        <SegmentedControl
          aria-label="出题方式"
          size="sm"
          value={draft.selection}
          options={SELECTION_OPTIONS}
          onValueChange={(selection) => onChange({ selection })}
        />
      </div>
      <SettingTextField
        label="题目"
        value={draft.title}
        onChange={(title) => onChange({ title })}
        placeholder={TITLE_PLACEHOLDER[draft.selection]}
        maxLength={LIMITS.predictionTitleLength}
      />
      <AnimatePresence mode="wait" initial={false}>
        {isBoolean ? (
          <motion.div
            key="boolean"
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="space-y-3"
          >
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="选项快捷模板"
            >
              {BOOLEAN_TEMPLATES.map((template) => {
                const active = yes.trim() === template.pair[0] && no.trim() === template.pair[1];
                return (
                  <Button
                    key={template.label}
                    type="button"
                    variant={active ? "secondary" : "outline"}
                    size="xs"
                    aria-pressed={active}
                    onClick={() => onChange({ booleanOptions: template.pair })}
                  >
                    <TemplateCheck active={active} />
                    {template.label}
                  </Button>
                );
              })}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <SettingTextField
                label="选项一"
                value={yes}
                onChange={(next) => onChange({ booleanOptions: [next, no] })}
                placeholder="例如：是"
                maxLength={LIMITS.predictionOptionLength}
              />
              <SettingTextField
                label="选项二"
                value={no}
                onChange={(next) => onChange({ booleanOptions: [yes, next] })}
                placeholder="例如：否"
                maxLength={LIMITS.predictionOptionLength}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              判断题固定两个相反选项，公布时只能选一个正确答案。
            </p>
          </motion.div>
        ) : (
          <motion.div
            key="list"
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="space-y-3"
          >
            {canFillCandidates ? (
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="选项快捷模板"
              >
                <Button
                  type="button"
                  variant={draft.options.trim() === candidateLines ? "secondary" : "outline"}
                  size="xs"
                  aria-pressed={draft.options.trim() === candidateLines}
                  onClick={() => onChange({ options: candidateLines })}
                >
                  <TemplateCheck active={draft.options.trim() === candidateLines} />
                  {hasTeams
                    ? `填入参赛队伍（${candidates.length}）`
                    : `填入参赛选手（${candidates.length}）`}
                </Button>
                {draft.selection === "single" && hasTeams ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      const nextTitle =
                        !draft.title.trim() || draft.title === CHAMPION_TEMPLATE_TITLE
                          ? CHAMPION_TEMPLATE_TITLE
                          : draft.title;
                      onChange({ title: nextTitle, options: candidateLines });
                    }}
                  >
                    <Trophy aria-hidden="true" className="text-primary" />
                    最终冠军模板
                  </Button>
                ) : null}
              </div>
            ) : null}
            <SettingTextArea
              label="选项"
              description={
                draft.selection === "multiple"
                  ? `一行一个，2 到 ${LIMITS.predictionOptions} 个。玩家一次押一组选项，全部选对且不多选才算中，只能给原组合加注。`
                  : `一行一个，2 到 ${LIMITS.predictionOptions} 个。`
              }
              value={draft.options}
              onChange={(options) => onChange({ options })}
              placeholder={
                draft.selection === "multiple" ? "例如：\n甲队\n乙队\n丙队" : "例如：\n甲队\n乙队"
              }
              rows={4}
              maxLength={LIMITS.predictionOptions * (LIMITS.predictionOptionLength + 1)}
            />
          </motion.div>
        )}
      </AnimatePresence>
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
