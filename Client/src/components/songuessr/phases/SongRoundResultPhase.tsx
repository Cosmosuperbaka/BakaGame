import type { ReactNode } from "react";
import { motion, type Variants } from "framer-motion";
import { Check, Film, Music2, Trophy, X } from "lucide-react";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { ScoreTable, type ScoreTableColumn } from "@/components/common/room/ScoreTable";
import { SettledReplay } from "@/components/replay/SettledReplay";
import { followDelay, listItem } from "@/lib/motion/Choreography";
import { revealCard } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import { useSonGuessrStore } from "@/stores/UseSonGuessrStore";
import type { SongRunCommand } from "@/components/songuessr/UseSongRoom";
import {
  BANGUMI_TRACK_KIND_LABELS,
  hasMusicAccount,
  refineTrackKindByText,
} from "@bakagame/shared/values";
import type {
  BangumiMusicTrack,
  BangumiMusicTrackKind,
  SonGuessrPlayerView,
  SonGuessrPrivateState,
  SonGuessrRoomSnapshot,
  SonGuessrRoundSummary,
  SongQuestionType,
} from "@bakagame/shared";

/**
 * 徽章文案：类型判定与服务端**共用同一份规则**（`refineTrackKindByText`），
 * 客户端只负责把 kind 翻成中文标签。这里不再复刻一套正则 —— 两端各写一份的结果
 * 是同一首歌在服务端算成「原声带」、客户端显示成「主题曲」（用户截图反馈过）。
 */
function formatTrackKind(
  kind?: BangumiMusicTrackKind,
  track?: BangumiMusicTrack,
  song?: SonGuessrRoundSummary["song"]
): string {
  const candidateText = `${track?.title ?? ""} ${song?.title ?? ""} ${song?.album ?? ""} ${song?.encyclopedia?.tags?.join(" ") ?? ""}`;
  const effectiveKind = refineTrackKindByText(track?.kind ?? kind ?? "theme", candidateText);
  return BANGUMI_TRACK_KIND_LABELS[effectiveKind] ?? "主题曲";
}

/**
 * 歌曲信息。`answer` 是答案卡本身（标题 `text-xl`）；`related` 是番剧答案下的关联歌曲，标题降一档。
 */
