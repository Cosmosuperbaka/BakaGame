import type {
  SonGuessrPlayerView,
  SonGuessrRoundMark,
  SonGuessrRoundSummary,
  SongGuessAttempt,
  SongReplayEvent,
  SongReplayRound,
} from "@bakagame/shared";
import { omittedSteps, readingTime, type ReplayStep } from "./Timeline";

export interface SongReplay {
  round: SongReplayRound;
  moments: readonly ReplayStep[];
}

type Seat = SongReplayRound["seats"][number];

/** 开始放歌到第一次作答至少隔多久（毫秒）：先听见歌，再看大家怎么猜。 */
const LISTENING_MS = 5_000;

const OUTCOME: Record<
  SongReplayEvent["result"],
  { verb: string; mark?: ReplayStep["mark"]; hold: number }
> = {
  correct: { verb: "猜中了", mark: "hit", hold: readingTime(10) },
  wrong: { verb: "猜错了", hold: readingTime(4) },
  timeout: { verb: "超时了", hold: readingTime(0) },
  gaveUp: { verb: "放弃了", mark: "out", hold: readingTime(0) },
};

/** 一轮猜歌：放歌、每人作答、揭晓。 */
export function buildSongReplay(round: SongReplayRound): SongReplay {
  const names = new Map(round.seats.map(({ id, name }) => [id, name]));
  return {
    round,
    moments: [
      {
        at: round.startedAt,
        label: round.questionType === "anime" ? "开始听歌猜番" : "开始听歌猜曲",
        hold: round.song ? LISTENING_MS : readingTime(10),
      },
      ...round.events.map(({ at, playerId, result }): ReplayStep => {
        const { verb, ...step } = OUTCOME[result];
        return { at, label: `${names.get(playerId) ?? "已离场玩家"} ${verb}`, ...step };
      }),
      ...omittedSteps(round.omitted, round.events.at(-1)?.at ?? round.startedAt),
      { at: round.endedAt, label: "揭晓答案", mark: "reveal" },
    ],
  };
}

export interface SongReplayFrame {
  scene: "opening" | "playing" | "result";
  players: SonGuessrPlayerView[];
  attempts: SongGuessAttempt[];
  /** 旧记录没存总分的人。 */
  unknownScores: ReadonlySet<string>;
}

/** 同队共用次数与结局：一队算一个作答单位，个人游玩的人自成一个。 */
const unitOf = (seats: readonly Seat[], seat: Seat) =>
  seat.team === null
    ? [seat]
    : seats.filter(({ team, part }) => team === seat.team && part === "guessing");

function standing(round: SongReplayRound, seat: Seat, past: readonly SongReplayEvent[]) {
  const members = new Set(unitOf(round.seats, seat).map(({ id }) => id));
  const attempts = past.filter(({ playerId }) => members.has(playerId));
  const correct = attempts.find(({ result }) => result === "correct");
  const gaveUp = attempts.some(({ result }) => result === "gaveUp");
  const used = attempts.filter(({ result }) => result !== "gaveUp").length;
  const exhausted = round.maxGuesses !== null && used >= round.maxGuesses;
  return { correct, gaveUp, used, exhausted };
}

function playerOf(
  round: SongReplayRound,
  seat: Seat,
  past: readonly SongReplayEvent[],
  over: boolean
): SonGuessrPlayerView {
  const { correct, gaveUp, used, exhausted } = standing(round, seat, past);
  const guessing = seat.part === "guessing";
  // 旧记录没存次数上限，分不清是用尽还是超时，那时不出这枚标记。
  const mark: SonGuessrRoundMark | null = correct
    ? "correct"
    : gaveUp
      ? "gaveUp"
      : exhausted
        ? "outOfGuesses"
        : round.maxGuesses === null
          ? null
          : "timeout";
  const status = correct
    ? correct.playerId === seat.id
      ? "correct"
      : "teamCorrect"
    : gaveUp || exhausted || over
      ? "finished"
      : "guessing";
  return {
    id: seat.id,
    name: seat.name,
    score: (seat.total ?? seat.score) - (over ? 0 : seat.score),
    team: seat.team,
    membership: "active",
    online: true,
    isReady: true,
    isBot: false,
    isHost: false,
    correctGuesses: seat.correctGuesses ?? 0,
    totalGuesses: seat.totalGuesses ?? 0,
    roundMarks: over && guessing && mark ? [mark] : [],
    roundStatus: guessing ? status : seat.part,
    guessesUsed: used,
  };
}

/** 一条作答。还没揭晓时，猜中的那条只说猜中，不带出猜的是什么。 */
function attemptOf(
  round: SongReplayRound,
  event: SongReplayEvent,
  index: number,
  names: ReadonlyMap<string, string>,
  open: boolean
): SongGuessAttempt {
  const base = {
    id: `${round.number}-${index}`,
    playerId: event.playerId,
    playerName: names.get(event.playerId) ?? "已离场玩家",
    guessNumber: event.guessNumber,
    createdAt: event.at,
    result: event.result,
  };
  if (event.result === "correct" && !open) return base;
  return {
    ...base,
    guessedSong: event.song ? { id: base.id, ...event.song } : undefined,
    guessedAnime: event.anime
      ? { id: base.id, name: event.anime, nameCn: event.anime, tags: [], metaTags: [] }
      : undefined,
    feedback: event.feedback ?? undefined,
  };
}

/** 第几步的画面，只由前几次作答推出来。 */
export function songReplayFrame(
  { round, moments }: SongReplay,
  step: number,
  revealed: boolean
): SongReplayFrame {
  const over = step >= moments.length;
  const past = round.events.slice(0, Math.max(0, step - 1));
  const names = new Map(round.seats.map(({ id, name }) => [id, name]));
  return {
    scene: step === 0 ? "opening" : over ? "result" : "playing",
    players: round.seats.map((seat) => playerOf(round, seat, past, over)),
    attempts: past.map((event, index) => attemptOf(round, event, index, names, revealed || over)),
    unknownScores: new Set(round.seats.filter(({ total }) => total === null).map(({ id }) => id)),
  };
}

/** 揭晓时的得分表，按房间总分排；旧记录没有总分时按这一轮的得分排。 */
export function songReplayScores(round: SongReplayRound): SonGuessrRoundSummary["scores"] {
  return round.seats
    .map((seat) => ({
      playerId: seat.id,
      playerName: seat.name,
      score: seat.total ?? 0,
      delta: seat.score,
      correctGuesses: seat.correctGuesses ?? 0,
      totalGuesses: seat.totalGuesses ?? 0,
    }))
    .sort((a, b) => b.score - a.score || b.delta - a.delta);
}
