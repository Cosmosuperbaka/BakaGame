import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleSlash, Eye, Flag, Headphones, Users, type LucideIcon } from "lucide-react";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { SongLyricPlayer } from "@/components/songuessr/lyrics/SongLyricPlayer";
import { SongAttemptList } from "@/components/songuessr/SongAttemptList";
import { SongAudioCue } from "@/components/songuessr/SongAudioCue";
import {
  AnimeAutoFilterSummary,
  SongAutoFilterSummary,
} from "@/components/songuessr/settings/SongSettingsPanels";
import { registerAgentAudioClip } from "@/lib/AgentAudioClip";
import { listItem } from "@/lib/motion/Choreography";
import { receiptCard, receiptMarkFollow } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import type { SongGameAreaProps } from "./SongGameAreaProps";
import { SongGuessBar } from "./SongGuessBar";
import type {
  SongLyricLine,
  SonGuessrPlayerView,
  SonGuessrPrivateState,
  SonGuessrRoomSnapshot,
} from "@bakagame/shared";

/** 当前回合快照：`GameStage` 只在 `playing` 且回合存在时才进入作答阶段组件。 */
type Round = NonNullable<SonGuessrRoomSnapshot["currentRound"]>;

/** 作答阶段各组件共用的入参：整包区域属性加上已确认存在的当前回合。 */
type PlayingPhaseProps = SongGameAreaProps & { round: Round };

/** 本人在本轮的作答进度：还能猜、音频未就绪、猜中、队友猜中、投降、次数用尽。 */
type GuessStage = "guessing" | "preparing" | "correct" | "teamCorrect" | "gaveUp" | "exhausted";

function resolveGuessStage(
  privateState: SonGuessrPrivateState,
  me?: SonGuessrPlayerView
): GuessStage {
  if (privateState.canGuess || privateState.canGiveUp) return "guessing";
  const mine = privateState.visibleAttempts.filter(
    (attempt) => attempt.playerId === privateState.playerId
  );
  if (me?.roundStatus === "teamCorrect") return "teamCorrect";
  // 组队时投降由任一队员发起、记在发起者名下，全队共享结果；可见记录只含本人与队友
  if (privateState.visibleAttempts.some((attempt) => attempt.result === "gaveUp")) return "gaveUp";
  if (me?.roundStatus === "correct" || mine.some((attempt) => attempt.result === "correct"))
    return "correct";
  if (privateState.remainingGuesses > 0 && me?.roundStatus !== "finished") return "preparing";
  return "exhausted";
}

const RECEIPTS: Record<
  Exclude<GuessStage, "guessing" | "preparing">,
  { icon: LucideIcon; tone: string; mark: string; text: string }
> = {
  correct: {
    icon: Check,
    tone: "border-success/40 bg-success/10 text-success",
    mark: "text-success",
    text: "猜中了",
  },
  teamCorrect: {
    icon: Users,
    tone: "border-success/40 bg-success/10 text-success",
    mark: "text-success",
    text: "队友已猜中",
  },
  gaveUp: {
    icon: Flag,
    tone: "border-dashed bg-muted/40 text-muted-foreground",
    mark: "text-muted-foreground",
    text: "你已放弃本回合",
  },
  exhausted: {
    icon: CircleSlash,
    tone: "border-dashed bg-muted/40 text-muted-foreground",
    mark: "text-muted-foreground",
    text: "猜测次数已用完",
  },
};

/** 作答结束的回执：卡片回弹落位，图标晚一拍落下；猜中着成功色，投降与用尽取中性同款。 */
function GuessReceipt({ stage, solo }: { stage: keyof typeof RECEIPTS; solo: boolean }) {
  const { icon: Icon, tone, mark, text } = RECEIPTS[stage];
  return (
    <motion.div
      {...receiptCard}
      className={cn(
        "flex items-center justify-center gap-2 rounded-md border px-4 py-3 text-sm",
        tone
      )}
    >
      <motion.span
        aria-hidden="true"
        className={cn("flex", mark)}
        initial={receiptMarkFollow.initial}
        animate={receiptMarkFollow.animate}
        transition={receiptMarkFollow.transition}
      >
        <Icon className="h-4 w-4" />
      </motion.span>
      {/* 单人模式下一人作答完即进入结算，不必等谁 */}
      <span>{solo ? text : `${text}，等待其他玩家`}</span>
    </motion.div>
  );
}

