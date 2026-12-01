import { useMemo } from "react";
import { motion } from "framer-motion";
import { Check, Flag, ListVideo } from "lucide-react";
import type { GameReplay } from "@bakagame/shared";
import { SITE_PAGE_ENTRIES } from "@bakagame/shared/values";
import { ReplayControls } from "@/components/common/ReplayControls";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { useReplayPlayback } from "@/hooks/UseReplayPlayback";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";

const EVENT_READING_MS = 3_000;
const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** 每回合的结算也是一步，旧记录仅有摘要时仍然可以读到真实结果与得分。 */
function buildTimeline(rounds: GameReplay["rounds"]) {
  let start = 0;
  return rounds.map((round) => {
    const entries = [
      ...round.events,
      { at: round.endedAt, title: "回合结算", detail: round.result },
    ];
    const chapter = { round, entries, start };
    start += entries.length;
    return chapter;
  });
}

export function GameReplayPlayer({ replay }: { replay: GameReplay }) {
  const chapters = useMemo(() => buildTimeline(replay.rounds), [replay.rounds]);
  const last = chapters.at(-1);
  const total = last ? last.start + last.entries.length : 0;
  const playback = useReplayPlayback(total, EVENT_READING_MS);
  const chapter = chapters.find(({ start, entries }) => playback.index < start + entries.length);
  if (!chapter)
    return (
      <p
        role="status"
        className="rounded-md border border-dashed p-6 text-center text-muted-foreground"
      >
        这场对局没有可回放的回合
      </p>
    );
  const { round, entries, start } = chapter;
  const position = playback.index - start;
  const event = entries[position]!;
  const settled = position === entries.length - 1;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs text-muted-foreground">房间 {replay.roomId}</p>
          <h2 className="mt-1 text-2xl font-semibold">
            {SITE_PAGE_ENTRIES[replay.game].shortTitle}
          </h2>
        </div>
        {chapters.length > 1 ? (
          <Select value={String(start)} onValueChange={(value) => playback.jump(Number(value))}>
            <SelectTrigger aria-label="选择回合" className="w-auto min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {chapters.map((item) => (
                <SelectItem key={item.start} value={String(item.start)}>
                  第 {item.round.number} 回合
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      <section
        aria-label="事件回放"
        className="overflow-hidden rounded-md border bg-card shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ListVideo aria-hidden="true" className="size-4" />第 {round.number} 回合
          </div>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {playback.index + 1} / {total}
          </span>
        </div>
        <motion.div
          key={playback.index}
          variants={readoutSwap}
          initial="initial"
          animate="animate"
          className="flex min-h-40 flex-col justify-center gap-2 px-4 py-6 sm:px-6"
          aria-live={playback.active ? "off" : "polite"}
        >
          <time
            dateTime={new Date(event.at).toISOString()}
            className="font-mono text-xs tabular-nums text-muted-foreground"
          >
            {clock.format(event.at)}
          </time>
          <h3 className="flex items-baseline gap-2 break-words text-xl font-semibold">
            {settled && <Flag className="size-4 shrink-0 self-center" aria-hidden="true" />}
            {event.title}
          </h3>
          {event.detail && (
            <p className="whitespace-pre-wrap break-words text-base">{event.detail}</p>
          )}
          {settled && round.scores.length > 0 && (
            <dl aria-label="回合得分" className="mt-2 flex flex-wrap gap-2">
              {round.scores.map(({ name, score }, index) => (
                <div
                  key={index}
                  className="flex max-w-full items-center gap-2 rounded-md bg-muted px-2 py-1 text-sm"
                >
                  <dt className="break-all">{name}</dt>
                  <dd className="shrink-0 font-mono tabular-nums">{score} 分</dd>
                </div>
              ))}
            </dl>
          )}
        </motion.div>
        <div className="border-t bg-panel px-4 py-3 sm:px-6">
          <ReplayControls playback={playback} />
        </div>
      </section>

      <section aria-labelledby="replay-events">
        <h3 id="replay-events" className="mb-2 text-sm font-semibold">
          本回合事件
        </h3>
        <ol className="divide-y rounded-md border bg-panel">
          {entries.map((entry, index) => (
            <li key={index}>
              <button
                type="button"
                onClick={() => playback.jump(start + index)}
                aria-current={index === position ? "step" : undefined}
                className={cn(
                  "flex w-full items-baseline gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-offset-0",
                  index === position && "bg-accent"
                )}
              >
                <span className="min-w-5 font-mono text-xs tabular-nums text-muted-foreground">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0 flex-1 break-words">{entry.title}</span>
                {index === position && (
                  <Check className="size-4 shrink-0 self-center text-primary" aria-hidden="true" />
                )}
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                  {clock.format(entry.at)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
