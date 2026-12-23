import { motion } from "framer-motion";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { phaseTitleRise } from "@/lib/motion/NamedMoves";
import type { ReplayChapter } from "@/lib/replay/Timeline";

/** 一章内容的取数进度；取到了就不用传。 */
export type ReplayLoad =
  { kind: "loading" } | { kind: "error"; message: string; onRetry?: () => void };

/** 每一章的开场字卡：第几回合、什么时候开始。内容还没取到时也停在这里等。 */
export function ReplayOpening({
  chapter,
  load,
  children,
}: {
  chapter: ReplayChapter;
  load?: ReplayLoad;
  /** 字卡下面的补充，例如「这一回合的记录不完整」。 */
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
      <h2 className="overflow-hidden text-4xl font-semibold md:text-5xl">
        <motion.span key={chapter.id} className="block py-1" {...phaseTitleRise}>
          {chapter.label}
        </motion.span>
      </h2>
      {chapter.note ? <p className="text-sm text-muted-foreground">{chapter.note}</p> : null}
      {load?.kind === "loading" ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4 text-primary" />
          正在读取记录
        </p>
      ) : null}
      {load?.kind === "error" ? (
        <div role="alert" className="flex flex-col items-center gap-3">
          <p className="flex items-center gap-2 text-sm">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
            {load.message}
          </p>
          {load.onRetry ? (
            <Button variant="outline" size="sm" onClick={load.onRetry}>
              再试一次
            </Button>
          ) : null}
        </div>
      ) : null}
      {load ? null : children}
    </div>
  );
}
