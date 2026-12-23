import { createDefaultCEESettings } from "@bakagame/shared/values";
import type {
  CEEGuess,
  CEEPlayer,
  CEEPrivateState,
  CEEReplayEvent,
  CEEReplayRound,
  CEERoomSnapshot,
} from "@bakagame/shared";
import { omittedSteps, readingTime, type ReplayStep } from "./Timeline";

export interface CEEReplay {
  round: CEEReplayRound;
  moments: readonly ReplayStep[];
}

type Seat = CEEReplayRound["seats"][number];
type GuessEvent = Extract<CEEReplayEvent, { type: "guess" }>;

/** 旁观的人不在名单里，用一个不会撞上席位编号的身份。 */
const VIEWER_ID = "replay-viewer";

const seatNames = ({ seats }: CEEReplayRound) => new Map(seats.map(({ id, name }) => [id, name]));

const nameIn = (names: ReadonlyMap<string, string>, id: string) => names.get(id) ?? "已离场玩家";

const characterName = ({ character, characterName: recorded }: GuessEvent) =>
  character?.nameCn || character?.name || recorded;

function stepOf(event: CEEReplayEvent, names: ReadonlyMap<string, string>): ReplayStep {
  const { at } = event;
  if (event.type !== "guess") {
    const who = event.playerIds.map((id) => nameIn(names, id)).join("、");
    return event.type === "surrender"
      ? { at, label: `${who} 放弃了`, mark: "out", hold: readingTime(0) }
      : { at, label: `${who} 超时了`, hold: readingTime(0) };
  }
  const who = nameIn(names, event.playerId);
  // 猜中的那条只说猜中：悬停在刻度上时会提前看到这句话。
  if (event.correct) return { at, label: `${who} 猜中了`, mark: "hit", hold: readingTime(16) };
  return {
    at,
    label: `${who} 猜了${characterName(event)}${event.partial ? "，作品命中" : ""}`,
    hold: readingTime(8),
  };
}

/** 一局猜角色：开始、每人出手、揭晓。 */
export function buildCEEReplay(round: CEEReplayRound): CEEReplay {
  const names = seatNames(round);
  return {
    round,
    moments: [
      { at: round.startedAt, label: "开始猜角色", hold: readingTime(8) },
      ...round.events.map((event) => stepOf(event, names)),
      ...omittedSteps(round.omitted, round.events.at(-1)?.at ?? round.startedAt),
      { at: round.endedAt, label: "揭晓角色", mark: "reveal" },
    ],
  };
}

/** 一次出手。旧记录没有角色编号，算不出反馈，只剩一个名字。 */
export interface CEEReplayPick {
  id: string;
  playerName: string;
  name: string;
  correct: boolean;
  partial: boolean;
  /** 能放进猜测表的那一份；旧记录为 `null`。 */
  guess: CEEGuess | null;
}

/** 一张猜测表：一个人，或共用次数的一队。 */
export interface CEEReplayBoard {
  id: string;
  name: string;
  attempts: number;
  marks: string;
  status: CEEPlayer["status"];
  picks: CEEReplayPick[];
  /** 刚刚出手、放弃或超时的那张。 */
  active: boolean;
}

export interface CEEReplayFrame {
  scene: "opening" | "guessing" | "result";
  boards: CEEReplayBoard[];
  /** 全场的出手，按先后。 */
  picks: CEEReplayPick[];
  snapshot: CEERoomSnapshot;
  privateState: CEEPrivateState;
  unknownScores: ReadonlySet<string>;
}

interface Unit {
  id: string;
  name: string;
  seats: Seat[];
}

/** 作答的单位：同队共用一份次数与记录，个人自成一个；出题的人和他的队友不作答。 */
function unitsOf({ seats, setterId }: CEEReplayRound): Unit[] {
  const setterTeam = seats.find(({ id }) => id === setterId)?.team ?? null;
  const units = new Map<string, Unit>();
  for (const seat of seats) {
    if (seat.id === setterId || (setterTeam !== null && seat.team === setterTeam)) continue;
    const id = seat.team === null ? seat.id : `team-${seat.team}`;
    const unit = units.get(id);
    if (unit) unit.seats.push(seat);
    else
      units.set(id, {
        id,
        name: seat.team === null ? seat.name : `${seat.team} 队`,
        seats: [seat],
      });
  }
  return [...units.values()];
}

const involves = (event: CEEReplayEvent, ids: ReadonlySet<string>) =>
  event.type === "guess"
    ? ids.has(event.playerId)
    : event.playerIds.some((playerId) => ids.has(playerId));

const guessMark = ({ correct, partial }: GuessEvent, attempts: number) => {
  if (correct) return attempts === 1 ? "✔👑" : "✔✌";
  return partial ? "💡" : "❌";
};

/** 与服务端同一套标记串：玩家栏据此画出每一次的结果。 */
function progressOf(events: readonly CEEReplayEvent[], maxAttempts: number | null) {
  let attempts = 0;
  let marks = "";
  let solver: string | null = null;
  let surrendered = false;
  for (const event of events) {
    if (event.type === "guess") {
      attempts += 1;
      marks += guessMark(event, attempts);
      if (event.correct) solver = event.playerId;
    } else if (event.type === "surrender") {
      surrendered = true;
      marks += "🏳️";
    } else {
      attempts += event.used;
      marks += "⏱️".repeat(event.used);
    }
  }
  const exhausted = !solver && !surrendered && maxAttempts !== null && attempts >= maxAttempts;
  return { attempts, marks: exhausted ? `${marks}💀` : marks, solver, surrendered, exhausted };
}

