import { FAKER_REMOVAL_REASON_TEXT } from "@bakagame/shared/values";
import type {
  DescriptionRecord,
  FakerReplayEvent,
  FakerReplayRound,
  PublicPlayerView,
  RoundFeedback,
  RoundHistoryEntry,
  RoundSummary,
  SpeechMode,
  WhoIsFakerPrivateState,
  WhoIsFakerRole,
  WhoIsFakerRoomSnapshot,
} from "@bakagame/shared";
import { omittedSteps, readingTime, type ReplayStep } from "./Timeline";

type EventOf<Type extends FakerReplayEvent["type"]> = Extract<FakerReplayEvent, { type: Type }>;
type Speech = EventOf<"description">;

/** 那一刻房间停在哪个阶段。阶段里的内容全部由它和「已经发生了几件事」推出来。 */
type Scene =
  | {
      phase: "description";
      speech: Pick<Speech, "kind" | "cycle" | "tieBreakIndex" | "supplementIndex">;
      order: string[];
    }
  | {
      phase: "voting";
      event: EventOf<"vote">;
      filled: boolean;
      candidateIds: string[];
      tieBreakIndex: number;
    }
  | { phase: "night"; event: EventOf<"night"> }
  | { phase: "blankGuess"; event: EventOf<"blankGuess"> }
  | { phase: "feedback"; event: EventOf<"vote" | "night" | "blankGuess"> }
  | { phase: "gameOver" };

interface Moment extends ReplayStep {
  scene: Scene;
  /** 走到这一步时，记录里的前几件事已经落定。 */
  settled: number;
}

export interface FakerReplay {
  round: FakerReplayRound;
  moments: readonly Moment[];
}

/** 旁观的人不在名单里，用一个不会撞上席位编号的身份。 */
const VIEWER_ID = "replay-viewer";

const SPEECH_VERB: Record<Speech["kind"], string> = {
  description: "发言",
  tieBreak: "平票发言",
  supplement: "补充发言",
};

const speechTitle = ({ kind, cycle }: Speech) =>
  kind === "description" ? `第 ${cycle} 天，开始发言` : `开始${SPEECH_VERB[kind]}`;

const sameSpeech = (a: Speech, b: Speech) =>
  a.kind === b.kind &&
  (a.kind === "description"
    ? a.cycle === b.cycle
    : a.tieBreakIndex === b.tieBreakIndex && a.supplementIndex === b.supplementIndex);

/** 同一轮发言的完整名单，按当时的发言顺位；旧记录没存顺位时按先后。 */
const speechOrder = (speeches: Speech[]) =>
  [...speeches]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.at - b.at)
    .map(({ playerId }) => playerId);

const voteOutcome = (event: EventOf<"vote">, nameOf: NameOf) => {
  if (event.eliminatedIds.length) return `${event.eliminatedIds.map(nameOf).join("、")} 被投出局`;
  if (event.tieBreakCandidateIds.length)
    return `${event.tieBreakCandidateIds.map(nameOf).join("、")} 平票`;
  return "没有人出局";
};

/** 一件事拆成的几步：`done` 之前这件事还没落定。 */
interface Draft extends ReplayStep {
  scene: Scene;
  done: boolean;
}

type NameOf = (id: string) => string;

/** 投票先看谁投给谁，再看结果。 */
function voteSteps(
  event: EventOf<"vote">,
  openedAt: number,
  tie: { candidateIds: string[]; index: number },
  nameOf: NameOf
): Draft[] {
  const { at, day, tieBreak, votes, eliminatedIds } = event;
  const voting = {
    phase: "voting" as const,
    event,
    candidateIds: tieBreak ? tie.candidateIds : [],
    tieBreakIndex: tieBreak ? tie.index : 0,
  };
  const hold = readingTime(votes.length * 6);
  return [
    {
      at: openedAt,
      scene: { ...voting, filled: false },
      done: false,
      label: tieBreak ? "平票投票" : `第 ${day} 天投票`,
    },
    { at, scene: { ...voting, filled: true }, done: false, label: "大家投完了", hold },
    {
      at,
      scene: { phase: "feedback", event },
      done: true,
      label: voteOutcome(event, nameOf),
      mark: eliminatedIds.length ? "out" : "vote",
      hold,
    },
  ];
}

