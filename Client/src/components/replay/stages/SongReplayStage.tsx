import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { Film, Headphones, Music2 } from "lucide-react";
import type { SongReplayAudio, SongReplayRound } from "@bakagame/shared";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { HeaderCounter } from "@/components/common/room/RoomHeader";
import { SongVolumeControl } from "@/components/songuessr/layout/SongVolumeControl";
import {
  AnimeAnswerCard,
  SongRoundAnswer,
  SongScoreTable,
  SongSettlementDetails,
  SoloRoundOutcome,
} from "@/components/songuessr/phases/SongRoundResultPhase";
import { SongAttemptList } from "@/components/songuessr/SongAttemptList";
import { SongAudioCue } from "@/components/songuessr/SongAudioCue";
import { SongPlayerList } from "@/components/songuessr/SongPlayerList";
import { Badge } from "@/components/ui/Badge";
import { useReplaySong, type ReplaySong } from "@/hooks/UseReplaySong";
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

/** 放的是哪一段。早先的对局没有记下片段，猜的时候改放副歌。 */
function passageOf(song: SongReplayAudio | null, revealed: boolean): string {
  const whole = song?.chorus === null ? "整首" : "副歌";
  if (revealed) return whole;
  return song?.clip === null ? `${whole} · 当时的片段没有记录` : "音乐片段";
}

/** 卡片顶上的一行：放的是哪一段、放得怎么样。排法与对局作答时的歌词卡一致。 */
function SoundRow({ sound, revealed = false }: { sound: ReplaySong; revealed?: boolean }) {
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">{passageOf(sound.song, revealed)}</h3>
        <SongAudioCue cue={sound.cue} onPlay={sound.play} onRetry={sound.retry} />
      </div>
      {sound.trouble ? <p>{sound.trouble}</p> : null}
    </div>
  );
}

function SealedQuestion({ round }: { round: SongReplayRound }) {
  const anime = round.questionType === "anime";
  const submitter = round.seats.find(({ part }) => part === "submitter");
  return (
    <SealedCard
      icon={anime ? Film : Music2}
      frameClassName={anime ? "h-28 w-20" : "h-28 w-28"}
      title={anime ? "这段出自哪部番？" : "这是哪首歌？"}
      note={submitter ? `${submitter.name} 出的题` : round.automatic ? "自动出题" : undefined}
      badges={
        round.maxGuesses ? <Badge variant="outline">每人 {round.maxGuesses} 次</Badge> : undefined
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
  sound,
}: {
  round: SongReplayRound;
  frame: SongReplayFrame;
  revealed: boolean;
  sound: ReactNode;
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
      <div className="rounded-md bg-muted">
        {sound ? <div className="px-4 pt-4">{sound}</div> : null}
        <SealedSwap
          revealed={revealed}
          sealed={<SealedQuestion round={round} />}
          answer={<OpenQuestion round={round} />}
        />
      </div>
      <SongAttemptList
        attempts={frame.attempts}
        title={round.solo ? "猜测记录" : "全房猜测"}
        showPlayerName={!round.solo}
      />
      <div ref={latest} aria-hidden="true" />
    </div>
  );
}

function SongResult({
  round,
  frame,
  sound,
}: {
  round: SongReplayRound;
  frame: SongReplayFrame;
  sound: ReactNode;
}) {
  const totalsKnown = frame.unknownScores.size === 0;
  const correct = round.events.filter(({ result }) => result === "correct");
  const soloist = frame.players.at(0);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <SongRoundAnswer
        questionType={round.questionType}
        song={answerSong(round)}
        anime={answerAnime(round)}
        sound={sound}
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

/** 猜歌的回放：题目卡在上、放着当时那一段，全房的作答按先后一条条接上来，最后揭晓。 */
export function SongReplayStage({
  view,
  match,
  replay,
  load,
  onLeave,
}: ReplayStageProps<SongReplay>) {
  const { index, step, revealed, running } = view;
  const frame = useMemo(
    () => (replay ? songReplayFrame(replay, step, revealed) : null),
    [replay, step, revealed]
  );
  const round = replay?.round;
  const scene = frame?.scene ?? "opening";
  const hasSong = Boolean(round?.song);
  const audioRef = useRef<HTMLAudioElement>(null);
  const sound = useReplaySong(audioRef, { match, index, hasSong, scene, running });
  return (
    <>
      {/* 换回合不换这个元素：手机浏览器只认被人点过的那一个。严禁加 crossOrigin，理由见房间页。 */}
      <audio ref={audioRef} className="hidden" preload="auto" playsInline />
      <ReplayRoom
        view={view}
        load={load}
        omitted={round?.omitted}
        title={GAME_LABELS.song}
        roomId={round?.solo ? undefined : match.roomId}
        onLeave={onLeave}
        solo={round?.solo}
        center={round ? <HeaderCounter>第 {round.number} 轮</HeaderCounter> : null}
        actions={<SongVolumeControl volume={sound.volume} onVolumeChange={sound.setVolume} />}
        players={
          frame && round ? (
            <SongPlayerList
              players={frame.players}
              isHost={false}
              phase={scene === "result" ? "roundResult" : "playing"}
              allowSpectators={false}
              questionType={round.questionType}
              maxGuesses={round.maxGuesses ?? undefined}
              unknownScores={frame.unknownScores}
            />
          ) : undefined
        }
        stageKey={scene}
      >
        {frame && round ? (
          scene === "result" ? (
            <SongResult
              round={round}
              frame={frame}
              sound={hasSong ? <SoundRow sound={sound} revealed /> : null}
            />
          ) : (
            <SongPlaying
              round={round}
              frame={frame}
              revealed={revealed}
              sound={hasSong ? <SoundRow sound={sound} /> : null}
            />
          )
        ) : null}
      </ReplayRoom>
    </>
  );
}