type Progress = ReturnType<typeof progressOf>;

const statusOf = (
  { solver, surrendered, exhausted }: Progress,
  playerId: string
): CEEPlayer["status"] => {
  if (solver) return solver === playerId ? "solved" : "teamWon";
  if (surrendered) return "surrendered";
  return exhausted ? "exhausted" : "playing";
};

/** 同步模式正在进行的那一轮：看下一次出手属于第几轮，没有下一次就停在最后一轮。 */
function syncRoundAt({ events }: CEEReplayRound, settled: number) {
  const isGuess = (event: CEEReplayEvent): event is GuessEvent => event.type === "guess";
  const next = events.slice(settled).find(isGuess) ?? events.findLast(isGuess);
  return next?.syncRound ?? 1;
}

function pickOf(event: GuessEvent, id: string, names: ReadonlyMap<string, string>): CEEReplayPick {
  const { playerId, correct, partial, syncRound, at, character, feedback } = event;
  const playerName = nameIn(names, playerId);
  return {
    id,
    playerName,
    name: characterName(event),
    correct,
    partial,
    guess:
      character && feedback
        ? {
            id,
            playerId,
            playerName,
            character,
            correct,
            partial,
            syncRound: syncRound ?? 0,
            createdAt: at,
            feedback,
          }
        : null,
  };
}

/** 第几步的画面，只由前几次出手推出来。 */
export function ceeReplayFrame(
  { round, moments }: CEEReplay,
  step: number,
  roomId: string
): CEEReplayFrame {
  const over = step >= moments.length;
  const settled = Math.min(round.events.length, Math.max(0, step - 1));
  const past = round.events.slice(0, settled);
  const names = seatNames(round);
  const { maxAttempts, syncMode, nonstopMode } = round.rules;
  const syncRound = syncRoundAt(round, settled);
  const indexed = past.map((event, index) => ({ event, id: `${round.number}-${index}` }));
  const pickAll = (list: typeof indexed) =>
    list.flatMap(({ event, id }) => (event.type === "guess" ? [pickOf(event, id, names)] : []));

  const players = new Map<string, CEEPlayer>();
  const seat = ({ id, name, team, total, score }: Seat): CEEPlayer => ({
    id,
    name,
    team,
    online: true,
    ready: true,
    membership: "active",
    score: (total ?? score) - (over ? 0 : score),
    status: "observing",
    attempts: 0,
    marks: "",
    syncCompleted: false,
  });
  for (const item of round.seats) players.set(item.id, seat(item));

  const boards = unitsOf(round).map(({ id, name, seats }): CEEReplayBoard => {
    const members = new Set(seats.map((item) => item.id));
    const own = indexed.filter(({ event }) => involves(event, members));
    const progress = progressOf(
      own.map(({ event }) => event),
      maxAttempts
    );
    const syncCompleted =
      syncMode && own.some(({ event }) => event.type === "guess" && event.syncRound === syncRound);
    for (const item of seats)
      players.set(item.id, {
        ...seat(item),
        status: statusOf(progress, item.id),
        attempts: progress.attempts,
        marks: progress.marks,
        syncCompleted,
      });
    const last = past.at(-1);
    return {
      id,
      name,
      attempts: progress.attempts,
      marks: progress.marks,
      status: statusOf(progress, progress.solver ?? seats[0].id),
      picks: pickAll(own),
      active: !over && last !== undefined && involves(last, members),
    };
  });

  const picks = pickAll(indexed);
  return {
    scene: step === 0 ? "opening" : over ? "result" : "guessing",
    boards,
    picks,
    snapshot: {
      roomId,
      source: "native",
      name: `第 ${round.number} 局`,
      visibility: "public",
      hasPassword: false,
      allowSpectators: false,
      bakaAntiCheat: false,
      hostPlayerId: "",
      phase: over ? "settled" : "guessing",
      // 旧记录没存次数上限，给 0，名单里只写用了几次。
      settings: {
        ...createDefaultCEESettings(),
        syncMode,
        nonstopMode,
        maxAttempts: maxAttempts ?? 0,
      },
      players: [...players.values()],
      roundNumber: round.number,
      syncRound,
      setterPlayerId: round.setterId,
      phaseDeadlineAt: null,
      chat: [],
      roundSummary: null,
      upstreamConnected: true,
      spectateRequests: [],
    },
    privateState: {
      playerId: VIEWER_ID,
      canGuess: false,
      canSurrender: false,
      canStart: false,
      canSetAnswer: false,
      setterCandidateIds: [],
      guesses: [],
      answer: null,
      hints: [],
      imageHintAvailable: false,
      imageHintLevel: 0,
      deadlineAt: null,
      bannedCharacterIds: [],
      spectatePending: false,
    },
    unknownScores: new Set(round.seats.filter(({ total }) => total === null).map(({ id }) => id)),
  };
}
