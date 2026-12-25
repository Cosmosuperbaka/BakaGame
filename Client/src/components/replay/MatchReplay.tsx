import { useCallback, useMemo } from "react";
import type { GameReplay } from "@bakagame/shared";
import type { ReplayStart } from "@/hooks/UseReplayPlayer";
import { replayLoadOf, useReplayRounds } from "@/hooks/UseReplayRounds";
import { api, apiErrorMessage } from "@/lib/Api";
import { ROUND_UNITS } from "@/lib/GameLabels";
import type { ReplayChapter } from "@/lib/replay/Timeline";
import { formatDayTime } from "@/lib/Time";
import type { ReplayKit } from "./ReplayKits";
import { ReplayTheater } from "./ReplayTheater";

const errorText = (cause: unknown) => apiErrorMessage(cause, "这一段没有读出来");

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
  const { id, rounds } = replay;
  const { build } = kit;
  const read = useCallback(
    async (number: number, signal: AbortSignal) =>
      build(await api.replays.round({ id, number }, { signal })),
    [id, build]
  );
  const { entries, visit, reload } = useReplayRounds(rounds, read, errorText);
  const chapters = useMemo(
    () =>
      rounds.map(({ number, startedAt, endedAt, players }): ReplayChapter => {
        const entry = entries[number];
        return {
          id: String(number),
          label: `第 ${number} ${unit}`,
          note: `${formatDayTime(startedAt)} · ${players} 人`,
          startedAt,
          endedAt,
          steps: entry?.kind === "ready" ? entry.data.moments : null,
        };
      }),
    [rounds, unit, entries]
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
        const { number } = rounds[view.index];
        const entry = entries[number];
        return (
          <kit.Stage
            view={view}
            match={replay}
            replay={entry?.kind === "ready" ? entry.data : null}
            load={replayLoadOf(entry, () => reload(number))}
            onLeave={onLeave}
          />
        );
      }}
    </ReplayTheater>
  );
}