/** 夜晚先天黑再天亮。 */
function nightSteps(event: EventOf<"night">, openedAt: number, nameOf: NameOf): Draft[] {
  const { at, day, eliminatedIds } = event;
  const hold = readingTime(0);
  return [
    {
      at: openedAt,
      scene: { phase: "night", event },
      done: false,
      label: `第 ${day} 天夜里`,
      hold,
    },
    {
      at,
      scene: { phase: "feedback", event },
      done: true,
      label: eliminatedIds.length
        ? `天亮了，${eliminatedIds.map(nameOf).join("、")} 出局`
        : "天亮了，平安夜",
      mark: eliminatedIds.length ? "out" : undefined,
      hold,
    },
  ];
}

function blankGuessSteps(event: EventOf<"blankGuess">, nameOf: NameOf): Draft[] {
  const { at, playerId, words, success } = event;
  return [
    {
      at,
      scene: { phase: "blankGuess", event },
      done: false,
      label: `${nameOf(playerId)} 猜词`,
      hold: readingTime(words.join("").length),
    },
    {
      at,
      scene: { phase: "feedback", event },
      done: true,
      label: "白板猜词结果",
      mark: success ? "hit" : undefined,
      hold: readingTime(0),
    },
  ];
}

/** 一轮发言的第一条之前，先让名单空着亮一下。 */
function speechSteps(
  event: Speech,
  openedAt: number,
  { order, opening }: { order: string[]; opening: boolean },
  nameOf: NameOf
): Draft[] {
  const scene = { phase: "description" as const, speech: event, order };
  return [
    ...(opening ? [{ at: openedAt, scene, done: false, label: speechTitle(event) }] : []),
    {
      at: event.at,
      scene,
      done: true,
      label: `${nameOf(event.playerId)} ${SPEECH_VERB[event.kind]}`,
      hold: readingTime(event.text.length),
    },
  ];
}

/** 有人离场时房间停在原来的阶段；头一件事就是离场时，那会儿正等着第一轮发言。 */
const removalSteps = (
  event: EventOf<"removal">,
  scene: Scene | undefined,
  order: string[],
  nameOf: NameOf
): Draft[] => [
  {
    at: event.at,
    scene: scene ?? {
      phase: "description",
      speech: {
        kind: "description",
        cycle: event.day,
        tieBreakIndex: null,
        supplementIndex: null,
      },
      order,
    },
    done: true,
    label: `${nameOf(event.playerId)} ${FAKER_REMOVAL_REASON_TEXT[event.reason]}`,
    mark: "out",
  },
];

/**
 * 把一回合的记录排成步骤。阶段的开头没有单独的记录，时刻取上一件事发生的时候：
 * 对局里正是那件事之后进入这个阶段。
 */
export function buildFakerReplay(round: FakerReplayRound): FakerReplay {
  const names = new Map(round.seats.map(({ id, name }) => [id, name]));
  if (round.questioner) names.set(round.questioner.id, round.questioner.name);
  const nameOf: NameOf = (id) => names.get(id) ?? "已离场玩家";
  const speeches = round.events.filter((event) => event.type === "description");
  const turnOf = (speech: Speech) => {
    const turn = speeches.filter((other) => sameSpeech(other, speech));
    return { order: speechOrder(turn), opening: turn[0] === speech };
  };
  const moments: Moment[] = [];
  let openedAt = round.startedAt;
  let tie = { candidateIds: [] as string[], index: 0 };

  const stepsOf = (event: FakerReplayEvent): Draft[] => {
    switch (event.type) {
      case "description": {
        const turn = turnOf(event);
        if (event.kind === "tieBreak")
          tie = {
            // 旧记录没存平票候选：平票发言的正是他们。
            candidateIds: tie.candidateIds.length ? tie.candidateIds : turn.order,
            index: event.tieBreakIndex ?? 1,
          };
        return speechSteps(event, openedAt, turn, nameOf);
      }
      case "vote": {
        const steps = voteSteps(event, openedAt, tie, nameOf);
        tie = { ...tie, candidateIds: event.tieBreakCandidateIds };
        return steps;
      }
      case "night":
        return nightSteps(event, openedAt, nameOf);
      case "blankGuess":
        return blankGuessSteps(event, nameOf);
      case "removal":
        return removalSteps(
          event,
          moments.at(-1)?.scene,
          speeches.length ? turnOf(speeches[0]).order : [],
          nameOf
        );
    }
  };

  round.events.forEach((event, index) => {
    for (const { done, ...step } of stepsOf(event))
      moments.push({ ...step, settled: done ? index + 1 : index });
    openedAt = event.at;
  });
  // 房间停在记下来的最后一刻，由舞台补一句缺了多少。
  const last = moments.at(-1);
  if (last)
    for (const step of omittedSteps(round.omitted, openedAt))
      moments.push({ ...step, scene: last.scene, settled: round.events.length });
  moments.push({
    at: round.endedAt,
    scene: { phase: "gameOver" },
    settled: round.events.length,
    label: "揭晓身份与词语",
    mark: "reveal",
  });
  return { round, moments };
}

