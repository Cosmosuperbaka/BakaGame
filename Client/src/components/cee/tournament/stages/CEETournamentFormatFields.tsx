import { useId } from "react";
import type {
  CEETournamentBestOf,
  CEETournamentFormat,
  CEETournamentFormatKind,
  CEETournamentStage,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  ceeTournamentStageSize,
  ceeTournamentUntilOptions,
  hasCEETournamentDuels,
  hasCEETournamentThirdPlace,
  shareCEETournament,
} from "@bakagame/shared/values";
import {
  SettingSegmented,
  SettingSelect,
  SettingSwitchRow,
} from "@/components/common/room/settings/ChoiceFields";
import {
  ReadOnlyValue,
  SettingRow,
  useSettingsReadOnly,
} from "@/components/common/room/settings/Layout";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { useNumberDraft } from "@/components/common/room/settings/UseNumberDraft";
import {
  drawsPlaces,
  heatText,
  leaguePointsText,
  TOURNAMENT_FORMAT_SHORT,
} from "@/lib/tournament/Labels";
import { settleStage, withFormat, withHeat } from "@/lib/tournament/StageDraft";
import { cn } from "@/lib/Utils";
import { CEETournamentFormatGlyph } from "../bracket/CEETournamentFormatGlyph";

// ==================== 一个阶段怎么打 ====================

type FormatOf<K extends CEETournamentFormatKind> = Extract<CEETournamentFormat, { kind: K }>;
interface FieldProps<K extends CEETournamentFormatKind> {
  stage: CEETournamentStage;
  format: FormatOf<K>;
  onChange: (stage: CEETournamentStage) => void;
}

const KINDS = ["single", "double", "swiss", "league", "split"] as const;
const FORMAT_NOTE: Record<CEETournamentFormatKind, string> = {
  single: "输一场就出局。",
  double: "输了先掉进败者组，再输才出局。",
  swiss: "每轮战绩相同的互相对阵，先攒够胜场的晋级，先攒够负场的出局。",
  league: "轮流交手，每场按名次记分，按总积分排名。",
  split: "只分组，不比赛；后面的小组各接走一组。",
};

