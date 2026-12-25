import { AnimatePresence, motion, useReducedMotion, useTransform } from "framer-motion";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { nextChapter, NEXT_CHAPTER_WAIT_MS, type ReplayPlayer } from "@/hooks/UseReplayPlayer";
import { receiptCard } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";

/** 倒数中的「接着看」：底色随时间铺满，秒数写在字里，不只靠那道底色。 */
function Countdown({ player, label }: { player: ReplayPlayer; label: string }) {
  const { waited } = player;
  const reducedMotion = useReducedMotion();
  const filled = useTransform(() => (reducedMotion ? 0 : waited.get() / NEXT_CHAPTER_WAIT_MS));
  const seconds = useTransform(() => Math.ceil((NEXT_CHAPTER_WAIT_MS - waited.get()) / 1000));
  return (
    <>
      <motion.span
        aria-hidden="true"
        className="absolute inset-0 origin-left bg-foreground/15"
        style={{ scaleX: filled }}
      />
      <span className="relative tabular-nums">
        <motion.span>{seconds}</motion.span> 秒后放{label}
      </span>
    </>
  );
}

/**
 * 一章放完后浮在放映条上方的去向：正在播放时倒数几秒自动进下一章，随时可以留下；
 * 停着时只有一枚「接着看」。整场的最后一章没有它。`docked` 时排在放映条里，不盖住画面。
 */
export function ReplayUpNext({
  player,
  docked = false,
}: {
  player: ReplayPlayer;
  docked?: boolean;
}) {
  const { playing, index } = player;
  const next = nextChapter(player);
  return (
    <div
      className={cn(
        "flex",
        docked
          ? "shrink-0"
          : "pointer-events-none absolute inset-x-0 bottom-full z-panel justify-center pb-3"
      )}
    >
      <AnimatePresence>
        {next ? (
          <motion.div
            key={next.id}
            {...receiptCard}
            className={cn(
              "flex items-center gap-1",
              !docked && "floating-surface pointer-events-auto origin-bottom p-1 shadow-md"
            )}
          >
            {playing ? (
              <>
                <span role="status" className="sr-only">
                  这里放完了，稍后自动放{next.label}
                </span>
                <Button variant="ghost" size="sm" onClick={player.pause}>
                  留在这里
                </Button>
              </>
            ) : null}
            <Button
              size="sm"
              aria-label={`接着看${next.label}`}
              onClick={() => {
                player.goToChapter(index + 1);
                player.resume();
              }}
              className="relative overflow-hidden"
            >
              {playing ? <Countdown player={player} label={next.label} /> : `接着看${next.label}`}
              <ChevronRight aria-hidden="true" className="relative" />
            </Button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