/** 舞台要画的那一刻：真实房间里会收到的快照与私有视图，加上回放自己要用的两样。 */
export interface FakerReplayFrame {
  scene: Scene | null;
  /** 换掉整块游戏区的标识，同一阶段里推进时不变。 */
  phaseKey: string;
  snapshot: WhoIsFakerRoomSnapshot;
  privateState: WhoIsFakerPrivateState;
  /** 旧记录没存总分的人。 */
  unknownScores: ReadonlySet<string>;
  /** 刚刚说完话的人。 */
  speakingId?: string;
}

/** 这一步落定的正是这一轮发言里的一条，才算有人刚说完；一轮刚开始、有人离场时都没有。 */
function speakerAt(scene: Scene | null, last: FakerReplayEvent | undefined) {
  if (scene?.phase !== "description" || last?.type !== "description") return undefined;
  const { kind, cycle, tieBreakIndex, supplementIndex } = scene.speech;
  const same = sameSpeech(last, { ...last, kind, cycle, tieBreakIndex, supplementIndex });
  return same ? last.playerId : undefined;
}

const phaseKeyOf = (scene: Scene | null) => {
  if (!scene) return "opening";
  switch (scene.phase) {
    case "description": {
      const { kind, cycle, tieBreakIndex, supplementIndex } = scene.speech;
      return ["description", kind, cycle, tieBreakIndex, supplementIndex].join(":");
    }
    case "gameOver":
      return "gameOver";
    default: {
      const { event } = scene;
      const tieBreak = event.type === "vote" && event.tieBreak;
      return [scene.phase, event.type, event.day, tieBreak ? event.at : ""].join(":");
    }
  }
};

const SPEECH_MODE: Record<Speech["kind"], SpeechMode> = {
  description: "normal",
  tieBreak: "tieBreak",
  supplement: "supplement",
};

/** 阶段反馈：与服务端结算时摆给全房看的是同一份内容。 */
function feedbackOf(event: EventOf<"vote" | "night" | "blankGuess">): RoundFeedback {
  switch (event.type) {
    case "vote":
      return {
        kind: "vote",
        day: event.day,
        tieBreak: event.tieBreak,
        votes: event.votes,
        eliminatedPlayerIds: event.eliminatedIds,
        tieBreakCandidateIds: event.tieBreakCandidateIds,
        next: "continue",
      };
    case "night":
      return {
        kind: "night",
        day: event.day,
        eliminatedPlayerIds: event.eliminatedIds,
        next: "continue",
      };
    case "blankGuess":
      return {
        kind: "blankGuess",
        day: event.day,
        eliminatedPlayerIds: [],
        blankGuess: blankGuessOf(event),
        blankGuessReviewed: event.reviewed,
        next: "continue",
      };
  }
}

const wordsOf = ({ words }: EventOf<"blankGuess">): [string, string] => [
  words[0] ?? "",
  words[1] ?? "",
];

const blankGuessOf = (event: EventOf<"blankGuess">) => ({
  playerId: event.playerId,
  guessedWords: wordsOf(event),
  success: event.success,
  createdAt: event.at,
  reason: event.reason ?? ("active" as const),
});

function historyEntry(event: FakerReplayEvent): RoundHistoryEntry[] {
  const base = { day: event.type === "description" ? event.cycle : event.day, createdAt: event.at };
  switch (event.type) {
    case "description":
      return [];
    case "vote":
      return [
        {
          ...base,
          kind: "vote",
          tieBreak: event.tieBreak,
          votes: event.votes,
          eliminatedPlayerIds: event.eliminatedIds,
          tieBreakCandidateIds: event.tieBreakCandidateIds,
        },
      ];
    case "night":
      return [
        {
          ...base,
          kind: "night",
          actions: event.actions,
          eliminatedPlayerIds: event.eliminatedIds,
        },
      ];
    case "blankGuess":
      return [{ ...base, ...blankGuessOf(event), kind: "blankGuess", reviewed: event.reviewed }];
    case "removal":
      return [{ ...base, kind: "removal", playerId: event.playerId, reason: event.reason }];
  }
}

