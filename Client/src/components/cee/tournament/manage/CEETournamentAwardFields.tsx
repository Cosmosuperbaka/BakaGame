import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingTextArea } from "@/components/common/room/settings/TextFields";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { rankingOf, type AwardDraft } from "@/lib/tournament/Schedule";
import { cn } from "@/lib/Utils";
import { CEETournamentChoiceCards } from "./CEETournamentChoiceCards";
import { CEETournamentSortableList } from "../CEETournamentSortableList";

interface AwardSide {
  id: string;
  name: string;
  members: readonly string[];
}

/** 混战的名次：从上往下排，能并列的一行上有「并列」；虚线两边去向不同，要分出先后。 */
function RankingField({
  sides,
  order,
  tied,
  cuts,
  onOrder,
  onTied,
}: {
  sides: readonly AwardSide[];
  order: string[];
  tied: ReadonlySet<string>;
  cuts: readonly number[];
  onOrder: (order: string[]) => void;
  onTied: (id: string) => void;
}) {
  const nameOf = (id: string) => sides.find((side) => side.id === id)!.name;
  const ranks = new Map<string, number>();
  for (const batch of rankingOf(order, tied, cuts)) {
    const rank = ranks.size + 1;
    for (const id of batch) ranks.set(id, rank);
  }
  return (
    <CEETournamentSortableList
      ids={order}
      label="名次"
      nameOf={nameOf}
      onChange={onOrder}
      rowClassName="py-1"
    >
      {(id, index) => (
        <span
          className={cn(
            "flex min-h-10 min-w-0 flex-1 items-center gap-3 border-t pt-1",
            index === 0 && "border-transparent",
            cuts.includes(index) && "border-dashed border-foreground/30"
          )}
        >
          <span className="w-6 text-center font-serif text-base font-semibold text-muted-foreground tabular-nums">
            {ranks.get(id)}
          </span>
          <span className="min-w-0 flex-1 truncate font-semibold">{nameOf(id)}</span>
          {index > 0 && !cuts.includes(index) ? (
            <ToggleChip pressed={tied.has(id)} onPressedChange={() => onTied(id)}>
              与上一名并列
            </ToggleChip>
          ) : null}
        </span>
      )}
    </CEETournamentSortableList>
  );
}

/** 谁赢或各方的名次，加上给大家看的原因。 */
export function CEETournamentAwardFields({
  sides,
  cuts,
  draft,
  onChange,
}: {
  sides: readonly AwardSide[];
  /** 名次线，见 `ceeTournamentCutsOf`。 */
  cuts: readonly number[];
  draft: AwardDraft;
  onChange: (draft: AwardDraft) => void;
}) {
  const { order, tied, note } = draft;
  return (
    <>
      {sides.length === 2 ? (
        <CEETournamentChoiceCards
          label="谁赢"
          value={order?.[0] ?? null}
          options={sides.map(({ id, name, members }) => ({
            value: id,
            title: `${name}胜`,
            note: members.join("、"),
          }))}
          onChange={(winner) =>
            onChange({
              ...draft,
              order: [winner, ...sides.map(({ id }) => id).filter((id) => id !== winner)],
            })
          }
        />
      ) : (
        <RankingField
          sides={sides}
          order={order ?? []}
          tied={tied}
          cuts={cuts}
          onOrder={(next) => onChange({ ...draft, order: next })}
          onTied={(id) => {
            const next = new Set(tied);
            if (!next.delete(id)) next.add(id);
            onChange({ ...draft, tied: next });
          }}
        />
      )}
      <SettingTextArea
        label="原因"
        value={note}
        onChange={(next) => onChange({ ...draft, note: next })}
        placeholder="例如：对方超过十分钟没有到场"
        maxLength={LIMITS.noteLength}
      />
    </>
  );
}
