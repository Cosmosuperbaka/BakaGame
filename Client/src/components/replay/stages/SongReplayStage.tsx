import { useEffect, useMemo, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { AudioLines, Film, Headphones, Music2, VolumeX } from "lucide-react";
import type { SongReplayRound } from "@bakagame/shared";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { HeaderCounter } from "@/components/common/room/RoomHeader";
import {
  AnimeAnswerCard,
  SongRoundAnswer,
  SongScoreTable,
  SongSettlementDetails,
  SoloRoundOutcome,
} from "@/components/songuessr/phases/SongRoundResultPhase";
import { SongAttemptList } from "@/components/songuessr/SongAttemptList";
import { SongPlayerList } from "@/components/songuessr/SongPlayerList";
import { Badge } from "@/components/ui/Badge";
import { GAME_LABELS } from "@/lib/GameLabels";
import {
  songReplayFrame,
  songReplayScores,
  type SongReplay,
  type SongReplayFrame,
} from "@/lib/replay/SongReplay";
import { ReplayRoom, type ReplayStageProps } from "./ReplayRoom";
import { SealedCard, SealedSwap } from "./SealedCard";

/** 答案卡要的歌曲资料；记录里没有这一项时为 `null`。 */
const answerSong = ({ song }: SongReplayRound) =>
  song && { ...song, encyclopedia: { tags: song.tags } };

const answerAnime = ({ anime }: SongReplayRound) =>
  anime ? { id: "answer", metaTags: [], ...anime } : undefined;

function SealedQuestion({ round }: { round: SongReplayRound }) {
  const anime = round.questionType === "anime";
  const submitter = round.seats.find(({ part }) => part === "submitter");
  return (
    <SealedCard
      icon={anime ? Film : Music2}
      frameClassName={anime ? "h-28 w-20" : "h-28 w-28"}
      corner={
        <AudioLines className="absolute right-2 bottom-2 size-4 text-primary" aria-hidden="true" />
      }
      title={anime ? "这段出自哪部番？" : "这是哪首歌？"}
      note={submitter ? `${submitter.name} 出的题` : round.automatic ? "自动出题" : undefined}
      badges={
        <>
          {round.maxGuesses ? <Badge variant="outline">每人 {round.maxGuesses} 次</Badge> : null}
          <Badge variant="outline" className="gap-1">
            <VolumeX className="size-3.5" aria-hidden="true" />
            回放没有声音
          </Badge>
        </>
      }
    />
  );
}

/** 看答案时题目卡里直接是答案；猜番只给番剧，歌曲留到揭晓再说。 */
function OpenQuestion({ round }: { round: SongReplayRound }) {
  const anime = round.questionType === "anime" ? answerAnime(round) : undefined;
  const song = answerSong(round);
  if (!anime && !song) return <SealedQuestion round={round} />;
  return (
    <div className="rounded-md bg-muted p-4">
      {anime ? (
        <AnimeAnswerCard anime={anime} song={null} />
      ) : (
        <SongSettlementDetails song={song!} />
      )}
    </div>
  );
}

function SongPlaying({
  round,
  frame,
  revealed,
}: {
  round: SongReplayRound;
  frame: SongReplayFrame;
  revealed: boolean;
}) {
  const latest = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const count = frame.attempts.length;
  // 新的一条接在末尾，猜得多了会落到视野外：让最新的一条保持看得见。
  useEffect(() => {
    if (count > 0)
      latest.current?.scrollIntoView({
        block: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
  }, [count, reduceMotion]);
  const anime = round.questionType === "anime";
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PhaseHeader icon={Headphones} title={anime ? "听歌猜番" : "听歌猜曲"} />
      <SealedSwap
        revealed={revealed}
        sealed={<SealedQuestion round={round} />}
        answer={<OpenQuestion round={round} />}
      />
      <SongAttemptList
        attempts={frame.attempts}
        title={round.solo ? "猜测记录" : "全房猜测"}
        showPlayerName={!round.solo}
      />
      <div ref={latest} aria-hidden="true" />
    </div>
  );
}

function SongResult({ round, frame }: { round: SongReplayRound; frame: SongReplayFrame }) {
  const totalsKnown = frame.unknownScores.size === 0;
  const correct = round.events.filter(({ result }) => result === "correct");
  const soloist = frame.players.at(0);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <SongRoundAnswer
        questionType={round.questionType}
        song={answerSong(round)}
        anime={answerAnime(round)}
      />
      {round.skipped ? (
        <p className="text-center text-sm text-muted-foreground">房主跳过了这一轮</p>
      ) : null}
      {round.solo ? (
        <SoloRoundOutcome
          correct={correct.length > 0}
          me={totalsKnown ? soloist : undefined}
          delta={round.seats.at(0)?.score ?? 0}
          rounds={round.number}
        />
      ) : (
        <SongScoreTable
          scores={songReplayScores(round)}
          contributors={correct.map(({ playerId }) => playerId)}
          breakdown={
            round.difficulty === null
              ? undefined
              : {
                  difficulty: round.difficulty,
                  answerableCount: round.seats.filter(({ part }) => part === "guessing").length,
                  players: round.factors.map((factor) => ({
                    ...factor,
                    score: round.seats.find(({ id }) => id === factor.playerId)?.score ?? 0,
                  })),
                }
          }
          totalsKnown={totalsKnown}
        />
      )}
    </div>
  );
}

/** 猜歌的回放：题目卡在上，全房的作答按先后一条条接上来，最后揭晓。片段与歌词不在记录里，只看得到作答。 */
export function SongReplayStage({
  view,
  replay,
  load,
  roomId,
  onLeave,
}: ReplayStageProps<SongReplay>) {
  const { step, revealed } = view;
  const frame = useMemo(
    () => (replay ? songReplayFrame(replay, step, revealed) : null),
    [replay, step, revealed]
  );
  const round = replay?.round;
  return (
    <ReplayRoom
      view={view}
      load={load}
      omitted={round?.omitted}
      title={GAME_LABELS.song}
      roomId={round?.solo ? undefined : roomId}
      onLeave={onLeave}
      solo={round?.solo}
      center={round ? <HeaderCounter>第 {round.number} 轮</HeaderCounter> : null}
      players={
        frame && round ? (
          <SongPlayerList
            players={frame.players}
            isHost={false}
            phase={frame.scene === "result" ? "roundResult" : "playing"}
            allowSpectators={false}
            questionType={round.questionType}
            maxGuesses={round.maxGuesses ?? undefined}
            unknownScores={frame.unknownScores}
          />
        ) : undefined
      }
      stageKey={frame?.scene ?? "opening"}
    >
      {frame && round ? (
        frame.scene === "result" ? (
          <SongResult round={round} frame={frame} />
        ) : (
          <SongPlaying round={round} frame={frame} revealed={revealed} />
        )
      ) : null}
    </ReplayRoom>
  );
}