/** 五种赛制各一张小图，选一种。 */
function FormatPicker({
  value,
  onChange,
}: {
  value: CEETournamentFormatKind;
  onChange: (kind: CEETournamentFormatKind) => void;
}) {
  const readOnly = useSettingsReadOnly();
  const group = useId();
  return (
    <fieldset disabled={readOnly} className="space-y-2">
      <legend className="sr-only">赛制</legend>
      <div className="cee-formats grid gap-1.5">
        {KINDS.map((kind) => (
          <label
            key={kind}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-md border py-2 font-ui text-xs transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring",
              kind === value
                ? "border-primary bg-primary/5 text-foreground"
                : "text-muted-foreground",
              readOnly
                ? kind !== value && "opacity-50"
                : kind !== value && "cursor-pointer hover:border-primary/40 hover:text-foreground"
            )}
          >
            <input
              type="radio"
              name={group}
              checked={kind === value}
              onChange={() => onChange(kind)}
              className="sr-only"
            />
            <CEETournamentFormatGlyph kind={kind} />
            {TOURNAMENT_FORMAT_SHORT[kind]}
          </label>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{FORMAT_NOTE[value]}</p>
    </fieldset>
  );
}

const BEST_OF = (["1", "3", "5", "7"] as const).map((value) => ({ value, label: value }));
function BestOfField({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description?: string;
  value: CEETournamentBestOf;
  onChange: (value: CEETournamentBestOf) => void;
}) {
  return (
    <SettingSegmented
      label={label}
      description={description}
      value={`${value}`}
      options={BEST_OF}
      onValueChange={(next) => onChange(Number(next) as CEETournamentBestOf)}
    />
  );
}

const untilText = (until: number) => (until === 1 ? "打到决出冠军" : `打到剩 ${until} 强`);
function KnockoutFields({ stage, format, onChange }: FieldProps<"single" | "double">) {
  const patch = (change: Partial<typeof format>) =>
    onChange(settleStage({ ...stage, format: { ...format, ...change } as CEETournamentFormat }));
  const brawl = format.size > 2;
  const entrants = ceeTournamentStageSize(stage);
  const untils = ceeTournamentUntilOptions({ ...stage, format }, entrants);
  // 人数还会改：开关留着原来的选择，凑得出季军赛了就照它来。
  const bronze = hasCEETournamentThirdPlace(
    { ...format, thirdPlace: true } as typeof format,
    entrants
  );
  const crowning = format.until === 1;
  return (
    <>
      {brawl ? (
        <SettingStepper
          label="每场前几名胜出"
          description={format.kind === "double" ? "其余的掉进败者组。" : "其余的出局。"}
          value={format.keep}
          minimum={1}
          maximum={format.size - 1}
          onChange={(keep) => patch({ keep })}
        />
      ) : null}
      {untils.length > 1 || !untils.includes(format.until) ? (
        <SettingSelect
          label="打到哪里为止"
          value={String(format.until)}
          options={untils.map((until) => ({ value: String(until), label: untilText(until) }))}
          onChange={(until) => patch({ until: Number(until) })}
        />
      ) : null}
      {!brawl || hasCEETournamentDuels(format, entrants) ? (
        <BestOfField
          label={brawl ? "只有两方时的局数（BO）" : "每场局数（BO）"}
          description={brawl ? "人数凑不满，有的场次只有两方；三方以上的只打一局。" : undefined}
          value={format.bestOf}
          onChange={(bestOf) => patch({ bestOf })}
        />
      ) : null}
      {!brawl && crowning ? (
        <>
          <BestOfField
            label="决赛局数（BO）"
            value={format.finalBestOf}
            onChange={(finalBestOf) => patch({ finalBestOf })}
          />
          {format.kind === "single" ? (
            <SettingSwitchRow
              label="季军赛"
              description={
                bronze
                  ? "半决赛的两个败方再打一场。"
                  : "至少四方才有：人再少，半决赛凑不出两个败方。"
              }
              checked={bronze && format.thirdPlace}
              disabled={!bronze}
              onCheckedChange={(thirdPlace) => patch({ thirdPlace })}
            />
          ) : (
            <SettingSwitchRow
              label="重置决赛"
              description="败者组冠军赢下总决赛后再打一场定冠军。"
              checked={format.resetFinal}
              onCheckedChange={(resetFinal) => patch({ resetFinal })}
            />
          )}
        </>
      ) : null}
    </>
  );
}

function SwissFields({ stage, format, onChange }: FieldProps<"swiss">) {
  const patch = (change: Partial<typeof format>) =>
    onChange({ ...stage, format: { ...format, ...change } });
  const { size, up, down } = format;
  return (
    <>
      <SettingStepper
        label="几胜晋级"
        value={format.wins}
        minimum={1}
        maximum={LIMITS.swissWins}
        onChange={(wins) => patch({ wins })}
      />
      <SettingStepper
        label="几负出局"
        value={format.losses}
        minimum={1}
        maximum={LIMITS.swissWins}
        onChange={(losses) => patch({ losses })}
      />
      {size > 2 ? (
        <>
          <SettingStepper
            label="每场前几名记一胜"
            value={up}
            minimum={1}
            maximum={size - 1}
            onChange={(next) => patch({ up: next, down: Math.min(down, size - next) })}
          />
          <SettingStepper
            label="每场后几名记一负"
            description={up + down < size ? "名次居中的，战绩不变。" : undefined}
            value={down}
            minimum={1}
            maximum={size - 1}
            onChange={(next) => patch({ down: next, up: Math.min(up, size - next) })}
          />
        </>
      ) : (
        <>
          <BestOfField
            label="每场局数（BO）"
            value={format.bestOf}
            onChange={(bestOf) => patch({ bestOf })}
          />
          <BestOfField
            label="定去留的场次（BO）"
            value={format.deciderBestOf}
            onChange={(deciderBestOf) => patch({ deciderBestOf })}
          />
        </>
      )}
    </>
  );
}

function PointInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const { draft, setDraft, commitDraft } = useNumberDraft({
    value,
    minimum: 0,
    maximum: LIMITS.points,
    onCommit: (next) => onCommit(next ?? value),
  });
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {label}
      <input
        type="text"
        inputMode="numeric"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commitDraft();
        }}
        className="field-frame h-8 w-12 rounded-md bg-background text-center text-sm text-foreground tabular-nums"
      />
    </label>
  );
}
function PointsField({
  points,
  onChange,
}: {
  points: readonly number[];
  onChange: (points: number[]) => void;
}) {
  const readOnly = useSettingsReadOnly();
  if (readOnly)
    return (
      <SettingRow label="每场按名次得分">
        <ReadOnlyValue>{leaguePointsText(points)}</ReadOnlyValue>
      </SettingRow>
    );
  return (
    <fieldset className="space-y-2">
      <legend className="font-serif text-sm leading-snug">每场按名次得分</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {points.map((value, index) => (
          <PointInput
            key={index}
            label={points.length === 2 ? (index ? "负" : "胜") : `第 ${index + 1} 名`}
            value={value}
            onCommit={(next) => onChange(points.map((point, at) => (at === index ? next : point)))}
          />
        ))}
      </div>
    </fieldset>
  );
}
function LeagueFields({ stage, format, onChange }: FieldProps<"league">) {
  const patch = (change: Partial<typeof format>) =>
    onChange({ ...stage, format: { ...format, ...change } });
  const brawl = format.size > 2;
  return (
    <>
      <SettingStepper
        label={brawl ? "打几轮" : "每两方交手几次"}
        description={brawl ? "每轮每一方各打一场。" : undefined}
        value={format.legs}
        minimum={1}
        maximum={LIMITS.leagueLegs}
        onChange={(legs) => patch({ legs })}
      />
      {brawl ? null : (
        <BestOfField
          label="每场局数（BO）"
          value={format.bestOf}
          onChange={(bestOf) => patch({ bestOf })}
        />
      )}
      <PointsField points={format.points} onChange={(points) => patch({ points })} />
    </>
  );
}

