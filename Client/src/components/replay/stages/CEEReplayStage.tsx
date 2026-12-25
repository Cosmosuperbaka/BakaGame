import { useId, useMemo } from "react";
import { Search, Trophy } from "lucide-react";
import type { CEEReplayRound } from "@bakagame/shared";
import { CEEAnswerCard } from "@/components/cee/CEEAnswerCard";
import { competitionColumns } from "@/components/cee/CEEComparison";
import { CEEDataSourceContext } from "@/components/cee/CEEDataSource";
import { CEEPlayerList } from "@/components/cee/CEEPlayerList";
import { CEEScoreTable } from "@/components/cee/CEEScoreTable";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { HeaderCounter } from "@/components/common/room/RoomHeader";
import { Badge } from "@/components/ui/Badge";
import { GAME_LABELS } from "@/lib/GameLabels";
import { ceeReplayFrame, type CEEReplay, type CEEReplayFrame } from "@/lib/replay/CEEReplay";
import { cn } from "@/lib/Utils";
import { CEEGuessBoard, CEEPicks } from "./CEEGuessBoard";
import { replayCEEDataSource } from "./ReplayCEEDataSource";
import { ReplayRoom, type ReplayStageProps } from "./ReplayRoom";
import { SealedSwap } from "./SealedCard";
import { SealedCharacter } from "./SealedCharacter";

function Question({ round }: { round: CEEReplayRound }) {
  const setter = round.seats.find(({ id }) => id === round.setterId);
  const { maxAttempts, syncMode, nonstopMode } = round.rules;
  return (
    <SealedCharacter
      note={setter ? `${setter.name} 出的题` : "随机出题"}
      badges={
        <>
          {maxAttempts ? <Badge variant="outline">每人 {maxAttempts} 次</Badge> : null}
          {syncMode ? <Badge variant="outline">同步模式</Badge> : null}
          {nonstopMode ? <Badge variant="outline">血战模式</Badge> : null}
        </>
      }
    />
  );
}

/** 答案。题库里已经没有这个角色时只剩记录里的名字。 */
function Answer({ round, reveal }: { round: CEEReplayRound; reveal: boolean }) {
  if (round.answer) return <CEEAnswerCard answer={round.answer} sealed={reveal} />;
  return (
    <SealedCharacter
      title={round.answerName || "记录里没有答案"}
      note={round.answerName ? "题库里已经查不到这个角色，只剩名字" : undefined}
    />
  );
}

function CEEGuessing({
  round,
  frame,
  revealed,
}: {
  round: CEEReplayRound;
  frame: CEEReplayFrame;
  revealed: boolean;
}) {
  const markId = useId();
  return (
    <div className="@container w-full space-y-5">
      <div className="mx-auto max-w-2xl space-y-5">
        <PhaseHeader icon={Search} title="猜猜是哪位角色" />
        <SealedSwap
          revealed={revealed}
          sealed={<Question round={round} />}
          answer={<Answer round={round} reveal={false} />}
        />
      </div>
      <div
        className={cn(
          "mx-auto grid max-w-2xl gap-6",
          frame.boards.length > 1 && "@4xl:max-w-none @4xl:grid-cols-2"
        )}
      >
        {frame.boards.map((board) => (
          <CEEGuessBoard
            key={board.id}
            board={board}
            open={revealed}
            maxAttempts={round.rules.maxAttempts}
            columns={competitionColumns(round.rules.clues)}
            syncMode={round.rules.syncMode}
            markId={markId}
          />
        ))}
      </div>
    </div>
  );
}

function CEEResult({ round, frame }: { round: CEEReplayRound; frame: CEEReplayFrame }) {
  const solvers = new Set(
    round.events.flatMap((event) =>
      event.type === "guess" && event.correct ? [event.playerId] : []
    )
  );
  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      <PhaseHeader icon={Trophy} title="答案揭晓" />
      <Answer round={round} reveal />
      <CEEScoreTable
        scores={round.seats.map(({ id, name, score, rank, detail }) => ({
          playerId: id,
          playerName: name,
          score,
          rank: rank ?? undefined,
          ...detail,
        }))}
        solvers={solvers}
      />
      <CEEPicks
        picks={frame.picks}
        columns={competitionColumns(round.rules.clues)}
        showRound={round.rules.syncMode}
        emptyText="这一局没有人出手"
      />
    </div>
  );
}

/** 猜角色的回放：每人一张猜测表，出手一次长出一行、反馈逐格翻开，最后揭晓角色。 */
export function CEEReplayStage({
  view,
  match: { roomId },
  replay,
  load,
  onLeave,
}: ReplayStageProps<CEEReplay>) {
  const { step, revealed } = view;
  const frame = useMemo(
    () => (replay ? ceeReplayFrame(replay, step, roomId) : null),
    [replay, step, roomId]
  );
  const round = replay?.round;
  return (
    <CEEDataSourceContext value={replayCEEDataSource}>
      <ReplayRoom
        view={view}
        load={load}
        omitted={round?.omitted}
        title={GAME_LABELS.cee}
        roomId={roomId}
        onLeave={onLeave}
        center={round ? <HeaderCounter>第 {round.number} 局</HeaderCounter> : null}
        players={
          frame ? (
            <CEEPlayerList
              snapshot={frame.snapshot}
              privateState={frame.privateState}
              unknownScores={frame.unknownScores}
            />
          ) : undefined
        }
        stageKey={frame?.scene ?? "opening"}
      >
        {frame && round ? (
          frame.scene === "result" ? (
            <CEEResult round={round} frame={frame} />
          ) : (
            <CEEGuessing round={round} frame={frame} revealed={revealed} />
          )
        ) : null}
      </ReplayRoom>
    </CEEDataSourceContext>
  );
}