export function SongSettlementDetails({
  song,
  trackKindBadge,
  variant = "answer",
}: {
  song: AnswerSong;
  trackKindBadge?: ReactNode;
  variant?: "answer" | "related";
}) {
  const related = variant === "related";
  const Title = related ? "h4" : "h3";
  return (
    <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-start sm:text-left">
      {song.pictureUrl ? (
        <img src={song.pictureUrl} alt="" className="h-28 w-28 rounded-md object-cover shadow-sm" />
      ) : (
        <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-md bg-background">
          <Music2 className="h-9 w-9 text-muted-foreground" aria-hidden="true" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
          <Title className={cn("break-words font-semibold", related ? "text-lg" : "text-xl")}>
            {song.title}
          </Title>
          {trackKindBadge}
        </div>
        <p className="mt-1 text-muted-foreground">
          {song.artist}
          {song.album ? ` · ${song.album}` : ""}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2 text-xs sm:justify-start">
          {song.releaseYear ? <Badge variant="outline">{song.releaseYear}</Badge> : null}
          {song.language ? <Badge variant="outline">{song.language}</Badge> : null}
          {song.encyclopedia?.tags?.map((tag) => (
            <Badge key={tag} variant="outline">
              {tag}
            </Badge>
          ))}
        </div>

        {song.encyclopedia?.aliases?.length ? (
          <p className="mt-3 text-xs text-muted-foreground">
            别名：{song.encyclopedia.aliases.join("、")}
          </p>
        ) : null}
        {song.encyclopedia?.summary ? (
          <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
            {song.encyclopedia.summary}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** 答案里歌曲的那一半：对局结算带全套资料，回放只有记录存下的几项。 */
type AnswerSong = Omit<SonGuessrRoundSummary["song"], "id">;

/** 累计得分在答案卡落定之后再滚，读作这一轮的分数落进了总分。 */
const SOLO_ROLL_DELAY = revealCard.settle;

export function SoloRoundOutcome({
  correct,
  me,
  delta,
  rounds,
}: {
  correct: boolean;
  /** 累计得分与答对几轮取自这里；回放旧记录里没有这些数，不给就只说这一轮的结果 */
  me?: SonGuessrPlayerView;
  /** 本轮得分，累计得分从 `score - delta` 滚起 */
  delta: number;
  rounds: number;
}) {
  const Icon = correct ? Check : X;
  return (
    <section className="rounded-md bg-muted p-4 text-center">
      <p
        className={cn(
          "flex items-center justify-center gap-1.5 text-base font-semibold",
          correct ? "text-success" : "text-destructive"
        )}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {correct ? "本轮答对" : "本轮未答对"}
      </p>
      {me ? (
        <div className="mt-2 flex items-center justify-center gap-4 text-sm text-muted-foreground">
          <span>
            累计得分{" "}
            <AnimatedNumber
              value={me.score}
              from={me.score - delta}
              delay={SOLO_ROLL_DELAY}
              gain="above"
            />
          </span>
          <span data-testid="solo-correct-rounds">
            答对 {me.correctGuesses}/{rounds} 轮
          </span>
        </div>
      ) : null}
    </section>
  );
}

const SONG_SCORE_COLUMNS: ScoreTableColumn[] = [
  { key: "delta", header: "本轮", signed: true },
  { key: "score", header: "总分", tone: "strong" },
  { key: "hits", header: "命中", tone: "muted" },
];

/**
 * 多人模式的得分统计：服务端已按总分从高到低排好，已有得分的首行加奖杯。
 *
 * 新口径给每个猜中者附上系数拆解（`score = round(10 × 速度 × 精度)`），
 * 出题人得分由整轮难度分决定，难度跟着标题一起给出，否则表里几个数字读不出因果。
 * 旧口径与历史对局没有 `breakdown`，此时退回原来的纯得分表。
 */
export function SongScoreTable({
  scores,
  contributors,
  breakdown,
  totalsKnown = true,
}: {
  scores: SonGuessrRoundSummary["scores"];
  /** 本轮答对的玩家：行落定后浮起浅底，与奖杯各说一件事 */
  contributors: string[];
  breakdown?: SonGuessrRoundSummary["breakdown"];
  /** 旧的对局记录没有存总分与命中数，那时只出本轮得分，也不评第一名。 */
  totalsKnown?: boolean;
}) {
  const correctIds = new Set(contributors);
  const factors = new Map((breakdown?.players ?? []).map((factor) => [factor.playerId, factor]));
  return (
    <ScoreTable
      title={breakdown ? `得分统计 · 难度 ${breakdown.difficulty.toFixed(2)}` : "得分统计"}
      columns={totalsKnown ? SONG_SCORE_COLUMNS : SONG_SCORE_COLUMNS.slice(0, 1)}
      ranked
      rows={scores.map((score, index) => {
        const factor = factors.get(score.playerId);
        return {
          key: score.playerId,
          name:
            totalsKnown && index === 0 && score.score > 0 ? (
              <span className="inline-flex items-center gap-1">
                <Trophy className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                <span className="sr-only">第一名：</span>
                {score.playerName}
              </span>
            ) : (
              score.playerName
            ),
          detail: factor
            ? [`速度 ${factor.speed.toFixed(2)}`, `精度 ${factor.precision.toFixed(2)}`]
            : undefined,
          cells: {
            delta: score.delta,
            score: score.score,
            hits: `${score.correctGuesses}/${score.totalGuesses}`,
          },
          rollFrom: { score: score.score - score.delta },
          contributor: correctIds.has(score.playerId),
        };
      })}
    />
  );
}

/** 番剧答案卡里的关联歌曲段：晚卡片一拍再推入。 */
const RELATED_SONG_REVEAL: Variants = {
  initial: {},
  animate: { transition: { delayChildren: followDelay } },
};

export interface SongRoundResultPhaseProps {
  snapshot: SonGuessrRoomSnapshot;
  privateState: SonGuessrPrivateState;
  me?: SonGuessrPlayerView;
  isHost: boolean;
  run: SongRunCommand;
  isPending?: (type: string) => boolean;
}

/** 猜番的答案：番剧封面与资料，下面晚一拍推入关联歌曲（答案的从属信息）。 */
export function AnimeAnswerCard({
  anime,
  song,
  trackKind,
}: {
  anime: NonNullable<SonGuessrRoundSummary["anime"]>;
  song: AnswerSong | null;
  trackKind?: string;
}) {
  return (
    <>
      <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-start sm:text-left">
        {anime.imageUrl ? (
          <img
            src={anime.imageUrl}
            alt=""
            className="h-28 w-20 rounded-md object-cover shadow-sm"
          />
        ) : (
          <div className="flex h-28 w-20 shrink-0 items-center justify-center rounded-md bg-background">
            <Film className="h-9 w-9 text-muted-foreground" aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-xl font-semibold">{anime.nameCn || anime.name}</h3>
          <p className="mt-1 text-muted-foreground">{anime.name}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2 text-xs sm:justify-start">
            {anime.year ? <Badge variant="outline">{anime.year}</Badge> : null}
            {anime.rating ? <Badge variant="outline">评分 {anime.rating.toFixed(1)}</Badge> : null}
            {anime.tags.slice(0, 5).map((tag) => (
              <Badge key={tag} variant="outline">
                {tag}
              </Badge>
            ))}
          </div>
        </div>
      </div>

      {/* 关联歌曲是答案的从属信息：分隔线随卡片就位，内容晚一拍推入 */}
      {song ? (
        <motion.div
          variants={RELATED_SONG_REVEAL}
          initial="initial"
          animate="animate"
          className="border-t border-background pt-4"
        >
          <motion.div variants={listItem} className="origin-left">
            <div className="mb-3 flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground sm:justify-start">
              <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>关联歌曲</span>
            </div>
            <SongSettlementDetails
              variant="related"
              song={song}
              trackKindBadge={trackKind ? <Badge variant="default">{trackKind}</Badge> : null}
            />
          </motion.div>
        </motion.div>
      ) : null}
    </>
  );
}

/** 「答案揭晓」与答案卡：整卡沉一下再抬起亮相、放回原位。对局结算与回放的揭晓共用。 */
export function SongRoundAnswer({
  questionType,
  song,
  anime,
  trackKind,
}: {
  questionType: SongQuestionType;
  song: AnswerSong | null;
  anime?: SonGuessrRoundSummary["anime"];
  /** 猜番时关联歌曲的类型（主题曲、原声带……） */
  trackKind?: string;
}) {
  return (
    <>
      <PhaseHeader icon={questionType === "anime" ? Film : Music2} title="答案揭晓" />
      <motion.section
        initial={revealCard.initial}
        animate={revealCard.animate}
        transition={revealCard.transition}
        className="reveal-lift space-y-4 rounded-md bg-muted p-4"
      >
        {questionType === "anime" && anime ? (
          <AnimeAnswerCard anime={anime} song={song} trackKind={trackKind} />
        ) : song ? (
          <SongSettlementDetails song={song} />
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            这一轮的答案没有留在记录里
          </p>
        )}
      </motion.section>
    </>
  );
}

/** 房主的回合收尾操作：返回等待阶段（单人为结束本局）与再来一轮，在途命令期间互斥禁用。 */
function RoundActions({
  snapshot,
  run,
  isPending,
  children,
}: Pick<SongRoundResultPhaseProps, "snapshot" | "run" | "isPending"> & {
  children?: ReactNode;
}) {
  const isNextRound = Boolean(isPending?.("song.game.nextRound"));
  const isFinishing = Boolean(isPending?.("song.game.finish"));
  const nextRoundBlocked =
    snapshot.settings.questionMode === "automatic" && !hasMusicAccount(snapshot);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-center gap-2">
        {children}
        <Button
          variant="outline"
          size="lg"
          disabled={isFinishing || isNextRound}
          loading={isFinishing}
          onClick={() => void run("song.game.finish")}
          data-agent-control="song.finish"
        >
          {snapshot.solo ? "结束本局" : "返回等待阶段"}
        </Button>
        <Button
          size="lg"
          disabled={nextRoundBlocked || isNextRound || isFinishing}
          loading={isNextRound}
          onClick={() => void run("song.game.nextRound")}
          data-agent-control="song.nextRound"
        >
          再来一轮
        </Button>
      </div>
      {/* 自动出题缺账号时「再来一轮」是灰的：说出原因和出路，否则房主只看到按钮按不动 */}
      {nextRoundBlocked ? (
        <p className="text-center text-xs text-muted-foreground">
          自动出题需要可用的网易云或 QQ 音乐账号，{snapshot.solo ? "结束本局" : "返回等待阶段"}
          登录后再继续。
        </p>
      ) : null}
    </div>
  );
}

export function SongRoundResultPhase({
  snapshot,
  privateState,
  me,
  isHost,
  run,
  isPending,
}: SongRoundResultPhaseProps) {
  const summary = snapshot.roundSummary;
  if (!summary) return null;
  const played = summary.scores.some(({ playerId }) => playerId === me?.id);
  const replay =
    summary.record && played && me?.account ? (
      <SettledReplay
        game="song"
        record={summary.record}
        notify={useSonGuessrStore.getState().showToast}
      />
    ) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <SongRoundAnswer
        questionType={snapshot.settings.questionType}
        song={summary.song}
        anime={summary.anime}
        trackKind={formatTrackKind(summary.animeTrack?.kind, summary.animeTrack, summary.song)}
      />
      {snapshot.solo ? (
        <SoloRoundOutcome
          correct={summary.correctPlayerIds.includes(privateState.playerId)}
          me={me}
          delta={
            summary.scores.find((score) => score.playerId === privateState.playerId)?.delta ?? 0
          }
          rounds={summary.roundNumber}
        />
      ) : (
        <SongScoreTable
          scores={summary.scores}
          contributors={summary.correctPlayerIds}
          breakdown={summary.breakdown}
        />
      )}
      {isHost ? (
        <RoundActions snapshot={snapshot} run={run} isPending={isPending}>
          {replay}
        </RoundActions>
      ) : (
        <div className="flex flex-col items-center gap-3">
          {replay}
          {/* 自动出题同样由房主点「再来一轮」才开始，措辞不分出题方式 */}
          <p className="text-center text-sm text-muted-foreground">等待房主开始下一轮</p>
        </div>
      )}
    </div>
  );
}
