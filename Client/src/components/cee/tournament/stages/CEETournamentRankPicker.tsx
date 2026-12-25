import { useEffect, useRef, type PointerEvent } from "react";
import { motion } from "framer-motion";
import type { CEETournamentStage } from "@bakagame/shared";
import { ceeTournamentStageSize } from "@bakagame/shared/values";
import { useSettingsReadOnly } from "@/components/common/room/settings/Layout";
import { Hint } from "@/components/ui/Tooltip";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { tappable } from "@/lib/motion/Feedback";
import { groupTitles, range, stageExits } from "@/lib/tournament/Labels";
import { groupRanks, type StageDraft } from "@/lib/tournament/StageDraft";
import { cn } from "@/lib/Utils";

interface RankPickerProps {
  source: CEETournamentStage;
  /** 接给哪个阶段。 */
  target: string;
  stages: StageDraft;
  value: readonly number[];
  onChange: (ranks: number[]) => void;
}

/** 分组后面按整组接：一组一枚。 */
function GroupPicker({ source, target, stages, value, onChange }: RankPickerProps) {
  const groups = groupRanks(source);
  const titles = groupTitles(
    source.id,
    groups.map(({ length }) => length),
    stages.filter(({ id }) => id !== target)
  );
  const chosen = new Set(value);
  return (
    <div
      role="group"
      aria-label={`从「${source.name}」接走哪几组`}
      className="flex flex-wrap gap-1.5"
    >
      {groups.map((ranks, index) => {
        const pressed = ranks.every((rank) => chosen.has(rank));
        const plain = `第 ${index + 1} 组`;
        return (
          <ToggleChip
            key={index}
            pressed={pressed}
            onPressedChange={(next) => {
              const left = next
                ? [...new Set([...value, ...ranks])]
                : value.filter((rank) => !ranks.includes(rank));
              if (left.length) onChange(left.sort((a, b) => a - b));
            }}
          >
            {plain}
            {titles[index] === plain ? "" : `（${titles[index]}）`}
          </ToggleChip>
        );
      })}
    </div>
  );
}

/** 从一个阶段接走哪几名：点一枚切换一名，按住划过去一次选一串。已经有去处的名次用虚线标出。 */
export function CEETournamentRankPicker(props: RankPickerProps) {
  const { source, target, stages, value, onChange } = props;
  const readOnly = useSettingsReadOnly();
  /** 鼠标按下那一枚是选还是去掉，划过去的都照它来；没按着为 null。 */
  const painting = useRef<boolean | null>(null);
  // 划得快时一帧里会经过好几枚，接着上一枚的结果算，不等重画。
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  if (readOnly) return null;
  if (source.format.kind === "split") return <GroupPicker {...props} />;
  const chosen = new Set(value);
  const exits = stageExits(
    source.id,
    stages.filter(({ id }) => id !== target)
  );
  const paint = (rank: number, on: boolean) => {
    const left = latest.current.filter((other) => other !== rank);
    const next = on ? [...left, rank].sort((a, b) => a - b) : left;
    // 一名都不接的来源没有意义，要断开用旁边的删除。
    if (!next.length || next.length === latest.current.length) return;
    latest.current = next;
    onChange(next);
  };
  // 名次变少时，超出去的那几名仍列着，好让主办方把它们去掉。
  const last = Math.max(ceeTournamentStageSize(source), ...value);
  return (
    <div
      role="group"
      aria-label={`从「${source.name}」接走哪几名`}
      className="flex flex-wrap gap-1 select-none"
      onPointerLeave={() => {
        painting.current = null;
      }}
      // 在另一枚上松手时，点击落在这一层。
      onClick={() => {
        painting.current = null;
      }}
    >
      {range(1, last).map((rank) => {
        const pressed = chosen.has(rank);
        const taken = exits.get(rank);
        return (
          <Hint key={rank} label={taken && `第 ${rank} 名还去了「${taken}」`}>
            <motion.button
              type="button"
              {...tappable}
              aria-pressed={pressed}
              aria-label={`第 ${rank} 名`}
              onPointerDown={(event: PointerEvent) => {
                if (event.button !== 0 || event.pointerType !== "mouse") return;
                painting.current = !pressed;
                paint(rank, !pressed);
              }}
              onPointerEnter={(event: PointerEvent) => {
                if (event.buttons === 1 && painting.current !== null) paint(rank, painting.current);
              }}
              // 触屏与键盘走这里；鼠标按下时已经改过了。
              onClick={() => {
                if (painting.current === null) paint(rank, !pressed);
              }}
              className={cn(
                "size-7 cursor-pointer rounded-md border font-ui text-xs tabular-nums transition-colors",
                pressed
                  ? "border-primary/40 bg-primary/10 font-medium text-primary"
                  : "text-muted-foreground hover:border-primary/40 hover:text-foreground",
                taken && "border-dashed"
              )}
            >
              {rank}
            </motion.button>
          </Hint>
        );
      })}
    </div>
  );
}
