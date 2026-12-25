import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { castable, type ExhibitionContest, type Person } from "@/lib/tournament/Arrange";
import { CEETournamentAddChip } from "../stages/CEETournamentAddChip";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSearchInput } from "../CEETournamentSearchInput";

type Side = ExhibitionContest["sides"][number];
/** 人多时先列这么多，其余按名字找。 */
const SHOWN = 8;

function SideFields({
  side,
  index,
  people,
  free,
  onChange,
  onRemove,
}: {
  side: Side;
  index: number;
  people: readonly Person[];
  /** 还没站到哪一边的人。 */
  free: readonly Person[];
  onChange: (side: Side) => void;
  onRemove: (() => void) | null;
}) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const found = free.filter(({ label }) => label.toLowerCase().includes(wanted));
  const nth = `第 ${index + 1} 方`;
  return (
    <fieldset className="space-y-2 rounded-md border p-3">
      <legend className="sr-only">{nth}</legend>
      <div className="flex items-center gap-2">
        <Input
          value={side.name}
          maxLength={LIMITS.teamNameLength}
          aria-label={`${nth}的名字`}
          placeholder={`${nth}叫什么`}
          onChange={(event) => onChange({ ...side, name: event.target.value })}
        />
        {onRemove ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`去掉${nth}`}
            className="text-muted-foreground"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {side.memberIds.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {side.memberIds.map((memberId) => {
            const label = people.find(({ id }) => id === memberId)?.label ?? "已离开";
            return (
              <li key={memberId}>
                <button
                  type="button"
                  aria-label={`把「${label}」从${nth}拿掉`}
                  className="flex cursor-pointer items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-1 text-xs text-primary"
                  onClick={() =>
                    onChange({
                      ...side,
                      memberIds: side.memberIds.filter((entry) => entry !== memberId),
                    })
                  }
                >
                  {label}
                  <X aria-hidden="true" className="size-3" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {people.length > SHOWN ? (
        <CEETournamentSearchInput label={`给${nth}找人`} value={query} onChange={setQuery} />
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {found.slice(0, SHOWN).map(({ id, label }) => (
          <CEETournamentAddChip
            key={id}
            onClick={() => {
              setQuery("");
              onChange({ ...side, memberIds: [...side.memberIds, id] });
            }}
          >
            {label}
          </CEETournamentAddChip>
        ))}
        {found.length > SHOWN ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            还有 {found.length - SHOWN} 人
          </span>
        ) : null}
        {found.length ? null : (
          <span className="text-xs text-muted-foreground">
            {wanted ? "没有找到这样的人。" : "名单上的人都站好了。"}
          </span>
        )}
      </div>
    </fieldset>
  );
}

/** 表演赛：叫什么、挂在哪个阶段旁边、各方是谁。一个人只能站一边。 */
export function CEETournamentExhibitionFields({
  title,
  contest,
  onTitle,
  onChange,
}: {
  title: string;
  contest: ExhibitionContest;
  onTitle: (title: string) => void;
  onChange: (contest: ExhibitionContest) => void;
}) {
  const { view } = useCEETournamentScope();
  const { sides, stageId } = contest;
  const people = castable(view);
  const taken = new Set(sides.flatMap(({ memberIds }) => memberIds));
  const free = people.filter(({ id }) => !taken.has(id));
  const put = (index: number, side: Side) =>
    onChange({ ...contest, sides: sides.map((entry, at) => (at === index ? side : entry)) });
  return (
    <>
      <SettingTextField
        label="标题"
        value={title}
        onChange={onTitle}
        placeholder="例如：开幕表演赛"
        maxLength={LIMITS.titleLength}
      />
      <SettingSelect
        label="挂在哪个阶段旁边"
        value={stageId ?? ""}
        options={[
          { value: "", label: "不挂" },
          ...view.stages.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        onChange={(next) => onChange({ ...contest, stageId: next || null })}
      />
      <div className="space-y-3">
        {sides.map((side, index) => (
          <SideFields
            // 各方没有编号，次序就是它们的身份。
            key={index}
            side={side}
            index={index}
            people={people}
            free={free}
            onChange={(next) => put(index, next)}
            onRemove={
              sides.length > 2
                ? () => onChange({ ...contest, sides: sides.filter((_, at) => at !== index) })
                : null
            }
          />
        ))}
        {sides.length < LIMITS.entrants ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange({ ...contest, sides: [...sides, { name: "", memberIds: [] }] })}
          >
            <Plus aria-hidden="true" />
            再加一方
          </Button>
        ) : null}
      </div>
    </>
  );
}
