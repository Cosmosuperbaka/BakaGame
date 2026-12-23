import { useMemo } from "react";
import type { GameReplay } from "@bakagame/shared";
import type { ReplayStart } from "@/hooks/UseReplayPlayer";
import { useReplayRounds } from "@/hooks/UseReplayRounds";
import { ROUND_UNITS } from "@/lib/GameLabels";
import type { ReplayChapter } from "@/lib/replay/Timeline";
import { formatDayTime } from "@/lib/Time";
import type { ReplayKit } from "./ReplayKits";
import type { ReplayLoad } from "./ReplayOpening";
import { ReplayTheater } from "./ReplayTheater";

/** 一间房的回放：一回合一章，内容按回合现取，画面交给这款游戏自己的舞台。 */
export function MatchReplay({
  replay,
  kit,
  start,
  onLeave,
}: {
  replay: GameReplay;
  kit: ReplayKit;
  start?: ReplayStart;
  onLeave: () => void;
}) {
  const unit = ROUND_UNITS[replay.game];
  const { entries, visit, reload } = useReplayRounds(replay, kit.build);
  const chapters = useMemo(
    () =>
      replay.rounds.map(({ number, startedAt, endedAt, players }): ReplayChapter => {
        const entry = entries[number];
        return {
          id: String(number),
          label: `第 ${number} ${unit}`,
          note: `${formatDayTime(startedAt)} · ${players} 人`,
          startedAt,
          endedAt,
          steps: entry?.kind === "ready" ? entry.replay.moments : null,
        };
      }),
    [replay.rounds, unit, entries]
  );
  return (
    <ReplayTheater
      chapters={chapters}
      unit={unit}
      start={start}
      spoilerLabel={kit.spoilerLabel}
      onChapterChange={visit}
    >
      {(view) => {
        const { number } = replay.rounds[view.index];
        const entry = entries[number];
        const load: ReplayLoad | undefined =
          entry?.kind === "ready"
            ? undefined
            : entry
              ? { kind: "error", message: entry.message, onRetry: () => reload(number) }
              : { kind: "loading" };
        return (
          <kit.Stage
            view={view}
            replay={entry?.kind === "ready" ? entry.replay : null}
            load={load}
            roomId={replay.roomId}
            onLeave={onLeave}
          />
        );
      }}
    </ReplayTheater>
  );
}