function SplitFields({ stage, format, onChange }: FieldProps<"split">) {
  const sizes = shareCEETournament(ceeTournamentStageSize(stage), format.groups);
  const [most = 0] = sizes;
  const least = sizes.at(-1) ?? 0;
  return (
    <SettingStepper
      label="分成几组"
      description={`每组 ${least === most ? most : `${least} 到 ${most}`} 方。`}
      value={format.groups}
      minimum={2}
      maximum={LIMITS.splitGroups}
      onChange={(groups) => onChange({ ...stage, format: { ...format, groups } })}
    />
  );
}

const PAIRING_OPTIONS = [
  { value: "seeded" as const, label: "按种子" },
  { value: "draw" as const, label: "抽签" },
  { value: "manual" as const, label: "手动" },
];
const SPLIT_NOTE: Record<CEETournamentStage["pairing"], string> = {
  seeded: "种子靠前的分散到各组。",
  draw: "开打前抽签分组。",
  manual: "人齐之后，由你在对阵图上把每一方放进各组。",
};
function pairingNote(stage: CEETournamentStage): string {
  const { format, pairing } = stage;
  if (format.kind === "split") return SPLIT_NOTE[pairing];
  if (pairing === "manual")
    return drawsPlaces(stage)
      ? "人齐之后，由你在对阵图上排好签位，各轮对手跟着定下来。"
      : "每一轮人齐之后，由你在对阵图上排谁对谁。";
  if (pairing === "draw")
    return drawsPlaces(stage)
      ? "开打前抽一次签位，各轮对手跟着定下来，抽好就不能重抽。"
      : "每一轮开打前抽签，抽好就不能重抽。";
  switch (format.kind) {
    case "swiss":
      return "每轮按战绩和种子自动配对，打过的尽量不再碰上。";
    case "league":
      return "按种子排好全部场次。";
    default:
      return "种子靠前的先碰靠后的，往后按对阵图走。";
  }
}

/** 选赛制，和这种赛制要填的几项。 */
export function CEETournamentFormatFields({
  stage,
  onChange,
}: {
  stage: CEETournamentStage;
  onChange: (stage: CEETournamentStage) => void;
}) {
  const { format, pairing } = stage;
  return (
    <>
      <FormatPicker value={format.kind} onChange={(kind) => onChange(withFormat(stage, kind))} />
      {"size" in format ? (
        <SettingStepper
          label="每场几方"
          description={heatText(format.size)}
          value={format.size}
          minimum={2}
          maximum={LIMITS.entrants}
          onChange={(size) => onChange(withHeat(stage, size))}
        />
      ) : null}
      {format.kind === "single" || format.kind === "double" ? (
        <KnockoutFields stage={stage} format={format} onChange={onChange} />
      ) : format.kind === "swiss" ? (
        <SwissFields stage={stage} format={format} onChange={onChange} />
      ) : format.kind === "league" ? (
        <LeagueFields stage={stage} format={format} onChange={onChange} />
      ) : (
        <SplitFields stage={stage} format={format} onChange={onChange} />
      )}
      <SettingSegmented
        label={format.kind === "split" ? "怎么分组" : "怎么配对"}
        description={pairingNote(stage)}
        value={pairing}
        options={PAIRING_OPTIONS}
        onValueChange={(next) => onChange({ ...stage, pairing: next })}
      />
    </>
  );
}