const rolesOf = (round: FakerReplayRound) =>
  round.seats.flatMap(({ id, role }) => (role ? [{ playerId: id, role }] : []));

function summaryOf(round: FakerReplayRound, descriptions: DescriptionRecord[]): RoundSummary {
  return {
    winner: round.winner ?? "aborted",
    reason: round.reason,
    awardedScores: round.seats.map(({ id, score }) => ({ playerId: id, delta: score })),
    revealedRoles: rolesOf(round),
    descriptions,
    blankGuesses: [],
    words: round.words
      ? { ...round.words, pair: [round.words.civilianWord, round.words.undercoverWord] }
      : undefined,
    history: round.events.flatMap(historyEntry),
  };
}

/** 走到这里时谁已经出局、谁已经不在房间里。 */
function casualties(events: readonly FakerReplayEvent[]) {
  const outAt = new Map<string, number>();
  const gone = new Set<string>();
  for (const event of events) {
    if (event.type === "vote" || event.type === "night")
      for (const id of event.eliminatedIds) outAt.set(id, event.at);
    if (event.type === "removal") {
      outAt.set(event.playerId, event.at);
      gone.add(event.playerId);
    }
  }
  return { outAt, gone };
}

function playersOf(round: FakerReplayRound, past: readonly FakerReplayEvent[], over: boolean) {
  const { outAt, gone } = casualties(past);
  const seated = (id: string, name: string, score: number, role: WhoIsFakerRole | null) => {
    const questioner = id === round.questioner?.id;
    const out = outAt.has(id) && !questioner;
    return {
      id,
      name,
      score,
      membership: "active",
      online: !gone.has(id),
      isReady: true,
      isBot: false,
      isHost: false,
      roundStatus: questioner ? "questioner" : out ? "dead" : "alive",
      eliminatedAt: outAt.get(id),
      revealedRole: out && round.revealRoleOnDeath && role ? role : undefined,
    } satisfies PublicPlayerView;
  };
  const players: PublicPlayerView[] = round.seats.map(({ id, name, score, total, role }) =>
    seated(id, name, (total ?? score) - (over ? 0 : score), role)
  );
  if (round.questioner && !round.seats.some(({ id }) => id === round.questioner!.id))
    players.push(seated(round.questioner.id, round.questioner.name, 0, null));
  return players;
}

function speechStatus(scene: Extract<Scene, { phase: "description" }>, past: DescriptionRecord[]) {
  const { kind, cycle, tieBreakIndex, supplementIndex } = scene.speech;
  const submitted = past.filter(
    (record) =>
      record.kind === kind &&
      (kind === "description"
        ? record.cycle === cycle
        : record.tieBreakIndex === (tieBreakIndex ?? undefined) &&
          record.supplementIndex === (supplementIndex ?? undefined))
  );
  return {
    day: cycle,
    speechMode: SPEECH_MODE[kind],
    speechOrder: scene.order,
    submittedSpeechPlayerIds: submitted.map(({ playerId }) => playerId),
    supplementIndex: supplementIndex ?? undefined,
    ...(kind === "tieBreak"
      ? {
          phase: "tieBreak" as const,
          tieBreakStage: "description" as const,
          tieBreakIndex: tieBreakIndex ?? 1,
          tieBreakCandidateIds: scene.order,
        }
      : { phase: "description" as const }),
  };
}

function statusOf(
  scene: Scene | null,
  round: FakerReplayRound,
  descriptions: DescriptionRecord[]
): WhoIsFakerRoomSnapshot["status"] {
  const base = {
    started: true,
    roundId: `replay-${round.number}`,
    questionerPlayerId: round.questioner?.id,
    speechMode: "normal" as const,
    speechOrder: [],
    submittedSpeechPlayerIds: [],
  };
  switch (scene?.phase) {
    case undefined:
      return { ...base, phase: "wordSubmission", day: 0 };
    case "description":
      return { ...base, ...speechStatus(scene, descriptions) };
    case "voting":
      return scene.event.tieBreak
        ? {
            ...base,
            phase: "tieBreak",
            day: scene.event.day,
            speechMode: "tieBreak",
            tieBreakStage: "vote",
            tieBreakIndex: scene.tieBreakIndex,
            tieBreakCandidateIds: scene.candidateIds,
          }
        : { ...base, phase: "voting", day: scene.event.day };
    case "night":
      return { ...base, phase: "night", day: scene.event.day };
    case "blankGuess":
      return {
        ...base,
        phase: "blankGuess",
        day: scene.event.day,
        blankGuessPlayerId: scene.event.playerId,
        blankGuessReason: scene.event.reason ?? undefined,
        blankGuessDraft: wordsOf(scene.event),
        blankGuessPendingReview: scene.event.reviewed,
      };
    case "feedback":
      return {
        ...base,
        phase: "feedback",
        day: scene.event.day,
        feedback: feedbackOf(scene.event),
      };
    case "gameOver":
      return { ...base, phase: "gameOver", day: lastDay(round) };
  }
}