/** 猜测记录标题：看得到全房就用全房，混进队友的用本队，否则只是我的。 */
const attemptListTitle = (canObserveAllAttempts: boolean, teamAttempts: boolean): string =>
  canObserveAllAttempts ? "全房猜测" : teamAttempts ? "本队猜测" : "我的猜测";

/** 我自己已经猜过的条目 id，供答题框把它们标成已选。 */
const myGuessedIds = (privateState: SonGuessrPrivateState): string[] =>
  privateState.visibleAttempts
    .filter((attempt) => attempt.playerId === privateState.playerId)
    .flatMap((attempt) => attempt.guessedAnime?.id ?? attempt.guessedSong?.id ?? []);

/** 没有歌词时传同一个空数组：每次渲染新建一个会让歌词播放器把它当成新歌词，白白重排一遍。 */
const NO_LINES: SongLyricLine[] = [];

/**
 * 歌词随音频一起亮相：本机音频能从片段起点播了才揭开，弱网下不让歌词先于声音出现。
 * 加载失败、或服务端已经开始替本人计时（就绪宽限期到了、重连回到进行中的回合）时也揭开，
 * 不让玩家对着空框倒计时。同一回合揭开过就不再收回：失败后重试重新加载的那几秒，歌词照旧留着。
 */
function useLyricsRevealed(roundNumber: number, revealNow: boolean): boolean {
  const [revealedRound, setRevealedRound] = useState<number | null>(null);
  if (revealNow && revealedRound !== roundNumber) setRevealedRound(roundNumber);
  return revealNow || revealedRound === roundNumber;
}

/** 片段展示区：开歌词挂歌词播放器，关掉后给同一外壳的提示。 */
function ClipArea({
  snapshot,
  privateState,
  round,
  audioRef,
  audioPlaybackState,
  audioStatus,
}: PlayingPhaseProps) {
  const revealed = useLyricsRevealed(
    round.roundNumber,
    audioStatus !== "loading" || privateState.canGuess
  );
  if (!snapshot.settings.showLyrics) {
    // 与歌词框（SongLyricPlayer 的无歌词态）同一外壳
    return (
      <p className="flex h-24 items-center justify-center rounded-md bg-background p-3 text-center text-sm text-muted-foreground sm:h-28 sm:p-4">
        本房间已关闭歌词提示，请根据音乐进行猜测
      </p>
    );
  }
  return (
    <SongLyricPlayer
      lines={round.lyricClip?.lines ?? NO_LINES}
      clipStartTime={round.lyricClip?.startTime}
      audioRef={audioRef}
      audioPlaybackState={audioPlaybackState}
      audioStatus={audioStatus}
      concealed={!revealed}
    />
  );
}

/** 已提交答案的本轮回执：猜番显示番名，猜曲显示歌名与歌手。 */
function RoundAnswerNotice({
  anime,
  privateState,
}: {
  anime: boolean;
  privateState: SonGuessrPrivateState;
}) {
  if (anime && privateState.submittedAnime) {
    return (
      <div className="break-words rounded-md border border-primary/40 bg-primary/5 px-4 py-3 text-sm">
        本轮答案：
        <strong>{privateState.submittedAnime.nameCn || privateState.submittedAnime.name}</strong>
      </div>
    );
  }
  if (!privateState.submittedSong) return null;
  return (
    <div className="break-words rounded-md border border-primary/40 bg-primary/5 px-4 py-3 text-sm">
      本轮答案：<strong>{privateState.submittedSong.title}</strong> ·{" "}
      {privateState.submittedSong.artist}
    </div>
  );
}

/**
 * 旁观与队友观战的说明：与投降、用尽回执同一套中性虚线框加图标，
 * 不再是一行夹在答案条与猜测表之间、看不出归属的裸灰字。
 */
function ObserverNotice({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 rounded-md border border-dashed bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {text}
    </p>
  );
}

