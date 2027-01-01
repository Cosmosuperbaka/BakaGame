import { Copy, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import type { CEETournamentEntry, CEETournamentStage } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { SettingSegmented } from "@/components/common/room/settings/ChoiceFields";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import {
  SettingsReadOnly,
  SettingsSection,
  useSettingsReadOnly,
} from "@/components/common/room/settings/Layout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ranksText, UNIT_OPTIONS } from "@/lib/tournament/Labels";
import {
  dropEntry,
  duplicateStage,
  fanOut,
  idleGroups,
  linkedStages,
  linkProblem,
  linkStages,
  removeStage,
  replaceStage,
  setUnit,
  unseeded,
  withEntries,
  type StageDraft,
} from "@/lib/tournament/StageDraft";
import { stageContest } from "@/lib/tournament/Rules";
import { CEETournamentAddChip } from "./CEETournamentAddChip";
import { CEETournamentFormatFields } from "./CEETournamentFormatFields";
import { CEETournamentRankPicker } from "./CEETournamentRankPicker";
import { CEETournamentRuleOverrideFields } from "../manage/CEETournamentRuleFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSeedList } from "./CEETournamentSeedList";
import { useCEETournamentStageFocus } from "./UseCEETournamentStageFocus";

type RanksEntry = Extract<CEETournamentEntry, { kind: "ranks" }>;

export interface StagePanelProps {
  stages: StageDraft;
  stage: CEETournamentStage;
  /** 整个赛制已经锁定：来源、名额与打法都定了，还没用上的阶段只能调种子。 */
  frozen: boolean;
  /** 这个阶段还要改的地方。 */
  problems: readonly string[];
  /** 不拦着保存、但最好看一眼的。 */
  remarks: readonly string[];
  /** 换上改过的整张图。`select` 是接着要改的阶段，`merge` 相同的接连几笔并成一步撤销。 */
  onChange: (stages: StageDraft, options?: { select?: string; merge?: string }) => void;
  onSelect: (stageId: string) => void;
}

/** 一条来源：从哪个阶段接走哪几名。 */
function RankSource({
  entry,
  stages,
  target,
  scored,
  onChange,
  onRemove,
  onSelect,
}: {
  entry: RanksEntry;
  stages: StageDraft;
  target: string;
  /** 这个阶段比不比分；只分组的不比，带分也就没有意义。 */
  scored: boolean;
  onChange: (entry: RanksEntry) => void;
  onRemove: () => void;
  onSelect: (stageId: string) => void;
}) {
  const readOnly = useSettingsReadOnly();
  const source = stages.find(({ id }) => id === entry.stageId);
  const name = source?.name ?? "已删除的阶段";
  return (
    <div className="space-y-2">
      <div className="flex min-h-7 items-center gap-2 text-sm">
        <span className="shrink-0 text-muted-foreground">来自</span>
        <button
          type="button"
          disabled={!source}
          className="min-w-0 cursor-pointer truncate underline-offset-4 hover:underline"
          onClick={() => onSelect(entry.stageId)}
        >
          {name}
        </button>
        <span className="ml-auto shrink-0 font-ui text-xs text-muted-foreground tabular-nums">
          {ranksText(entry.ranks)}
        </span>
        {readOnly ? null : (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`不再从「${name}」接人`}
            className="text-muted-foreground"
            onClick={onRemove}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      {source ? (
        <CEETournamentRankPicker
          source={source}
          target={target}
          stages={stages}
          value={entry.ranks}
          onChange={(ranks) => onChange({ ...entry, ranks })}
        />
      ) : null}
      {scored ? <HeadStartField entry={entry} onChange={onChange} /> : null}
    </div>
  );
}

/** 从这条来源进来的各方，在这个阶段每一局开局先有几分。 */
function HeadStartField<T extends CEETournamentEntry>({
  entry,
  onChange,
}: {
  entry: T;
  onChange: (entry: T) => void;
}) {
  const readOnly = useSettingsReadOnly();
  const { headStart = 0, ...rest } = entry;
  if (readOnly && !headStart) return null;
  return (
    <SettingStepper
      label="开局带分"
      description="从这里进来的，每一局开局先有这么多分。"
      value={headStart}
      minimum={0}
      maximum={LIMITS.points}
      unit="分"
      zero="不带"
      onChange={(next) => onChange((next ? { ...rest, headStart: next } : rest) as T)}
    />
  );
}

/** 参赛方从哪来：直接排种子，或接走别的阶段打出来的名次，可以混着用。 */
function EntryFields({
  stages,
  stage,
  frozen,
  onChange,
  onSelect,
}: Omit<StagePanelProps, "problems" | "remarks">) {
  const { view } = useCEETournamentScope();
  const { id, unit, entries, format } = stage;
  const linked = linkedStages(stages, id);
  const used = view.stages.some((saved) => saved.id === id && saved.locked);
  const scored = format.kind !== "split";
  const put = (next: CEETournamentStage) => onChange(replaceStage(stages, next));
  const replace = (index: number, entry: CEETournamentEntry) =>
    put(
      withEntries(
        stage,
        entries.map((other, at) => (at === index ? entry : other))
      )
    );
  const waiting = unseeded(
    stages,
    unit,
    (unit === "team" ? view.teams : view.players).map((entrant) => entrant.id)
  );
  const sources = stages.filter((other) => !linkProblem(stages, other.id, id));
  const direct = entries.some(({ kind }) => kind === "seeds");
  return (
    <SettingsReadOnly readOnly={frozen}>
      <SettingSegmented
        label="参赛单位"
        description={
          linked.size > 1 && !frozen ? `前后相连的 ${linked.size} 个阶段会一起换。` : undefined
        }
        value={unit}
        options={UNIT_OPTIONS}
        onValueChange={(next) => onChange(setUnit(stages, id, next))}
      />
      {entries.map((entry, index) =>
        entry.kind === "seeds" ? (
          <div key={index} className="space-y-3">
            <CEETournamentSeedList
              entry={entry}
              unit={unit}
              waiting={waiting}
              fixed={frozen}
              settled={frozen && used}
              onChange={(next) => replace(index, next)}
              onRemove={entries.length > 1 ? () => put(dropEntry(stage, index)) : undefined}
            />
            {scored ? (
              <HeadStartField entry={entry} onChange={(next) => replace(index, next)} />
            ) : null}
          </div>
        ) : (
          <RankSource
            key={index}
            entry={entry}
            stages={stages}
            target={id}
            scored={scored}
            onChange={(next) => replace(index, next)}
            onRemove={() => put(dropEntry(stage, index))}
            onSelect={onSelect}
          />
        )
      )}
      {frozen || (direct && !sources.length) ? null : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">再加一条来源</p>
          <ul className="flex flex-wrap gap-1.5">
            {direct ? null : (
              <li>
                <CEETournamentAddChip
                  onClick={() =>
                    put(
                      withEntries(stage, [...entries, { kind: "seeds", count: 2, entrantIds: [] }])
                    )
                  }
                >
                  直接参赛
                </CEETournamentAddChip>
              </li>
            )}
            {sources.map((source) => (
              <li key={source.id} className="max-w-full">
                <CEETournamentAddChip onClick={() => onChange(linkStages(stages, source.id, id))}>
                  {source.name}
                </CEETournamentAddChip>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsReadOnly>
  );
}

/** 正在改的那个阶段：名字、怎么打、参赛方从哪来，以及复制与删除。 */
export function CEETournamentStagePanel(props: StagePanelProps) {
  const { stages, stage, frozen, problems, remarks, onChange } = props;
  const { view } = useCEETournamentScope();
  const { id, name } = stage;
  const rulesRef = useCEETournamentStageFocus("rules", id);
  const full = stages.length >= LIMITS.stages;
  const idle = idleGroups(stages, stage).length;
  const put = (next: CEETournamentStage, merge?: string) =>
    onChange(replaceStage(stages, next), { merge });
  const duplicate = () => {
    const next = duplicateStage(stages, id, view.stages);
    onChange(next.stages, { select: next.id });
  };
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Input
          value={name}
          aria-label="阶段名字"
          aria-invalid={!name.trim() || undefined}
          placeholder="给这个阶段起个名字"
          maxLength={LIMITS.stageNameLength}
          onChange={(event) => put({ ...stage, name: event.target.value }, `name:${id}`)}
          className="h-10 font-serif text-base font-semibold"
        />
        {problems.map((problem) => (
          <FormAlert key={problem}>{problem}</FormAlert>
        ))}
        {remarks.length ? (
          <div
            role="note"
            aria-label="提醒"
            className="flex items-start gap-1.5 text-xs leading-relaxed"
          >
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <div className="min-w-0">
              {remarks.map((remark) => (
                <p key={remark} className="text-warning">
                  {remark}
                </p>
              ))}
              <p className="text-muted-foreground">就是这样安排的话，照常保存就行。</p>
            </div>
          </div>
        ) : null}
      </div>
      <div>
        <SettingsReadOnly readOnly={frozen}>
          <SettingsSection title="怎么打">
            <CEETournamentFormatFields stage={stage} onChange={put} />
            {idle && !frozen ? (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                disabled={stages.length + idle > LIMITS.stages}
                onClick={() => onChange(fanOut(stages, id, view.stages))}
              >
                <Plus aria-hidden="true" />
                给剩下的 {idle} 组各开一个小组赛
              </Button>
            ) : null}
          </SettingsSection>
        </SettingsReadOnly>
        <SettingsSection title="参赛方">
          <EntryFields {...props} />
        </SettingsSection>
        {/* 只分组的阶段不比赛，没有规则可言。 */}
        <div ref={rulesRef} className="scroll-mt-16">
          <SettingsSection
            title={name ? `${name}的规则` : "本阶段的规则"}
            open={stage.format.kind !== "split"}
          >
            <CEETournamentRuleOverrideFields
              base={view.rules}
              from="赛事规则"
              contest={stageContest(stage)}
              overrides={stage.rules}
              excludeStageId={id}
              onChange={(rules, editing) =>
                put({ ...stage, rules }, editing && `rules:${id}:${editing}`)
              }
            />
          </SettingsSection>
        </div>
      </div>
      {frozen ? null : (
        <div className="flex gap-2 border-t pt-4">
          <Button variant="outline" size="sm" disabled={full} onClick={duplicate}>
            <Copy aria-hidden="true" />
            复制成同级阶段
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-muted-foreground hover:text-destructive"
            onClick={() => onChange(removeStage(stages, id))}
          >
            <Trash2 aria-hidden="true" />
            删除
          </Button>
        </div>
      )}
    </div>
  );
}
