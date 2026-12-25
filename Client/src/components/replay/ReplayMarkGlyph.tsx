import { X } from "lucide-react";
import type { ReplayMark } from "@/lib/replay/Timeline";
import { cn } from "@/lib/Utils";

/** 刻度各有各的形状，颜色只作辅助：猜中是菱形，出局是叉，投票是竖条，揭晓是圆点，缺了一段是空心圈。 */
const SHAPE: Record<Exclude<ReplayMark, "out">, string> = {
  hit: "size-2 rotate-45 rounded-[1px] bg-success",
  vote: "h-2.5 w-1 rounded-full bg-foreground/60",
  reveal: "size-2 rounded-full bg-primary",
  gap: "size-2 rounded-full border-2 border-warning bg-background",
};

/** 进度条上的一个刻度，气泡里也用同一枚。垫一圈页面底，压在线条上时轮廓分得清。 */
export function ReplayMarkGlyph({ mark }: { mark: ReplayMark }) {
  return mark === "out" ? (
    <span className="flex rounded-full bg-background text-destructive">
      <X aria-hidden="true" className="size-3" strokeWidth={4} />
    </span>
  ) : (
    <span className={cn("block ring-2 ring-background", SHAPE[mark])} />
  );
}
