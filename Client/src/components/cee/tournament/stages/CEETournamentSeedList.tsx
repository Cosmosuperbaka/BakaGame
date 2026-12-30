import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { CEETournamentEntry, CEETournamentUnit } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingsReadOnly } from "@/components/common/room/settings/Layout";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { FOCUS_PARAM, TOURNAMENT_UNIT_TEXT } from "@/lib/tournament/Labels";
import { seedsFromRanking, shuffled } from "@/lib/tournament/StageDraft";
import { CEETournamentAddChip } from "./CEETournamentAddChip";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSortableList } from "../CEETournamentSortableList";

type SeedsEntry = Extract<CEETournamentEntry, { kind: "seeds" }>;

/** 待排的多到一眼找不着时才给搜索框。 */
const SEARCHABLE = 12;

/** 还没排进任何位置的几方，点一下接到最后。 */
function Waiting({
  ids,
  unit,
  nameOf,
  onAdd,
}: {
  ids: readonly string[];
  unit: CEETournamentUnit;
  nameOf: (id: string) => string;
  onAdd: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = ids.filter((id) => nameOf(id).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground tabular-nums">
        还没排进来的{TOURNAMENT_UNIT_TEXT[unit]}（{ids.length}）
      </p>
      {ids.length > SEARCHABLE || query !== "" ? (
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={`按名字找${TOURNAMENT_UNIT_TEXT[unit]}`}
          placeholder="按名字找"
          className="h-8"
        />
      ) : null}
      <ul className="cee-short-list scrollbar-hidden flex flex-wrap gap-1.5 overflow-y-auto">
        {shown.map((id) => (
          <li key={id} className="max-w-full">
            <CEETournamentAddChip onClick={() => onAdd(id)}>{nameOf(id)}</CEETournamentAddChip>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 一次排好多方的几种办法。 */
function SeedTools({
  entry: { count, entrantIds },
  unit,
  waiting,
  fixed,
  onPut,
  onRemove,
}: {
  entry: SeedsEntry;
  unit: CEETournamentUnit;
  waiting: readonly string[];
  /** 名额已经定死，只能往空位里填。 */
  fixed: boolean;
  onPut: (entrantIds: string[]) => void;
  onRemove?: () => void;
}) {
  const { view } = useCEETournamentScope();
  const free = count - entrantIds.length;
  // 两种参赛单位的阶段不能直接连线，前面那边打完后按名次填过来。
  const ranking = view.boards.find((board) => board.unit !== unit && board.rows.length > 0);
  const ranked = ranking
    ? seedsFromRanking(
        ranking.rows.map(({ entrantId }) => entrantId),
        unit,
        view.players
      ).filter((id) => waiting.includes(id))
    : [];
  const tools: { label: string; disabled?: boolean; run: () => void }[] = [];
  if (free > 0 && waiting.length)
    tools.push({
      label: "按报名先后排满",
      run: () => onPut([...entrantIds, ...waiting.slice(0, free)]),
    });
  if (!fixed && waiting.length > Math.max(0, free))
    tools.push({
      label: `全部排进来（${entrantIds.length + waiting.length}）`,
      disabled: entrantIds.length + waiting.length > LIMITS.entrants,
      run: () => onPut([...entrantIds, ...waiting]),
    });
  if (ranked.length)
    tools.push({
      label: `按${unit === "solo" ? "队伍" : "选手"}成绩排`,
      run: () => onPut([...entrantIds, ...ranked].slice(0, fixed ? count : LIMITS.entrants)),
    });
  if (entrantIds.length > 1) tools.push({ label: "打乱", run: () => onPut(shuffled(entrantIds)) });
  if (entrantIds.length) tools.push({ label: "清空", run: () => onPut([]) });
  if (onRemove && !fixed) tools.push({ label: "不要直接参赛", run: onRemove });
  return tools.length ? (
    <div className="flex flex-wrap gap-1.5">
      {tools.map(({ label, disabled, run }) => (
        <Button key={label} variant="outline" size="xs" disabled={disabled} onClick={run}>
          {label}
        </Button>
      ))}
    </div>
  ) : null;
}

/** 从「还差什么」点过来专门补名额的，滚到眼前。记号用过就从地址里拿掉：切走再回来不会又滚一次。 */
function useSeedsFocus() {
  const ref = useRef<HTMLDivElement>(null);
  const [params, setParams] = useTabSearchParams();
  const seeking = params.has(FOCUS_PARAM);
  useEffect(() => {
    if (!seeking) return;
    ref.current?.scrollIntoView?.({ block: "start" });
    setParams(
      (current) => {
        current.delete(FOCUS_PARAM);
        return current;
      },
      { replace: true }
    );
  }, [seeking, setParams]);
  return ref;
}

/** 直接参赛的名额与种子次序。名单还没齐时可以先只定名额，开打前填满。 */
export function CEETournamentSeedList({
  entry,
  unit,
  waiting,
  fixed,
  settled,
  onChange,
  onRemove,
}: {
  entry: SeedsEntry;
  unit: CEETournamentUnit;
  /** 名单里还没排进任何位置的。 */
  waiting: readonly string[];
  /** 赛制已经锁定：名额定死了，只能往里填人、换人、调次序。 */
  fixed: boolean;
  /** 这个阶段已经用上，种子也不能再动。 */
  settled: boolean;
  onChange: (entry: SeedsEntry) => void;
  /** 不要直接参赛的名额；它是唯一的来源时没有。 */
  onRemove?: () => void;
}) {
  const { entrants } = useCEETournamentScope();
  const { count, entrantIds } = entry;
  const nameOf = (id: string) => entrants.get(id)?.name ?? "已离开";
  const free = count - entrantIds.length;
  const ref = useSeedsFocus();
  const put = (next: string[], size = count) =>
    onChange({ ...entry, count: Math.max(size, next.length), entrantIds: next });
  return (
    <div ref={ref} className="cee-seeds space-y-3">
      <SettingStepper
        label="直接参赛"
        unit="名额"
        value={count}
        minimum={Math.max(1, entrantIds.length)}
        maximum={LIMITS.entrants}
        onChange={(next) => onChange({ ...entry, count: next })}
      />
      <SettingsReadOnly readOnly={settled}>
        {entrantIds.length ? (
          <CEETournamentSortableList
            ids={entrantIds}
            label="种子次序"
            nameOf={nameOf}
            onChange={(next) => put(next)}
            rowClassName="h-8"
          >
            {(id, index) => (
              <>
                <span className="w-5 shrink-0 text-right font-ui text-xs text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
                {settled ? null : (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`把「${nameOf(id)}」移出种子`}
                    className="text-muted-foreground"
                    onClick={() => put(entrantIds.filter((other) => other !== id))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                )}
              </>
            )}
          </CEETournamentSortableList>
        ) : null}
      </SettingsReadOnly>
      {free > 0 ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          还有 {free} 个名额没排人，开打前要排满。
        </p>
      ) : null}
      {settled ? null : (
        <SeedTools
          entry={entry}
          unit={unit}
          waiting={waiting}
          fixed={fixed}
          onPut={put}
          onRemove={onRemove}
        />
      )}
      {settled || !waiting.length || (fixed && free <= 0) ? null : (
        <Waiting
          ids={waiting}
          unit={unit}
          nameOf={nameOf}
          onAdd={(id) => put([...entrantIds, id])}
        />
      )}
    </div>
  );
}