/** 作答区：旁观与队友观战各一条提示，出题人答完后不再出控件，其余按 stage 交叉换入。 */
function AttemptArea({ props, stage }: { props: PlayingPhaseProps; stage: GuessStage }) {
  const { snapshot, privateState, me } = props;

  if (me?.membership === "spectator") {
    return <ObserverNotice icon={Eye} text="你正在旁观本轮游戏" />;
  }
  if (privateState.teamObserver) {
    return <ObserverNotice icon={Users} text="队友出题，你本局观战" />;
  }
  if (privateState.isSubmitter && stage !== "guessing") return null;

  return (
    // 作答的几种状态在同一处交叉：旧的抽出文档流淡去，新的同时落位
    <AnimatePresence initial={false} mode="popLayout">
      {stage === "guessing" ? (
        <SongGuessBar key="guessing" {...props} guessedIds={myGuessedIds(privateState)} />
      ) : stage === "preparing" ? (
        <motion.p
          key="preparing"
          variants={listItem}
          initial="initial"
          animate="animate"
          exit="exit"
          role="status"
          className="text-center text-sm text-muted-foreground"
        >
          音频准备中，请稍候…
        </motion.p>
      ) : (
        // 入场交给回执卡自己的回弹，外层只负责退场
        <motion.div key={stage} variants={listItem} exit="exit" role="status">
          <GuessReceipt stage={stage} solo={snapshot.solo} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** 听歌作答阶段：片段、本轮答案、作答控件与猜测记录。 */
export function SongPlayingPhase(props: PlayingPhaseProps) {
  const {
    snapshot,
    privateState,
    me,
    audioStatus,
    audioPlaybackState,
    round,
    onPlayAudio,
    onRetryAudio,
  } = props;
  const anime = snapshot.settings.questionType === "anime";
  const canObserveAllAttempts =
    privateState.isSubmitter || privateState.teamObserver || me?.membership === "spectator";
  // 组队时可见记录里混着队友的猜测，标题与每行都写明是谁猜的
  const teamAttempts =
    !canObserveAllAttempts &&
    privateState.visibleAttempts.some((attempt) => attempt.playerId !== privateState.playerId);
  const hasLyrics = (round.lyricClip?.lines?.length ?? 0) > 0;
  const stage = resolveGuessStage(privateState, me);
  const { audioUrl } = round;
  const clipStart = round.lyricClip?.startTime;
  const clipEnd = round.lyricClip?.endTime;
  // 接管时 Agent 点「播放片段」要能听到同一段：登记本回合的站内地址与区间，换回合或离开即撤销。
  useEffect(() => {
    if (!audioUrl || clipStart === undefined || clipEnd === undefined) return undefined;
    return registerAgentAudioClip({ src: audioUrl, startTime: clipStart, endTime: clipEnd });
  }, [audioUrl, clipStart, clipEnd]);

  return (
    <div className="relative mx-auto max-w-2xl space-y-5">
      <PhaseHeader icon={Headphones} title={anime ? "听歌猜番" : "听歌猜曲"} />
      <section className="space-y-5 rounded-md bg-muted p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {snapshot.settings.showLyrics && hasLyrics ? "歌词片段" : "音乐片段"}
          </h3>
          <SongAudioCue
            cue={
              props.audioNeedsGesture
                ? "idle"
                : audioStatus === "ready"
                  ? audioPlaybackState
                  : audioStatus
            }
            onPlay={onPlayAudio}
            onRetry={onRetryAudio}
          />
        </div>
        {snapshot.settings.questionMode === "automatic" ? (
          anime ? (
            <AnimeAutoFilterSummary snapshot={snapshot} />
          ) : (
            <SongAutoFilterSummary snapshot={snapshot} />
          )
        ) : null}
        <ClipArea {...props} />
        <RoundAnswerNotice anime={anime} privateState={privateState} />
      </section>
      <AttemptArea props={props} stage={stage} />
      <SongAttemptList
        attempts={privateState.visibleAttempts}
        title={attemptListTitle(canObserveAllAttempts, teamAttempts)}
        showPlayerName={canObserveAllAttempts || teamAttempts}
      />
    </div>
  );
}