const lastDay = ({ events }: FakerReplayRound) => {
  const last = events.at(-1);
  return last ? (last.type === "description" ? last.cycle : last.day) : 0;
};

/** 旁观者的私有视图：看身份时与主持人看到的一样多，否则只有投票的去向（结果出来时本来就全员公开）。 */
function privateStateOf(
  scene: Scene | null,
  round: FakerReplayRound,
  players: PublicPlayerView[],
  revealed: boolean
): WhoIsFakerPrivateState {
  const alive = new Set(
    players.filter(({ roundStatus }) => roundStatus === "alive").map(({ id }) => id)
  );
  const preview =
    scene?.phase === "voting"
      ? { votes: scene.filled ? scene.event.votes : [], nightActions: [] }
      : scene?.phase === "night" && revealed
        ? { votes: [], nightActions: scene.event.actions }
        : undefined;
  return {
    playerId: VIEWER_ID,
    sessionToken: "",
    canAct: false,
    canActAtNight: false,
    isQuestioner: false,
    canSubmitBlankGuess: false,
    blankGuessUsed: false,
    nightActionSubmitted: false,
    globalWords: revealed && round.words ? round.words : undefined,
    questionerView: revealed
      ? rolesOf(round).map(({ playerId, role }) => ({
          playerId,
          role,
          side: role === "undercover" || role === "blank" ? role : "good",
          alive: alive.has(playerId),
        }))
      : [],
    privilegedActionPreview: preview,
  };
}

/**
 * 第几步的画面。只看记录里前几件事，不看上一步画成了什么：跳到哪里都与一步步播过去相同。
 */
export function fakerReplayFrame(
  { round, moments }: FakerReplay,
  step: number,
  { roomId, revealed }: { roomId: string; revealed: boolean }
): FakerReplayFrame {
  const moment = step > 0 ? moments[step - 1] : undefined;
  const scene = moment?.scene ?? null;
  const over = scene?.phase === "gameOver";
  const past = round.events.slice(0, moment?.settled ?? 0);
  const names = new Map(round.seats.map(({ id, name }) => [id, name]));
  const descriptions = past.flatMap((event, index): DescriptionRecord[] =>
    event.type === "description"
      ? [
          {
            id: `${round.number}-${index}`,
            playerId: event.playerId,
            playerName: names.get(event.playerId) ?? "已离场玩家",
            text: event.text,
            kind: event.kind,
            cycle: event.cycle,
            order: event.order ?? undefined,
            tieBreakIndex: event.tieBreakIndex ?? undefined,
            supplementIndex: event.supplementIndex ?? undefined,
            createdAt: event.at,
          },
        ]
      : []
  );
  const players = playersOf(round, past, over);
  return {
    scene,
    phaseKey: phaseKeyOf(scene),
    speakingId: speakerAt(scene, past.at(-1)),
    snapshot: {
      roomId,
      name: `第 ${round.number} 回合`,
      visibility: "public",
      allowSpectators: true,
      hasPassword: false,
      hostPlayerId: "",
      testMode: false,
      roleLimits: { maxUndercoverCount: 0, canEnableAngel: false, canEnableBlank: false },
      settings: { roleConfig: { undercoverCount: 0, hasAngel: false, hasBlank: false } },
      status: statusOf(scene, round, descriptions),
      players,
      descriptions,
      chat: [],
      summary: over ? summaryOf(round, descriptions) : undefined,
    },
    privateState: privateStateOf(scene, round, players, revealed && !over),
    unknownScores: new Set(
      players
        .filter(({ id }) => (round.seats.find((seat) => seat.id === id)?.total ?? null) === null)
        .map(({ id }) => id)
    ),
  };
}
