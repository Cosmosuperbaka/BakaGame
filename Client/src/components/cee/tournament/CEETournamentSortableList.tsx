import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { motion, Reorder, useDragControls } from "framer-motion";
import { GripVertical } from "lucide-react";
import { useSettingsReadOnly } from "@/components/common/room/settings/Layout";
import { iconTappable } from "@/lib/motion/Feedback";
import { cn } from "@/lib/Utils";

function SortableRow({
  id,
  name,
  className,
  onMove,
  onDrop,
  children,
}: {
  id: string;
  name: string;
  className?: string;
  onMove: (step: -1 | 1) => void;
  onDrop: () => void;
  children: ReactNode;
}) {
  const controls = useDragControls();
  const readOnly = useSettingsReadOnly();
  const [dragging, setDragging] = useState(false);
  const handleKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    onMove(event.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <Reorder.Item
      value={id}
      dragListener={false}
      dragControls={controls}
      onDragStart={() => setDragging(true)}
      onDragEnd={() => {
        setDragging(false);
        onDrop();
      }}
      className={cn(
        "flex items-center gap-2 rounded-md text-sm transition-shadow",
        dragging && "bg-card shadow-md",
        className
      )}
    >
      {readOnly ? null : (
        <motion.button
          type="button"
          {...iconTappable}
          aria-label={`调整「${name}」的次序，按上下方向键移动`}
          onPointerDown={(event) => controls.start(event)}
          onKeyDown={handleKey}
          className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground active:cursor-grabbing"
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </motion.button>
      )}
      {children}
    </Reorder.Item>
  );
}

/** 能排次序的一列：抓住左边的把手拖动，或在把手上按上下方向键。 */
export function CEETournamentSortableList({
  ids,
  label,
  nameOf,
  onChange,
  rowClassName,
  children,
}: {
  ids: readonly string[];
  /** 排的是什么次序，给读屏。 */
  label: string;
  nameOf: (id: string) => string;
  onChange: (ids: string[]) => void;
  rowClassName?: string;
  /** 把手右边的内容。 */
  children: (id: string, index: number) => ReactNode;
}) {
  // 拖动途中只在这里换位，松手才记一笔，撤销时一次退回拖之前。
  const [moving, setMoving] = useState<string[] | null>(null);
  const latest = useRef<readonly string[]>(ids);
  const shown = moving ?? [...ids];
  const move = (index: number, step: -1 | 1) => {
    const to = index + step;
    if (to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[index], next[to]] = [next[to]!, next[index]!];
    onChange(next);
  };
  return (
    <Reorder.Group
      axis="y"
      values={shown}
      onReorder={(next) => {
        latest.current = next;
        setMoving(next);
      }}
      aria-label={label}
    >
      {shown.map((id, index) => (
        <SortableRow
          key={id}
          id={id}
          name={nameOf(id)}
          className={rowClassName}
          onMove={(step) => move(index, step)}
          onDrop={() => {
            if (moving && moving.join() !== ids.join()) onChange([...latest.current]);
            setMoving(null);
          }}
        >
          {children(id, index)}
        </SortableRow>
      ))}
    </Reorder.Group>
  );
}
