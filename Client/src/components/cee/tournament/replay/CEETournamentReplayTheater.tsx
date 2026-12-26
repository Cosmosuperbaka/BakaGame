import { useCallback, useMemo } from "react";
import type { CEETournamentMatchLog, CEETournamentQuestionLog } from "@bakagame/shared";
import { ReplayTheater } from "@/components/replay/ReplayTheater";
import type { ReplayStart } from "@/hooks/UseReplayPlayer";
import { replayLoadOf, useReplayRounds } from "@/hooks/UseReplayRounds";
import { arrangeTournamentQuestion, tournamentChapters } from "@/lib/replay/TournamentReplay";
import { formatTournamentClock } from "@/lib/tournament/Time";
import { tournamentErrorMessage } from "@/lib/tournament/Practice";
import { CEETournamentReplayStage } from "./CEETournamentReplayStage";

const MARKS = { hit: "猜中", reveal: "揭晓", out: "不计分" };

/** 一场锦标赛对局的回放，一题一章，看到哪一题才取哪一题的经过。 */
export function CEETournamentReplayTheater({
  log,
  read,
  start,
  onQuestion,
  onLeave,
}: {
  log: CEETournamentMatchLog;
  /** 取一题的经过，要是稳定的引用。 */
  read: (number: number) => Promise<CEETournamentQuestionLog>;
  start?: ReplayStart;
  /** 看到了第几题。 */
  onQuestion?: (number: number) => void;
  onLeave: () => void;
}) {
  const { questions } = log;
  const arrange = useCallback(
    async (number: number) => arrangeTournamentQuestion(log, await read(number)),
    [log, read]
  );
  const { entries, visit, reload } = useReplayRounds(questions, arrange, tournamentErrorMessage);
  const chapters = useMemo(
    () =>
      tournamentChapters(log, (number) => {
        const entry = entries[number];
        return entry?.kind === "ready" ? entry.data.steps : null;
      }),
    [log, entries]
  );
  return (
    <ReplayTheater
      chapters={chapters}
      unit="题"
      start={start}
      spoilerLabel="X 光"
      sealedNotes
      dockNext
      // 从第一题开始算起：两题之间隔了多久、关键的一题在第几分钟，都看得出来。
      formatClock={(at) => formatTournamentClock(Math.floor((at - questions[0]!.startedAt) / 1000))}
      marks={MARKS}
      onChapterChange={(index) => {
        visit(index);
        onQuestion?.(questions[index]!.number);
      }}
    >
      {(view) => {
        const { number } = questions[view.index]!;
        const entry = entries[number];
        return (
          <CEETournamentReplayStage
            view={view}
            log={log}
            number={number}
            question={entry?.kind === "ready" ? entry.data : null}
            load={replayLoadOf(entry, () => reload(number))}
            onLeave={onLeave}
          />
        );
      }}
    </ReplayTheater>
  );
}
