import {
  importCEEAuditedSeriesCatalog,
  type CEEAuditedSeriesPreflight,
} from "../domain/CEEAuditedSeriesCatalog";
import { createHash } from "node:crypto";
import {
  CEEPrivateMatchRuntimeJournal,
  type PrivateRuntimeCheckpointOptions,
  type PrivateRuntimeEvent,
} from "./CEEPrivateMatchRuntimeJournal";
import {
  createCEEMatchCompetition,
  settleCEEMatchCompetitionQuestion,
  type CEEMatchCompetition,
} from "../domain/CEEMatchQualifier";
import {
  createCEEMatchDuel,
  getCEEDuelScore,
  settleCEEDuelQuestion,
  projectCEEDuelSeries,
  type CEEDuelSeriesView,
  type CEEDuel,
  type CEEDuelHit,
  type CEEDuelRules,
} from "../domain/CEEMatchDuel";
import {
  createCEEMatchLifecycle,
  cancelCEEMatchQuestion,
  getCEEMatchLifecycleView,
  openCEEMatchQuestion,
  resetCEEMatchBP,
  settleCEEMatchQuestion,
  type CEEMatchLifecycle,
} from "../domain/CEEMatchLifecycle";
import { isAppError } from "../domain/Errors";
import { projectCEEPrivateGuessTags, isMeasuredTournamentClue } from "./CEEPrivateMatchTagFeedback";
import {
  readCEETournamentGuessValues,
  type CEETournamentGuessValues,
  CEE_TOURNAMENT_CLUE_KEYS,
  type CEETournamentClueKey,
  type CEETournamentGuessTags,
} from "../shared/CEETournamentClues";
import type { CEERoom, CEEPlayerRecord } from "../domain/CEEModel";
import type { CEESeriesBPCatalog } from "../domain/CEESeriesBP";
import {
  applyCEEGuess,
  beginCEERound,
  getCEEUnit,
  requireCEEAction,
  tickCEERound,
} from "../domain/CEERound";
import type { CEECharacterView, CEESettings, CEEComparison } from "../shared/CEE";
import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";
import { CEEPrivateMatchBP } from "./CEEPrivateMatchBP";
import { readCEEPrivateMatchNativeClosure } from "./CEEPrivateMatchNativeClosure";

type PlayerClue = "gender" | "year" | "rating" | "popularity";
type PlayerComparison = PlayerClue | "latestYear" | "appearancesCount" | "franchise";

interface RuntimeSeat {
  readonly seatId: string;
  readonly name: string;
  readonly teamId?: string;
}
const RESUME_COUNTDOWN_MS = 3_000;
const competitionEntrant = (seat: RuntimeSeat) =>
  seat.teamId === undefined ? `seat:${seat.seatId}` : `team:${seat.teamId}`;

export type CEEPrivateCompetitionMode = "duel" | "teamQualifier" | "individualQualifier";
export interface CEEPrivateCompetitionConfig {
  readonly mode: CEEPrivateCompetitionMode | null;
  readonly qualifierQuestions: number;
  readonly matchPoint: number;
}
export interface CEEPrivateCompetitionConfigView {
  readonly config: CEEPrivateCompetitionConfig;
  readonly availableModes: readonly CEEPrivateCompetitionMode[];
  readonly editable: boolean;
  readonly revision: number;
}

function parseCompetitionConfig(
  input: unknown
): (CEEPrivateCompetitionConfig & { mode: CEEPrivateCompetitionMode }) | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const keys = Object.keys(input);
  if (
    keys.length !== 3 ||
    !["mode", "qualifierQuestions", "matchPoint"].every((key) => keys.includes(key))
  )
    return null;
  const { mode, qualifierQuestions, matchPoint } = input as Record<string, unknown>;
  if (
    (mode !== "duel" && mode !== "teamQualifier" && mode !== "individualQualifier") ||
    typeof qualifierQuestions !== "number" ||
    !Number.isSafeInteger(qualifierQuestions) ||
    qualifierQuestions < 1 ||
    qualifierQuestions > 1000 ||
    typeof matchPoint !== "number" ||
    !Number.isSafeInteger(matchPoint) ||
    matchPoint < 1 ||
    matchPoint > 100_000
  )
    return null;
  return { mode, qualifierQuestions, matchPoint };
}

export interface CEEPrivateMatchQualifierView {
  phase: "qualifier" | "tiebreak" | "finals" | "finished";
  standings: readonly { label: string; score: number; eligible: boolean }[];
  ownStatus?: "competing" | "waiting" | "eliminated";
  winner?: string;
}

interface Options {
  readonly matchId: string;
  readonly roomId: string;
  readonly access: Pick<CEEPrivateMatchAccess, "withAccess">;
  readonly seats: readonly RuntimeSeat[];
  /** Sealed, organizer-approved public team labels only. */
  readonly approvedTeamLabels?: ReadonlyMap<string, string>;
  readonly pickAnswer: () => Promise<CEECharacterView>;
  readonly getCharacter: (id: number) => Promise<CEECharacterView>;
  readonly catalog?: CEESeriesBPCatalog;
  /** Strict option supplied by the trusted provisioner, never by a room/client packet. */
  readonly auditedSeriesCatalog?: {
    readonly manifest: unknown;
    readonly expectedVersion: string;
    readonly scopeCharacterIds?: readonly number[];
  };
  readonly searchCharacters?: (
    keyword: string
  ) => Promise<readonly { id: number; label: string }[]>;
  readonly clueKeys?: readonly CEETournamentClueKey[];
  readonly playerClues?: readonly PlayerClue[];
  readonly settings: CEESettings;
  readonly now?: () => number;
  readonly startAt?: number;
  readonly endAt?: number;
  readonly resetEvery?: number;
  readonly checkpoint?: PrivateRuntimeCheckpointOptions;
  readonly pauseOnDisconnect?: boolean;
  /** Trusted provisioned capture identity; null explicitly prohibits producer assignment. */
  readonly fixedCaptureUserId?: string | null;
  readonly pausePublicLabelsBySeat?: ReadonlyMap<string, string>;
  readonly pausePublicCaptureLabel?: string;
  readonly qualifier?: {
    questions: number;
    matchPoint: number;
    seriesPoints?: number;
    exactPoints?: number;
  };
  readonly duel?: {
    readonly teams: readonly [string, string];
    readonly rules?: Partial<CEEDuelRules>;
    readonly fixedBestOf?: 1 | 3 | 5;
  };
}
export interface CEEPrivateMatchPauseView {
  readonly state: "paused" | "resuming";
  readonly missingCount: number;
  readonly missingLabels?: readonly string[];
  readonly serverNow: number;
  readonly remainingMs: number | null;
  readonly resumeAt?: number;
  readonly canResume?: boolean;
}

type AdjudicationKind = "bp-reset" | "answer-publish";
export interface CEEPrivateMatchAdjudicationRequest {
  readonly roundId: string;
  readonly operationId: string;
  readonly expectedRevision: number;
}
export interface CEEPrivateMatchAdjudicationReceipt {
  readonly kind: AdjudicationKind;
  readonly roundId: string;
  readonly operationId: string;
  readonly revision: number;
  readonly bpResetEpoch: number;
}
export interface CEEPrivateMatchAdjudicationView {
  readonly roundId: string | null;
  readonly revision: number;
  readonly bpResetEpoch: number;
  readonly canReset: boolean;
  readonly canReveal: boolean;
}
const operationKey = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(id);

export interface CEEPrivateMatchRuntimeView {
  readonly matchId: string;
  readonly roomId: string;
  readonly role: "player" | "owner" | "referee";
  readonly seatId?: string;
  readonly teamId?: string;
  readonly phase: CEERoom["phase"];
  readonly matchPhase: ReturnType<typeof getCEEMatchLifecycleView>["phase"];
  readonly roundId: string | null;
  readonly roundNumber: number;
  readonly attempts?: number;
  readonly roundDeadlineAt?: number;
  readonly serverNow?: number;
  readonly pause?: CEEPrivateMatchPauseView;
  readonly qualifier?: CEEPrivateMatchQualifierView;
  readonly duelSeries?: CEEDuelSeriesView;
  readonly duel?: {
    phase: CEEDuel["phase"];
    teamNames?: readonly [string, string];
    scores: readonly [number, number];
    overtimeTotal: CEEDuel["overtimeTotal"];
    overtimeMode: CEEDuelRules["overtime"]["mode"];
    overtimeBlock: number;
    winner: CEEDuel["winner"];
  };
  readonly canGuess?: boolean;
  readonly history?: readonly (CEETournamentGuessTags & {
    label: string;
    correct: boolean;
    feedback: Partial<Record<PlayerComparison, CEEComparison>>;
    values?: CEETournamentGuessValues;
  })[];
}

export interface CEEPrivateMatchDuelRulesView {
  readonly rules: CEEDuelRules;
  readonly bestOfLocked?: true;
  readonly editable: boolean;
  readonly revision: number;
}

function toDuelRules(
  value: unknown,
  previousReset: boolean,
  previousSeries?: CEEDuelRules
): CEEDuelRules | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const required = ["seriesPoints", "exactPoints", "matchPoint", "overtime"];
  const allowed = new Set([...required, "resetBPOnOvertime", "bestOf", "resetBPBetweenGames"]);
  const keys = Object.keys(value);
  if (!required.every((key) => Object.hasOwn(value, key)) || keys.some((key) => !allowed.has(key)))
    return null;
  const { seriesPoints, exactPoints, matchPoint, overtime } = value as Record<string, unknown>;
  const input = value as Record<string, unknown>;
  const bestOf = Object.hasOwn(input, "bestOf") ? input.bestOf : previousSeries?.bestOf;
  const resetBPBetweenGames = Object.hasOwn(input, "resetBPBetweenGames")
    ? input.resetBPBetweenGames
    : previousSeries?.resetBPBetweenGames;
  if (
    (bestOf !== undefined && bestOf !== 1 && bestOf !== 3 && bestOf !== 5) ||
    (resetBPBetweenGames !== undefined && typeof resetBPBetweenGames !== "boolean")
  )
    return null;
  const series: Pick<CEEDuelRules, "bestOf" | "resetBPBetweenGames"> = {
    ...(bestOf !== undefined ? { bestOf } : {}),
    ...(resetBPBetweenGames !== undefined ? { resetBPBetweenGames } : {}),
  };
  const resetBPOnOvertime = Object.hasOwn(value, "resetBPOnOvertime")
    ? (value as Record<string, unknown>).resetBPOnOvertime
    : previousReset;
  const integer = (n: unknown, minimum: number, maximum: number): n is number =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= minimum && n <= maximum;
  if (
    typeof resetBPOnOvertime !== "boolean" ||
    !integer(seriesPoints, 0, 1000) ||
    !integer(exactPoints, Math.max(1, seriesPoints), 1000) ||
    !integer(matchPoint, 1, 100_000) ||
    !overtime ||
    typeof overtime !== "object" ||
    Array.isArray(overtime)
  )
    return null;
  const mode = (overtime as Record<string, unknown>).mode;
  const target = (overtime as Record<string, unknown>).target;
  const keysOT = Object.keys(overtime);
  if (mode === "cs" && keysOT.length === 1 && keysOT[0] === "mode")
    return {
      ...series,
      seriesPoints,
      exactPoints,
      matchPoint,
      overtime: { mode },
      resetBPOnOvertime,
    };
  if (
    mode === "race" &&
    keysOT.length === 2 &&
    keysOT.includes("mode") &&
    keysOT.includes("target") &&
    integer(target, 1, 1000)
  )
    return {
      ...series,
      seriesPoints,
      exactPoints,
      matchPoint,
      overtime: { mode, target },
      resetBPOnOvertime,
    };
  return null;
}

/** Before this flag existed, durable duels always reset their BP on first overtime entry. */
function checkpointDuelRules(rules: CEEDuelRules | undefined) {
  if (!rules) return null;
  const { resetBPOnOvertime, ...legacyShape } = rules;
  // Keep the exact historical key shape/order for default true; false pins a distinct game.
  return resetBPOnOvertime === false
    ? { ...legacyShape, resetBPOnOvertime: false as const }
    : legacyShape;
}
/** Isolated native engine instance. Never registered with CEERooms or public discovery. */
export class CEEPrivateMatchRuntime {
  private room: CEERoom;
  private duel?: CEEDuel;
  private settledPriorGames = 0;
  private completedGameWins: readonly [number, number] = [0, 0];
  private qualifier?: CEEMatchCompetition;
  private entrantLabels = new Map<string, string>();
  private duelTeams?: readonly [string, string];
  private lifecycle: CEEMatchLifecycle;
  private revision = 1;
  private bp: CEEPrivateMatchBP;
  private readonly slots: ReadonlyMap<string, RuntimeSeat>;
  private readonly now: () => number;
  private opening = false;
  private readonly journal?: CEEPrivateMatchRuntimeJournal;
  private readonly catalog: CEESeriesBPCatalog;
  private readonly seriesPreflight?: CEEAuditedSeriesPreflight;
  private readonly auditedSeriesScope?: readonly number[];
  private readonly present = new Set<string>();
  private pause?: { roundId: string; pausedAt: number; resumeAt?: number };
  private pauseEpoch = 0;
  private captureGeneration = 0;
  private readonly adjudications = new Map<
    string,
    { expectedRevision: number; receipt: CEEPrivateMatchAdjudicationReceipt }
  >();
  private authorizedReveal?: Readonly<{ roundId: string }>;
  private capture: {
    userId: string | null;
    selectionKey?: string;
    armed: boolean;
    online: boolean;
    established: boolean;
  } = {
    userId: null,
    armed: false,
    online: false,
    established: false,
  };
  private mode: CEEPrivateCompetitionMode | null = null;
  private qualifierQuestions = 6;
  private savedDuelRules?: CEEDuelRules;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
    const audited = options.auditedSeriesCatalog;
    if (audited) {
      if (options.catalog) throw new TypeError("Choose one native series catalog");
      const catalog = importCEEAuditedSeriesCatalog(audited.manifest);
      if (catalog.version !== audited.expectedVersion)
        throw new Error("Audited series catalog version does not match the pinned fixture");
      this.seriesPreflight = catalog.coverage(audited.scopeCharacterIds);
      this.auditedSeriesScope =
        audited.scopeCharacterIds &&
        Object.freeze([...audited.scopeCharacterIds].sort((a, b) => a - b));
      this.catalog = catalog;
    } else {
      if (!options.catalog) throw new TypeError("No native series catalog was provisioned");
      this.catalog = options.catalog;
    }
    this.initializeCompetition(options);
    const now = this.now();
    this.lifecycle = createCEEMatchLifecycle({
      matchId: options.matchId,
      roomId: options.roomId,
      startAt: options.startAt ?? 0,
      endAt: options.endAt ?? Number.MAX_SAFE_INTEGER - 300_000,
      bpResetEvery: options.resetEvery,
    });
    this.slots = new Map(options.seats.map((seat) => [seat.seatId, { ...seat }]));
    this.bp = new CEEPrivateMatchBP(
      options.matchId,
      options.access,
      this.catalog,
      options.seats,
      options.resetEvery
    );
    const players = this.createRosterPlayers(now);
    this.room = {
      id: options.roomId,
      name: "Private CEE",
      visibility: "private",
      allowSpectators: false,
      hostPlayerId: "",
      players,
      settings: { ...structuredClone(options.settings), nonstopMode: true },
      phase: "waiting",
      roundNumber: 0,
      setterPlayerId: null,
      phaseDeadlineAt: null,
      round: null,
      summary: null,
      chat: [],
      spectatorRequests: new Map(),
      createdAt: now,
      lastActivityAt: now,
    };
    if (options.checkpoint) {
      const identity = this.checkpointIdentity(options, options.checkpoint);
      this.journal = new CEEPrivateMatchRuntimeJournal(
        options.checkpoint,
        options.matchId,
        identity,
        (event) => this.replayNativeEvent(event),
        this.now
      );
      if (
        this.usesTimedRecovery() &&
        this.room.round &&
        this.room.phase === "guessing" &&
        this.journal.lastEvent
      ) {
        this.pause = {
          roundId: this.room.round.id,
          pausedAt: this.pause?.pausedAt ?? this.journal.lastEvent.at,
        };
      }
    }
  }

  private initializeCompetition(options: Options) {
    if (options.duel && options.qualifier) throw new TypeError("Competition modes are exclusive");
    if (options.qualifier) {
      this.mode = options.seats.some((seat) => seat.teamId !== undefined)
        ? "teamQualifier"
        : "individualQualifier";
      this.qualifierQuestions = options.qualifier.questions;
      const entrantIds = [...new Set(options.seats.map(competitionEntrant))];
      const { questions, matchPoint, seriesPoints, exactPoints } = options.qualifier;
      this.qualifier = createCEEMatchCompetition(entrantIds, {
        qualifierQuestions: questions,
        matchPoint,
        ...(seriesPoints === undefined ? {} : { seriesPoints }),
        ...(exactPoints === undefined ? {} : { exactPoints }),
      });
      this.entrantLabels = this.publicEntrantLabels(entrantIds);
    }
    if (options.duel) {
      const [left, right] = options.duel.teams;
      if (
        !left ||
        !right ||
        left === right ||
        !options.seats.some((seat) => seat.teamId === left) ||
        !options.seats.some((seat) => seat.teamId === right) ||
        options.seats.some((seat) => seat.teamId !== left && seat.teamId !== right)
      )
        throw new TypeError("A duel requires two fixed roster teams");
      this.duelTeams = Object.freeze([left, right] as const);
      this.mode = "duel";
      this.duel = createCEEMatchDuel(options.duel.rules);
      if (!this.validFixedBestOf(this.duel.rules)) throw new Error("Invalid bracket series length");
      this.savedDuelRules = this.duel.rules;
    }
  }

  private createRosterPlayers(now: number) {
    const teamNumbers = new Map<string, number>();
    const players = new Map<string, CEEPlayerRecord>();
    for (const seat of this.slots.values()) {
      if (seat.teamId !== undefined && !teamNumbers.has(seat.teamId)) {
        teamNumbers.set(seat.teamId, teamNumbers.size + 1);
      }
      players.set(seat.seatId, {
        id: seat.seatId,
        name: seat.name,
        sessionToken: crypto.randomUUID(),
        team: seat.teamId === undefined ? null : teamNumbers.get(seat.teamId)!,
        // Fixed registered roster, not a transport presence assertion.
        online: true,
        ready: true,
        membership: "active",
        score: 0,
        status: "waiting",
        attempts: 0,
        marks: "",
        syncCompleted: false,
        joinedAt: now,
        lastSeenAt: now,
      });
    }
    return players;
  }

  private checkpointIdentity(options: Options, checkpoint: NonNullable<Options["checkpoint"]>) {
    if (
      options.qualifier &&
      options.seats.some((seat) => seat.teamId !== undefined) &&
      options.seats.some((seat) => seat.teamId === undefined)
    )
      throw new Error("Durable qualifiers require an explicit all-team or all-solo roster");
    return createHash("sha256")
      .update(
        JSON.stringify({
          rosterVersion: checkpoint.rosterVersion,
          // Ordering is significant for grouping and stable display.
          seats: [...this.slots.values()].map(({ seatId, name, teamId }) => [
            seatId,
            name,
            teamId ?? null,
          ]),
          matchId: options.matchId,
          roomId: options.roomId,
          catalogVersion: this.catalog.version,
          ...(this.seriesPreflight ? { auditedSeriesScope: this.auditedSeriesScope ?? null } : {}),
          clues: options.playerClues ?? null,
          ...(options.clueKeys === undefined ? {} : { tournamentClues: this.tournamentClues() }),
          rules: checkpointDuelRules(this.duel?.rules),
          duelTeams: this.duelTeams ?? null,
          ...(this.qualifier
            ? { qualifier: { mode: this.mode, rules: this.qualifier.rules } }
            : {}),
          startAt: this.lifecycle.startAt,
          endAt: this.lifecycle.endAt,
          resetEvery: this.lifecycle.bpResetEvery,
          ...(options.pauseOnDisconnect ? { captureProtection: true } : {}),
          ...(typeof options.fixedCaptureUserId !== "string"
            ? {}
            : { fixedCaptureUserId: options.fixedCaptureUserId }),
          settings: Object.fromEntries(
            Object.entries(this.room.settings).sort(([a], [b]) => a.localeCompare(b))
          ),
        })
      )
      .digest("hex");
  }

  private replayCaptureConfig(event: Extract<PrivateRuntimeEvent, { kind: "capture-config" }>) {
    if (!this.captureEditable(event.at) || !this.isAllowedCaptureAssignment(event.userId))
      throw new Error("Durable capture config not between rounds");
    const generation = this.captureGeneration + Number(this.capture.userId !== event.userId);
    if (event.assignmentGeneration !== generation)
      throw new Error("Durable capture assignment mismatch");
    this.captureGeneration = generation;
    this.capture = {
      userId: event.userId,
      selectionKey: event.selectionKey,
      armed: event.armed,
      online: false,
      established: event.established,
    };
    this.revision++;
    return;
  }

  private replayCaptureEstablish(
    event: Extract<PrivateRuntimeEvent, { kind: "capture-establish" }>
  ) {
    const expectedRound = this.lifecycle.active?.id ?? "between-rounds";
    if (
      !this.options.pauseOnDisconnect ||
      !this.capture.userId ||
      !this.capture.armed ||
      this.capture.established ||
      event.roundId !== expectedRound ||
      event.assignmentGeneration !== this.captureGeneration ||
      event.at >= this.lifecycle.endAt ||
      (this.pause && this.pause.pausedAt !== event.pausedAt)
    )
      throw new Error("Detached durable capture establishment");
    if (event.pausedAt !== undefined && this.lifecycle.active)
      this.pause = { roundId: event.roundId, pausedAt: event.pausedAt };
    this.capture = { ...this.capture, established: true };
    this.revision++;
    return;
  }

  private replayDuelRules(event: Extract<PrivateRuntimeEvent, { kind: "duel-rules" }>) {
    if (!this.canEditDuelRules(event.at) || event.roundId !== "pre-first")
      throw new Error("Native rules changed after the first question");
    const rules = toDuelRules(event.rules, true);
    if (!rules || !this.validFixedBestOf(rules)) throw new Error("Invalid native rules journal");
    this.installDuelRules(createCEEMatchDuel(rules));
    return;
  }

  private replayOpen(event: Extract<PrivateRuntimeEvent, { kind: "open" }>) {
    if (
      this.room.phase === "guessing" ||
      this.duel?.phase === "finished" ||
      this.qualifier?.phase === "finished"
    )
      throw new Error("Native journal opens outside an eligible question boundary");
    this.prepareNativeMembership(this.room);
    beginCEERound(this.room, event.answer, event.hints, event.at, Math.random);
    const round = this.room.round!;
    round.id = event.roundId;
    this.lifecycle = openCEEMatchQuestion(this.lifecycle, {
      questionId: round.id,
      now: event.at,
    });
    this.bp.open(round.id, round.answer.id);
  }

  private replayGuess(event: Extract<PrivateRuntimeEvent, { kind: "guess" }>) {
    if (this.pause) throw new Error("Native journal guess while paused");
    const slot = this.slots.get(event.seatId);
    const player = this.room.players.get(event.seatId);
    if (
      !slot ||
      !player ||
      !this.qualifierSeatActive(event.seatId) ||
      this.lifecycle.active?.id !== event.roundId ||
      this.room.phase !== "guessing" ||
      this.room.round?.id !== event.roundId
    )
      throw new Error("Native journal guess is detached");
    const accepted = this.bp.acceptTrusted(
      slot,
      event.roundId,
      event.character.id,
      () => {
        const { unit } = requireCEEAction(this.room, player);
        if (unit.deadlineAt !== null && event.at >= unit.deadlineAt)
          throw new Error("Durable guess after native deadline");
        const guess = applyCEEGuess(this.room, player, event.character, event.at);
        const nativeId = guess.id;
        guess.id = event.guessId;
        const summaryGuess = this.room.summary?.guesses.find(({ id }) => id === nativeId);
        if (summaryGuess) summaryGuess.id = event.guessId;
        return true;
      },
      () => this.reconcileClosed(event.roundId, event.at)
    );
    if (!accepted) throw new Error("Native journal guess failed BP validation");
  }

  private replayClock(
    event: Extract<PrivateRuntimeEvent, { kind: "clock" | "pause" | "resume" | "cancel" }>
  ) {
    const round = this.room.round;
    if (
      (!this.usesTimedRecovery() && !(this.qualifier && event.kind === "cancel")) ||
      !round ||
      this.room.phase !== "guessing" ||
      round.id !== event.roundId ||
      this.lifecycle.active?.id !== event.roundId
    )
      throw new Error("Detached durable clock event");
    switch (event.kind) {
      case "clock":
        if (
          this.pause ||
          event.at >= this.lifecycle.drainUntil ||
          !tickCEERound(this.room, event.at)
        )
          throw new Error("Invalid durable tick");
        this.reconcileClosed(event.roundId, event.at);
        break;
      case "pause":
        if (this.pause) throw new Error("Duplicate durable pause");
        this.pause = { roundId: event.roundId, pausedAt: event.at };
        break;
      case "resume":
        if (this.pause && this.pause.pausedAt !== event.pausedAt)
          throw new Error("Durable pause epoch mismatch");
        this.shiftNativeTime(event.at - event.pausedAt);
        this.pause = undefined;
        break;
      case "cancel":
        if (
          event.at < (this.usesTimedRecovery() ? this.lifecycle.endAt : this.lifecycle.drainUntil)
        )
          throw new Error("Early durable cancel");
        this.cancelCurrent(event.roundId, event.at);
        this.pause = undefined;
        break;
    }
  }

  private replayNativeEvent(event: PrivateRuntimeEvent) {
    if (event.kind === "next-duel-game") {
      this.installNextGame(event.game, event.roundId, event.at);
      return;
    }
    if (event.kind === "capture-config") return this.replayCaptureConfig(event);
    if (event.kind === "capture-establish") return this.replayCaptureEstablish(event);
    if (event.kind === "duel-rules") return this.replayDuelRules(event);
    if (
      event.at < this.lifecycle.startAt ||
      (event.kind !== "clock" && event.kind !== "cancel" && event.at >= this.lifecycle.endAt)
    )
      throw new Error("Native journal event outside authorized game window");
    if (event.kind === "open") {
      this.replayOpen(event);
    } else if (event.kind === "guess") {
      this.replayGuess(event);
    } else if (event.kind === "bp-reset" || event.kind === "answer-publish") {
      this.commitAdjudication(event, true);
    } else if (
      event.kind === "clock" ||
      event.kind === "pause" ||
      event.kind === "resume" ||
      event.kind === "cancel"
    ) {
      this.replayClock(event);
    } else {
      throw new Error("Unknown native journal event");
    }
    this.revision++;
  }

  private isAdjudicable(roundId: string, now: number): boolean {
    return (
      !this.opening &&
      !this.pause &&
      !this.lifecycle.active &&
      getCEEMatchLifecycleView(this.lifecycle, now).phase === "open" &&
      this.lifecycle.retired[roundId]?.outcome === "settled" &&
      Boolean(readCEEPrivateMatchNativeClosure(this.room, this.room.id, roundId))
    );
  }

  private commitAdjudication(
    event: Extract<PrivateRuntimeEvent, { kind: "bp-reset" | "answer-publish" }>,
    replay = false
  ) {
    if (
      !this.isAdjudicable(event.roundId, event.at) ||
      this.adjudications.has(event.operationId) ||
      (event.kind === "answer-publish" && this.authorizedReveal?.roundId === event.roundId)
    )
      throw new Error("Native adjudication is not attached to the current sealed question");
    let nextLifecycle = this.lifecycle;
    if (event.kind === "bp-reset") {
      if (
        this.bp.view().activeQuestionId !== null ||
        this.bp.view().resetEpoch !== this.lifecycle.bpResetEpoch
      )
        throw new Error("Native BP epoch does not match lifecycle");
      nextLifecycle = resetCEEMatchBP(this.lifecycle, { now: event.at });
    }
    try {
      // Store the sealed transition first. No player, readout or operator receives an uncommitted decision.
      if (!replay) this.journal!.append(event);
      if (event.kind === "bp-reset") {
        this.bp.reset();
        this.lifecycle = nextLifecycle;
      } else {
        this.authorizedReveal = Object.freeze({ roundId: event.roundId });
      }
      const receipt = Object.freeze({
        kind: event.kind,
        roundId: event.roundId,
        operationId: event.operationId,
        revision: event.expectedRevision + 1,
        bpResetEpoch: this.lifecycle.bpResetEpoch,
      });
      this.adjudications.set(event.operationId, {
        expectedRevision: event.expectedRevision,
        receipt,
      });
      return receipt;
    } catch (error) {
      this.journal?.invalidate();
      throw error;
    }
  }

  async readAdjudication(headers: Headers): Promise<CEEPrivateMatchAdjudicationView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      () => {
        if (!this.journal) return null;
        this.journal.assertCurrent();
        const now = this.now();
        this.journal.assertClock(now);
        const roundId = this.room.round?.id ?? null;
        const settled = roundId !== null && this.isAdjudicable(roundId, now);
        return {
          roundId,
          revision: this.journal.cursorRevision,
          bpResetEpoch: this.lifecycle.bpResetEpoch,
          canReset: settled,
          canReveal: settled && this.authorizedReveal?.roundId !== roundId,
        };
      }
    );
    return result.ok ? result.value : null;
  }

  async lookupAdjudicationReceipt(headers: Headers, operationId: string) {
    if (!operationKey(operationId)) return null;
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => {
        if (grant.role !== "owner" || !this.journal) return null;
        this.journal.assertCurrent();
        const committed = this.adjudications.get(operationId)?.receipt;
        if (!committed) return null;
        const { kind, revision, bpResetEpoch } = committed;
        // Deliberately omit the private round identifier and any answer. Looking up a
        // past receipt never reruns an action or touches the public release cursor.
        return Object.freeze({ kind, operationId, revision, bpResetEpoch });
      }
    );
    return result.ok ? result.value : null;
  }

  private async adjudicate(
    headers: Headers,
    kind: AdjudicationKind,
    request: CEEPrivateMatchAdjudicationRequest
  ): Promise<CEEPrivateMatchAdjudicationReceipt | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      () => {
        const journal = this.journal;
        if (
          !journal ||
          !request ||
          !operationKey(request.operationId) ||
          !operationKey(request.roundId) ||
          !Number.isSafeInteger(request.expectedRevision) ||
          request.expectedRevision < 1 ||
          request.expectedRevision >= Number.MAX_SAFE_INTEGER
        )
          return null;
        journal.assertCurrent();
        const now = this.now();
        journal.assertClock(now);
        const seen = this.adjudications.get(request.operationId);
        // Return an old exact receipt without performing a new action against the current question.
        if (seen)
          return seen.receipt.kind === kind &&
            seen.receipt.roundId === request.roundId &&
            seen.expectedRevision === request.expectedRevision
            ? seen.receipt
            : null;
        if (
          journal.cursorRevision !== request.expectedRevision ||
          !this.isAdjudicable(request.roundId, now) ||
          (kind === "answer-publish" && this.authorizedReveal?.roundId === request.roundId)
        )
          return null;
        const receipt = this.commitAdjudication({
          kind,
          roundId: request.roundId,
          at: now,
          operationId: request.operationId,
          expectedRevision: request.expectedRevision,
        });
        this.revision++;
        return receipt;
      }
    );
    return result.ok ? result.value : null;
  }

  resetBP(headers: Headers, request: CEEPrivateMatchAdjudicationRequest) {
    return this.adjudicate(headers, "bp-reset", request);
  }

  publishAnswer(headers: Headers, request: CEEPrivateMatchAdjudicationRequest) {
    return this.adjudicate(headers, "answer-publish", request);
  }

  async readSeriesPreflight(headers: Headers): Promise<CEEAuditedSeriesPreflight | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => {
        if (grant.role !== "owner" || !this.seriesPreflight) return null;
        this.journal?.assertCurrent();
        return this.seriesPreflight;
      }
    );
    return result.ok ? result.value : null;
  }

  usesDurableAdjudication(): boolean {
    return this.journal !== undefined;
  }

  usesTimedRecovery() {
    return Boolean(
      this.options.checkpoint &&
      (this.room.settings.timeLimit > 0 || this.options.pauseOnDisconnect)
    );
  }

  private trackRequiredPresence() {
    return Boolean(this.options.pauseOnDisconnect || this.usesTimedRecovery());
  }

  private shiftNativeTime(duration: number) {
    for (const unit of this.room.round!.units.values()) {
      if (unit.deadlineAt !== null) unit.deadlineAt += duration;
    }
    if (this.room.phaseDeadlineAt !== null) this.room.phaseDeadlineAt += duration;
    this.room.round!.startedAt += duration;
  }

  private cancelCurrent(id: string, now: number) {
    this.lifecycle = cancelCEEMatchQuestion(this.lifecycle, { questionId: id, now });
    this.bp.close(id, false);
    this.room.round = null;
    this.room.summary = null;
    this.room.phase = "settled";
    this.room.phaseDeadlineAt = null;
  }

  private isOpen() {
    const now = this.now();
    return (
      this.duel?.phase !== "finished" &&
      this.qualifier?.phase !== "finished" &&
      now >= (this.options.startAt ?? 0) &&
      now < (this.options.endAt ?? Infinity)
    );
  }

  private reconcileClosed(roundId: string, now: number) {
    if (
      this.lifecycle.active?.id !== roundId ||
      !readCEEPrivateMatchNativeClosure(this.room, this.room.id, roundId)
    )
      return;
    const previousEpoch = this.lifecycle.bpResetEpoch;

    const round = this.room.round!;
    const nextDuel = this.settleDuel(round);
    const nextQualifier = this.qualifier ? this.settleQualifier(this.qualifier, round) : undefined;
    const resetBP = nextDuel?.resetBP || nextQualifier?.resetBP;
    const lifecycle = settleCEEMatchQuestion(this.lifecycle, {
      questionId: roundId,
      now,
      resetBP,
    });
    this.bp.close(roundId, true);
    if (resetBP && this.bp.view().resetEpoch === previousEpoch) this.bp.reset();
    this.lifecycle = lifecycle;
    if (nextDuel) this.duel = nextDuel.state;
    if (nextQualifier) this.qualifier = nextQualifier.state;
  }

  private settleDuel(round: NonNullable<CEERoom["round"]>) {
    if (this.duel && this.duelTeams) {
      const answerKey = this.catalog.seriesKeyFor(round.answer.id);
      const hits: [CEEDuelHit, CEEDuelHit] = ["miss", "miss"];
      for (const guess of round.guesses) {
        const team = this.slots.get(guess.playerId)?.teamId;
        const side = team === this.duelTeams[0] ? 0 : team === this.duelTeams[1] ? 1 : null;
        if (side === null || hits[side] === "exact") continue;
        if (guess.character.id === round.answer.id && guess.correct) hits[side] = "exact";
        else if (
          answerKey !== undefined &&
          this.catalog.seriesKeyFor(guess.character.id) === answerKey
        )
          hits[side] = "series";
      }
      return settleCEEDuelQuestion(this.duel, this.duel.questionsSettled + 1, hits);
    }
    return undefined;
  }

  private settleQualifier(state: CEEMatchCompetition, round: NonNullable<CEERoom["round"]>) {
    const answerKey = this.catalog.seriesKeyFor(round.answer.id);
    const hits = new Map<string, CEEDuelHit>();
    for (const guess of round.guesses) {
      const seat = this.slots.get(guess.playerId);
      if (!seat) continue;
      const entrantId = this.competitionEntrantFor(seat);
      if (!state.activeEntrantIds.includes(entrantId) || hits.get(entrantId) === "exact") continue;
      if (guess.correct && guess.character.id === round.answer.id) hits.set(entrantId, "exact");
      else if (
        answerKey !== undefined &&
        this.catalog.seriesKeyFor(guess.character.id) === answerKey
      )
        hits.set(entrantId, "series");
    }
    return settleCEEMatchCompetitionQuestion(
      state,
      this.lifecycle.settledQuestions + 1,
      [...hits].map(([entrantId, hit]) => ({ entrantId, hit }))
    );
  }

  private competitionEntrantFor(seat: RuntimeSeat) {
    return competitionEntrant(
      this.mode === "individualQualifier" ? { ...seat, teamId: undefined } : seat
    );
  }

  private availableCompetitionModes(): CEEPrivateCompetitionMode[] {
    const seats = [...this.slots.values()];
    const teamIds = new Set(seats.map((seat) => seat.teamId));
    const teamRoster = !teamIds.has(undefined);
    return [
      ...(teamRoster && teamIds.size === 2 ? ["duel" as const] : []),
      ...(teamRoster && teamIds.size >= 3 ? ["teamQualifier" as const] : []),
      ...(seats.length >= 3 ? ["individualQualifier" as const] : []),
    ];
  }

  private competitionConfigView(): CEEPrivateCompetitionConfigView {
    this.journal?.assertCurrent();
    return {
      config: {
        mode: this.mode,
        qualifierQuestions: this.qualifierQuestions,
        matchPoint: this.qualifier?.rules.matchPoint ?? this.duel?.rules.matchPoint ?? 30,
      },
      availableModes: this.availableCompetitionModes(),
      editable:
        !this.journal &&
        !this.options.duel?.fixedBestOf &&
        this.room.roundNumber === 0 &&
        !this.opening &&
        getCEEMatchLifecycleView(this.lifecycle, this.now()).phase !== "archive",
      revision: this.revision,
    };
  }

  async readCompetitionConfig(headers: Headers): Promise<CEEPrivateCompetitionConfigView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      () => this.competitionConfigView()
    );
    return result.ok ? result.value : null;
  }

  async updateCompetitionConfig(
    headers: Headers,
    value: unknown,
    expectedRevision: number
  ): Promise<CEEPrivateCompetitionConfigView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      () => {
        const current = this.competitionConfigView();
        if (!current.editable || current.revision !== expectedRevision) return null;
        const next = parseCompetitionConfig(value);
        if (!next || !current.availableModes.includes(next.mode)) return null;
        const seats = [...this.slots.values()];
        const individual = next.mode === "individualQualifier";
        const teamIds = [
          ...new Set(seats.flatMap((seat) => (seat.teamId === undefined ? [] : [seat.teamId]))),
        ];
        const entrantIds = [
          ...new Set(
            seats.map((seat) =>
              competitionEntrant(individual ? { ...seat, teamId: undefined } : seat)
            )
          ),
        ];
        const duel =
          next.mode === "duel"
            ? createCEEMatchDuel({
                ...this.savedDuelRules,
                matchPoint: next.matchPoint,
              })
            : undefined;
        const qualifier = duel
          ? undefined
          : createCEEMatchCompetition(entrantIds, {
              ...this.qualifier?.rules,
              qualifierQuestions: next.qualifierQuestions,
              matchPoint: next.matchPoint,
            });
        const labels = this.publicEntrantLabels(entrantIds);
        const bp = new CEEPrivateMatchBP(
          this.options.matchId,
          this.options.access,
          this.catalog,
          seats,
          this.options.resetEvery,
          individual
        );
        const room = structuredClone(this.room);
        for (const seat of seats) {
          const player = room.players.get(seat.seatId)!;
          player.team =
            individual || seat.teamId === undefined ? null : teamIds.indexOf(seat.teamId) + 1;
        }
        this.room = room;
        this.bp = bp;
        this.mode = next.mode;
        this.qualifierQuestions = next.qualifierQuestions;
        this.entrantLabels = labels;
        this.qualifier = qualifier;
        this.duel = duel;
        this.duelTeams = duel ? Object.freeze([teamIds[0]!, teamIds[1]!] as const) : undefined;
        if (duel) this.savedDuelRules = duel.rules;
        this.revision++;
        return this.competitionConfigView();
      }
    );
    return result.ok ? result.value : null;
  }

  private qualifierSeatActive(seatId: string) {
    const seat = this.slots.get(seatId);
    return (
      !this.qualifier ||
      Boolean(
        seat &&
        this.qualifier.phase !== "finished" &&
        this.qualifier.activeEntrantIds.includes(this.competitionEntrantFor(seat))
      )
    );
  }

  /** Same eligible native-seat projection in live open and replay. */
  private prepareNativeMembership(room: CEERoom) {
    if (!this.qualifier) return;
    for (const player of room.players.values())
      player.membership = this.qualifierSeatActive(player.id) ? "active" : "spectator";
  }

  private qualifierView(seat?: RuntimeSeat): CEEPrivateMatchQualifierView | undefined {
    const state = this.qualifier;
    if (!state) return undefined;
    const winner = state.winner ? this.entrantLabels.get(state.winner) : undefined;
    return {
      phase: state.phase,
      standings: state.standings.map((standing) => ({
        label: this.entrantLabels.get(standing.entrantId)!,
        score: standing.score,
        eligible: standing.championshipEligible,
      })),
      ...(winner ? { winner } : {}),
      ...(seat
        ? {
            ownStatus: this.qualifierSeatActive(seat.seatId)
              ? "competing"
              : state.advancedEntrantIds.includes(this.competitionEntrantFor(seat))
                ? "waiting"
                : "eliminated",
          }
        : {}),
    };
  }

  /** Adapter supplies already authenticated presence and collapses multiple sockets per seat. */
  observePlayerPresence(seatId: string, online: boolean): void {
    if (
      !this.trackRequiredPresence() ||
      !this.slots.has(seatId) ||
      online === this.present.has(seatId)
    )
      return;
    this.pollClock();
    if (online) this.present.add(seatId);
    else this.present.delete(seatId);
    const round = this.room.round;
    if (this.room.phase !== "guessing" || !round?.participants.includes(seatId) || !this.isOpen())
      return;
    if (!online && (!this.pause || this.pause.resumeAt !== undefined)) {
      const previous = this.pause;
      const pausedAt = previous?.pausedAt ?? this.now();
      this.pause = { roundId: round.id, pausedAt };
      if (!previous && this.usesTimedRecovery())
        this.journal?.append({ kind: "pause", roundId: round.id, at: pausedAt });
      this.pauseEpoch++;
    }
    this.revision++;
  }

  private isAllowedCaptureAssignment(userId: string | null) {
    const fixed = this.options.fixedCaptureUserId;
    return userId === null || fixed === undefined || fixed === userId;
  }

  private captureEditable(now: number) {
    const phase = getCEEMatchLifecycleView(this.lifecycle, now).phase;
    return (
      !!this.options.pauseOnDisconnect &&
      !this.opening &&
      this.room.phase !== "guessing" &&
      !this.lifecycle.active &&
      phase !== "archive" &&
      this.duel?.phase !== "finished" &&
      this.qualifier?.phase !== "finished"
    );
  }

  private captureView() {
    this.journal?.assertCurrent();
    const now = this.now();
    this.journal?.assertClock(now);
    return {
      assigned: this.capture.userId !== null,
      armed: this.capture.armed,
      online: this.capture.online,
      editable: this.captureEditable(now),
      ...(this.journal
        ? { revision: this.journal.cursorRevision, established: this.capture.established }
        : {}),
      ...(this.capture.selectionKey ? { selectedKey: this.capture.selectionKey } : {}),
    };
  }

  async readCaptureConfig(headers: Headers) {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) =>
        grant.role === "owner" && this.options.pauseOnDisconnect ? this.captureView() : null
    );
    return result.ok ? result.value : null;
  }

  /** Owner assigns a previously verified candidate between questions. No raw account ID goes to clients. */
  async configureCapture(
    headers: Headers,
    userId: string | null,
    armed: boolean,
    expectedRevision?: number,
    selectionKey?: string
  ) {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => {
        if (grant.role !== "owner") return null;
        const current = this.captureView();
        if (
          !current.editable ||
          !this.isAllowedCaptureAssignment(userId) ||
          (this.journal && expectedRevision !== current.revision) ||
          typeof armed !== "boolean" ||
          (armed && userId === null) ||
          (userId !== null &&
            (typeof userId !== "string" ||
              !userId ||
              userId.length > 128 ||
              userId.trim() !== userId)) ||
          (selectionKey !== undefined &&
            (userId === null ||
              typeof selectionKey !== "string" ||
              !/^[A-Za-z0-9_-]{1,64}$/u.test(selectionKey)))
        )
          return null;
        const same = this.capture.userId === userId;
        const selectedKey = selectionKey ?? (same ? this.capture.selectionKey : undefined);
        const online = same && this.capture.online;
        const established = armed && (online || (same && this.capture.established));
        const generation = this.captureGeneration + Number(!same);
        if (this.journal) {
          if (
            same &&
            this.capture.armed === armed &&
            this.capture.selectionKey === selectedKey &&
            this.capture.established === established
          )
            return current;
          const now = this.now();
          this.journal.assertClock(now);
          if (!this.captureEditable(now)) return null;
          this.journal.append({
            kind: "capture-config",
            roundId: "between-rounds",
            at: now,
            expectedRevision: expectedRevision!,
            userId,
            selectionKey: selectedKey,
            armed,
            established,
            assignmentGeneration: generation,
          });
        }
        this.captureGeneration = generation;
        this.capture = { userId, selectionKey: selectedKey, armed, online, established };
        this.revision++;
        return this.captureView();
      }
    );
    return result.ok ? result.value : null;
  }

  canConnectCapture(userId: string): boolean {
    this.journal?.assertCurrent();
    return (
      !!this.options.pauseOnDisconnect &&
      this.isAllowedCaptureAssignment(userId) &&
      this.capture.userId === userId
    );
  }

  captureConnectionKey(userId: string): number | null {
    return this.canConnectCapture(userId) ? this.captureGeneration : null;
  }

  /** Adapter calls only after a PONG on the separate verified producer connection. */
  observeCapturePresence(
    userId: string,
    online: boolean,
    generation = this.captureGeneration
  ): void {
    if (
      generation !== this.captureGeneration ||
      !this.canConnectCapture(userId) ||
      online === this.capture.online
    )
      return;
    this.pollClock();
    const now = this.now();
    const round = this.room.round;
    const established = this.capture.established || (this.capture.armed && online);
    if (this.journal && established && !this.capture.established) {
      if (
        now >= this.lifecycle.endAt ||
        this.duel?.phase === "finished" ||
        this.qualifier?.phase === "finished"
      )
        return;
      this.journal.assertClock(now);
      this.journal.append({
        kind: "capture-establish",
        roundId: this.lifecycle.active?.id ?? "between-rounds",
        at: now,
        assignmentGeneration: generation,
        ...(this.pause ? { pausedAt: this.pause.pausedAt } : {}),
      });
    }
    this.capture = { ...this.capture, online, established };
    if (
      this.capture.armed &&
      this.room.phase === "guessing" &&
      round &&
      this.isOpen() &&
      this.missingCapture() &&
      (!this.pause || this.pause.resumeAt !== undefined)
    ) {
      const previous = this.pause;
      const pausedAt = previous?.pausedAt ?? now;
      if (!previous && this.usesTimedRecovery())
        this.journal?.append({ kind: "pause", roundId: round.id, at: pausedAt });
      this.pause = { roundId: round.id, pausedAt };
      this.pauseEpoch++;
    }
    this.revision++;
  }

  private missingCapture() {
    return this.capture.armed && this.capture.established && !this.capture.online;
  }

  private missingSeats(): readonly string[] {
    return this.room.round?.participants.filter((id) => !this.present.has(id)) ?? [];
  }

  private pauseView(
    role?: CEEPrivateMatchRuntimeView["role"]
  ): CEEPrivateMatchPauseView | undefined {
    const pause = this.pause;
    if (!pause || !this.isOpen()) return undefined;
    const missing = this.missingSeats();
    const aliases = missing.flatMap((seatId) => {
      const name = this.options.pausePublicLabelsBySeat?.get(seatId);
      return typeof name === "string" &&
        name.length > 0 &&
        name.length <= 120 &&
        name.trim() === name
        ? [name]
        : [];
    });
    if (this.missingCapture()) {
      const label = this.options.pausePublicCaptureLabel;
      if (
        typeof label === "string" &&
        label.length > 0 &&
        label.length <= 120 &&
        label.trim() === label
      )
        aliases.push(label);
    }
    const missingCount = missing.length + Number(this.missingCapture());
    const deadlines = [...(this.room.round?.units.values() ?? [])].flatMap((unit) =>
      !unit.ended && unit.deadlineAt !== null ? [unit.deadlineAt] : []
    );
    return {
      state: pause.resumeAt === undefined ? "paused" : "resuming",
      missingCount,
      ...(aliases.length ? { missingLabels: [...new Set(aliases)] } : {}),
      remainingMs: deadlines.length ? Math.max(0, Math.min(...deadlines) - pause.pausedAt) : null,
      serverNow: this.now(),
      ...(pause.resumeAt === undefined ? {} : { resumeAt: pause.resumeAt }),
      ...(role === undefined
        ? {}
        : {
            canResume:
              role === "owner" &&
              !missingCount &&
              pause.resumeAt === undefined &&
              this.countdownFits(this.now()),
          }),
    };
  }

  private countdownFits(now: number) {
    return now + RESUME_COUNTDOWN_MS < (this.options.endAt ?? Infinity);
  }

  async resume(headers: Headers): Promise<CEEPrivateMatchRuntimeView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => {
        const now = this.now();
        if (
          !this.countdownFits(now) ||
          grant.role !== "owner" ||
          !this.pause ||
          this.pause.resumeAt !== undefined ||
          this.missingSeats().length ||
          this.missingCapture() ||
          !this.isOpen() ||
          this.room.phase !== "guessing"
        )
          return null;
        this.pause = { ...this.pause, resumeAt: now + RESUME_COUNTDOWN_MS };
        this.revision++;
        return this.dto("owner");
      }
    );
    return result.ok ? result.value : null;
  }

  /** Advance only after the full shared countdown, rebasing every live native deadline. */
  private advancePause(now: number): boolean {
    const pause = this.pause;
    if (!pause) return true;
    const round = this.room.round;
    if (!round || pause.roundId !== round.id || this.room.phase !== "guessing") return false;
    if (
      pause.resumeAt === undefined ||
      now < pause.resumeAt ||
      this.missingSeats().length ||
      this.missingCapture() ||
      !this.isOpen()
    )
      return false;
    const duration = Math.max(0, pause.resumeAt - pause.pausedAt);
    this.shiftNativeTime(duration);
    if (this.usesTimedRecovery())
      this.journal?.append({
        kind: "resume",
        roundId: round.id,
        at: pause.resumeAt,
        pausedAt: pause.pausedAt,
      });
    this.pause = undefined;
    this.pauseEpoch++;
    this.revision++;
    return true;
  }

  private readyForOpen(): boolean {
    return (
      !this.trackRequiredPresence() ||
      (!this.missingCapture() &&
        [...this.slots.keys()].every(
          (seatId) => !this.qualifierSeatActive(seatId) || this.present.has(seatId)
        ))
    );
  }

  /** Request-driven native clock; a dedicated scheduler can call this trusted method. */
  pollClock() {
    this.journal?.assertCurrent();
    const now = this.now();
    this.journal?.assertClock(now);
    if (
      (this.pause && now >= this.lifecycle.endAt) ||
      ((this.usesTimedRecovery() || (this.journal && this.qualifier)) &&
        this.lifecycle.active &&
        now >= this.lifecycle.drainUntil)
    ) {
      const id = this.lifecycle.active?.id;
      if (id) {
        this.cancelCurrent(id, now);
        if (this.usesTimedRecovery() || this.qualifier)
          this.journal?.append({ kind: "cancel", roundId: id, at: now });
        this.revision++;
      }
      this.pause = undefined;
      this.pauseEpoch++;
      return;
    }
    if (!this.advancePause(now)) return;
    const view = getCEEMatchLifecycleView(this.lifecycle, now);
    if ((view.phase !== "open" && view.phase !== "draining") || !view.activeQuestionId) return;
    if (this.usesTimedRecovery() && this.missingSeats().length) return;
    try {
      if (!tickCEERound(this.room, now)) return;
      this.reconcileClosed(view.activeQuestionId, now);
      if (this.usesTimedRecovery())
        this.journal?.append({ kind: "clock", roundId: view.activeQuestionId, at: now });
      this.revision++;
    } catch (error) {
      this.journal?.invalidate();
      throw error;
    }
  }

  /** Only trusted transport/scheduler; no timer for absent rooms or an unapproved pause. */
  readTimedRoundWake(
    onlineSeatIds?: readonly string[]
  ): { roundId: string; wakeAt: number; delayMs: number } | null {
    if (!this.usesTimedRecovery()) return null;
    this.journal?.assertCurrent();
    const round = this.room.round;
    if (
      !round ||
      this.room.phase !== "guessing" ||
      this.missingSeats().length ||
      this.missingCapture() ||
      (onlineSeatIds &&
        !round.participants.every(
          (seatId) => onlineSeatIds.includes(seatId) && this.present.has(seatId)
        ))
    )
      return null;
    if (this.pause)
      return this.pause.resumeAt === undefined
        ? null
        : {
            roundId: round.id,
            wakeAt: this.pause.resumeAt,
            delayMs: Math.max(0, this.pause.resumeAt - this.now()),
          };
    const deadlines = [...round.units.values()].flatMap(({ deadlineAt, ended }) =>
      !ended && deadlineAt !== null ? [deadlineAt] : []
    );
    if (!deadlines.length) return null;
    const wakeAt = Math.min(...deadlines, this.lifecycle.drainUntil);
    return { roundId: round.id, wakeAt, delayMs: Math.max(0, wakeAt - this.now()) };
  }

  runTimedRoundWake(roundId: string, expectedWakeAt?: number): void {
    const wake = this.readTimedRoundWake();
    if (
      wake?.roundId !== roundId ||
      (expectedWakeAt !== undefined && wake.wakeAt !== expectedWakeAt) ||
      this.now() < wake.wakeAt
    )
      return;
    this.pollClock();
  }

  tournamentClues(): readonly CEETournamentClueKey[] | undefined {
    if (this.options.clueKeys === undefined) return undefined;
    return CEE_TOURNAMENT_CLUE_KEYS.filter((key) => this.options.clueKeys!.includes(key));
  }
  private playerGuessFeedback(
    guess: NonNullable<CEERoom["round"]>["guesses"][number],
    enabled: readonly CEETournamentClueKey[] | undefined
  ) {
    const clues = {
      gender: guess.feedback.gender.comparison,
      year: guess.feedback.earliestAppearance.comparison,
      rating: guess.feedback.rating.comparison,
      popularity: guess.feedback.popularity.comparison,
    };
    const feedback: Partial<Record<PlayerComparison, CEEComparison>> = {};
    for (const key of ["gender", "year", "rating", "popularity"] as const) {
      if (
        enabled
          ? enabled.includes(key)
          : !this.options.playerClues || this.options.playerClues.includes(key)
      ) {
        if (enabled && !isMeasuredTournamentClue(key, guess.feedback, this.room.round!.answer))
          continue;
        feedback[key] = clues[key];
      }
    }
    this.extendPlayerGuessFeedback(guess, enabled, feedback);
    return feedback;
  }

  private extendPlayerGuessFeedback(
    guess: NonNullable<CEERoom["round"]>["guesses"][number],
    enabled: readonly CEETournamentClueKey[] | undefined,
    feedback: Partial<Record<PlayerComparison, CEEComparison>>
  ) {
    const answer = this.room.round!.answer;
    if (!guess.correct && enabled) {
      if (enabled.includes("year")) {
        if (Number(guess.feedback.earliestAppearance.value) <= 0 || answer.earliestAppearance <= 0)
          feedback.year = "?";
        feedback.latestYear =
          Number(guess.feedback.latestAppearance.value) > 0 && answer.latestAppearance > 0
            ? guess.feedback.latestAppearance.comparison
            : "?";
      }
      if (enabled.includes("appearancesCount"))
        feedback.appearancesCount =
          Number(guess.feedback.appearancesCount.value) > 0 && answer.appearances.length
            ? guess.feedback.appearancesCount.comparison
            : "?";
      if (enabled.includes("franchise"))
        feedback.franchise = this.franchiseComparison(guess.character.id, answer.id);
    }
  }

  private history(seatId: string) {
    const enabled = this.tournamentClues();
    const tagKeys = new Set(enabled);
    return (
      this.room.round?.guesses
        .filter((guess) => guess.playerId === seatId)
        .map((guess) => {
          const feedback = this.playerGuessFeedback(guess, enabled);
          return {
            label: guess.character.nameCn || guess.character.name,
            correct: guess.correct,
            feedback,
            ...(!guess.correct && enabled
              ? readCEETournamentGuessValues(
                  {
                    gender: guess.feedback.gender.value,
                    year: guess.feedback.earliestAppearance.value,
                    latestYear: guess.feedback.latestAppearance.value,
                    appearancesCount: guess.feedback.appearancesCount.value,
                    rating: guess.feedback.rating.value,
                    popularity: guess.feedback.popularity.value,
                  },
                  feedback
                )
              : {}),
            ...(!guess.correct && enabled
              ? projectCEEPrivateGuessTags(guess.feedback, tagKeys, (text) => {
                  const owners = this.room.round?.tagOwners.get(text);
                  return this.room.phase !== "settled" && !!owners && !owners.has(seatId);
                })
              : {}),
          };
        }) ?? []
    );
  }

  async search(
    headers: Headers,
    keyword: string
  ): Promise<readonly { id: number; label: string }[] | null> {
    if (
      !keyword ||
      keyword !== keyword.trim() ||
      keyword.length > 80 ||
      !this.options.searchCharacters
    )
      return null;
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "play",
      async (grant) => {
        if (
          grant.role !== "player" ||
          !this.slots.has(grant.seatId) ||
          !this.qualifierSeatActive(grant.seatId)
        )
          return null;
        this.pollClock();
        if (this.pause) return null;
        const pauseEpoch = this.pauseEpoch;
        const results = await this.options.searchCharacters!(keyword);
        if (this.pause || this.pauseEpoch !== pauseEpoch) return null;
        if (this.qualifier) {
          const checked = await this.options.access.withAccess(
            headers,
            this.options.matchId,
            "play",
            (current) =>
              current.role === "player" &&
              current.seatId === grant.seatId &&
              current.teamId === grant.teamId &&
              this.qualifierSeatActive(current.seatId)
          );
          if (!checked.ok || !checked.value || !this.qualifierSeatActive(grant.seatId)) return null;
        }
        return results
          .slice(0, 20)
          .flatMap(({ id, label }) =>
            Number.isSafeInteger(id) &&
            id > 0 &&
            typeof label === "string" &&
            label.trim().length > 0 &&
            label.length <= 120
              ? [{ id, label }]
              : []
          );
      }
    );
    return result.ok ? result.value : null;
  }

  private publicEntrantLabels(ids: readonly string[]) {
    return new Map(
      ids.map((id, index) => {
        const name = id.startsWith("team:")
          ? this.options.approvedTeamLabels?.get(id.slice(5))
          : undefined;
        return [id, name ?? `参赛方 ${index + 1}`];
      })
    );
  }

  private publicDuelNames(): readonly [string, string] | undefined {
    if (!this.duelTeams || !this.options.approvedTeamLabels) return undefined;
    const [left, right] = this.duelTeams.map((id) => this.options.approvedTeamLabels?.get(id));
    return left && right ? [left, right] : undefined;
  }

  private playerCanGuess(seatId: string) {
    if (this.pause || !this.qualifierSeatActive(seatId)) return false;
    const player = this.room.players.get(seatId);
    if (!player || player.status !== "playing" || !this.isOpen() || this.room.phase !== "guessing")
      return false;
    const unit = getCEEUnit(this.room, player);
    return Boolean(unit && !unit.ended && !(this.room.round?.settings.syncMode && unit.completed));
  }

  private dto(
    role: CEEPrivateMatchRuntimeView["role"],
    seat?: RuntimeSeat
  ): CEEPrivateMatchRuntimeView {
    const serverNow = this.now();
    const player = seat && this.room.players.get(seat.seatId);
    const canGuess = !!seat && this.playerCanGuess(seat.seatId);
    const deadline = canGuess && player ? getCEEUnit(this.room, player)?.deadlineAt : null;
    return {
      matchId: this.options.matchId,
      ...(this.duel
        ? {
            duel: {
              phase: this.duel.phase,

              ...(this.publicDuelNames() ? { teamNames: this.publicDuelNames() } : {}),
              scores: getCEEDuelScore(this.duel),
              overtimeTotal: this.duel.overtimeTotal,
              overtimeMode: this.duel.rules.overtime.mode,
              overtimeBlock: this.duel.overtimeBlock,
              winner: this.duel.winner,
            },
          }
        : {}),
      ...((this.duel?.rules.bestOf ?? 1) > 1 ? { duelSeries: this.duelSeriesView()! } : {}),
      qualifier: this.qualifierView(seat),
      pause: this.pauseView(role),
      roomId: this.room.id,
      role,
      phase: this.room.phase,
      matchPhase: getCEEMatchLifecycleView(this.lifecycle, this.now()).phase,
      roundId: this.room.round?.id ?? null,
      roundNumber: this.room.roundNumber,
      ...(seat
        ? {
            seatId: seat.seatId,
            teamId: this.mode === "individualQualifier" ? undefined : seat.teamId,
            attempts: this.room.players.get(seat.seatId)?.attempts,
            canGuess,
            ...(typeof deadline === "number" &&
            Number.isSafeInteger(deadline) &&
            deadline > serverNow
              ? { roundDeadlineAt: deadline, serverNow }
              : {}),
            history: this.history(seat.seatId),
          }
        : {}),
    };
  }

  private canEditDuelRules(now: number) {
    return (
      !!this.duel &&
      this.room.roundNumber === 0 &&
      !this.opening &&
      !this.lifecycle.active &&
      getCEEMatchLifecycleView(this.lifecycle, now).phase !== "archive"
    );
  }

  private validFixedBestOf(rules: CEEDuelRules) {
    const fixed = this.options.duel?.fixedBestOf;
    return !fixed || (rules.bestOf ?? 1) === fixed;
  }
  /** Tournament advancement reads only the active writer's committed series result. */
  committedDuelResult() {
    if (!this.journal) return null;
    this.journal.assertCurrent();
    const result = this.duelSeriesView();
    if (result?.phase !== "finished" || result.winner === null) return null;
    return {
      bestOf: result.bestOf,
      winner: result.winner,
      wins: [result.wins[0], result.wins[1]] as [number, number],
      revision: result.revision,
    };
  }
  duelSeriesView(): CEEDuelSeriesView | null {
    return this.duel
      ? projectCEEDuelSeries(
          this.duel,
          this.completedGameWins,
          this.journal?.cursorRevision ?? this.revision
        )
      : null;
  }
  private installNextGame(game: number, roundId: string, at: number) {
    const series = this.duelSeriesView();
    if (
      !this.duel ||
      !series ||
      series.game !== game ||
      series.phase !== "between-games" ||
      this.lifecycle.active ||
      this.room.phase !== "settled" ||
      this.room.round?.id !== roundId ||
      at >= (this.options.endAt ?? Infinity)
    )
      throw Error("Invalid series transition");
    if (this.duel.rules.resetBPBetweenGames) {
      this.lifecycle = resetCEEMatchBP(this.lifecycle, { now: at });
      this.bp.reset();
    }
    this.settledPriorGames += this.duel.questionsSettled;
    this.completedGameWins = series.wins;
    this.duel = createCEEMatchDuel(this.duel.rules);
    this.authorizedReveal = undefined;
    this.room.round = null;
    this.room.summary = null;
    this.revision++;
  }
  async nextDuelGame(
    headers: Headers,
    input: { game: number; expectedRevision: number }
  ): Promise<CEEDuelSeriesView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => {
        if (grant.role !== "owner") return null;
        this.journal?.assertCurrent();
        const now = this.now();
        this.journal?.assertClock(now);
        const view = this.duelSeriesView(),
          roundId = this.room.round?.id;
        if (
          !view ||
          !roundId ||
          this.lifecycle.active ||
          this.room.phase !== "settled" ||
          view.phase !== "between-games" ||
          view.game !== input.game ||
          view.revision !== input.expectedRevision ||
          now >= (this.options.endAt ?? Infinity)
        )
          return null;
        try {
          this.journal?.append({
            kind: "next-duel-game",
            at: now,
            roundId,
            game: view.game,
            expectedRevision: view.revision,
          });
          this.installNextGame(view.game, roundId, now);
        } catch (error) {
          this.journal?.invalidate();
          throw error;
        }
        return this.duelSeriesView();
      }
    );
    return result.ok ? result.value : null;
  }

  private installDuelRules(replacement: CEEDuel) {
    this.duel = replacement;
    this.savedDuelRules = replacement.rules;
    this.revision++;
  }

  private duelRuleView(): CEEPrivateMatchDuelRulesView | null {
    this.journal?.assertCurrent();
    const now = this.now();
    this.journal?.assertClock(now);
    return this.duel
      ? {
          rules: this.duel.rules,
          ...(this.options.duel?.fixedBestOf ? { bestOfLocked: true as const } : {}),
          editable: this.canEditDuelRules(now),
          revision: this.journal?.cursorRevision ?? this.revision,
        }
      : null;
  }

  async readDuelRules(headers: Headers): Promise<CEEPrivateMatchDuelRulesView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => (grant.role === "owner" ? this.duelRuleView() : null)
    );
    return result.ok ? result.value : null;
  }

  /** Owner-only. Persist settings before exposing them; first successful open freezes the rules. */
  async updateDuelRules(
    headers: Headers,
    value: unknown,
    expectedRevision: number
  ): Promise<CEEPrivateMatchDuelRulesView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "manage",
      (grant) => {
        if (grant.role !== "owner") return null;
        const current = this.duelRuleView();
        if (!current?.editable || current.revision !== expectedRevision) return null;
        const rules = toDuelRules(value, current.rules.resetBPOnOvertime, current.rules);
        if (!rules || !this.validFixedBestOf(rules)) return null;
        const replacement = createCEEMatchDuel(rules);
        if (this.journal) {
          if (JSON.stringify(current.rules) === JSON.stringify(replacement.rules)) return current;
          const now = this.now();
          this.journal.assertClock(now);
          if (!this.canEditDuelRules(now)) return null;
          this.journal.append({
            kind: "duel-rules",
            roundId: "pre-first",
            at: now,
            expectedRevision,
            rules: replacement.rules,
          });
        }
        this.installDuelRules(replacement);
        return this.duelRuleView();
      }
    );
    return result.ok ? result.value : null;
  }

  async enter(headers: Headers): Promise<CEEPrivateMatchRuntimeView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "view",
      (grant) => {
        this.pollClock();
        if (grant.role !== "player") return this.dto(grant.role);
        const slot = this.slots.get(grant.seatId);
        return slot && slot.teamId === grant.teamId ? this.dto(grant.role, slot) : null;
      }
    );
    return result.ok ? result.value : null;
  }

  async open(headers: Headers): Promise<CEEPrivateMatchRuntimeView | null> {
    const result = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "officiate",
      async () => {
        this.pollClock();
        if (
          !this.isOpen() ||
          this.opening ||
          this.room.phase === "guessing" ||
          !this.readyForOpen()
        )
          return null;
        this.opening = true;
        try {
          const answer = await this.options.pickAnswer();
          const rechecked = await this.options.access.withAccess(
            headers,
            this.options.matchId,
            "officiate",
            (grant) => {
              if (
                grant.role === "player" ||
                !this.isOpen() ||
                this.room.phase === "guessing" ||
                !this.readyForOpen()
              )
                return null;
              this.journal?.assertCurrent();
              const next = structuredClone(this.room);
              this.prepareNativeMembership(next);
              const startedAt = this.now();
              beginCEERound(next, answer, null, startedAt, Math.random);
              const round = next.round!;
              const lifecycle = openCEEMatchQuestion(this.lifecycle, {
                questionId: round.id,
                now: startedAt,
              });
              this.bp.open(round.id, round.answer.id);
              this.lifecycle = lifecycle;
              this.revision++;
              this.room = next;
              this.journal?.append({
                kind: "open",
                roundId: round.id,
                at: startedAt,
                answer: round.answer,
                hints: round.hints,
              });
              return this.dto(grant.role);
            }
          );
          return rechecked.ok ? rechecked.value : null;
        } finally {
          this.opening = false;
        }
      }
    );
    return result.ok ? result.value : null;
  }

  async guess(
    headers: Headers,
    roundId: string,
    characterId: number
  ): Promise<CEEPrivateMatchRuntimeView | null> {
    if (!Number.isSafeInteger(characterId) || characterId < 1 || !this.isOpen()) return null;
    const access = await this.options.access.withAccess(
      headers,
      this.options.matchId,
      "play",
      async (grant) => {
        if (
          grant.role !== "player" ||
          this.room.round?.id !== roundId ||
          this.room.phase !== "guessing"
        )
          return null;
        const seat = this.slots.get(grant.seatId);
        if (!seat || seat.teamId !== grant.teamId) return null;
        this.pollClock();
        if (!this.playerCanGuess(seat.seatId)) return null;
        const pauseEpoch = this.pauseEpoch;
        const character = await this.options.getCharacter(characterId);
        if (character.id !== characterId) return null;
        this.pollClock();
        let journalEvent: Extract<PrivateRuntimeEvent, { kind: "guess" }> | undefined;
        const accepted = await this.bp.submit(
          headers,
          roundId,
          characterId,
          (seatId) => {
            if (
              !this.isOpen() ||
              seatId !== seat.seatId ||
              pauseEpoch !== this.pauseEpoch ||
              this.room.round?.id !== roundId ||
              this.room.phase !== "guessing" ||
              !this.playerCanGuess(seatId)
            )
              return false;
            const player = this.room.players.get(seatId);
            if (!player) return false;
            const { unit } = requireCEEAction(this.room, player);
            if (unit.deadlineAt !== null && this.now() >= unit.deadlineAt) return false;
            try {
              this.journal?.assertCurrent();
              const at = this.now();
              const guess = applyCEEGuess(this.room, player, character, at);
              if (this.journal)
                journalEvent = { kind: "guess", roundId, at, seatId, character, guessId: guess.id };
              return true;
            } catch (error) {
              // Native character BP rejects before recording the guess.
              if (isAppError(error) && error.code === "CHARACTER_BANNED") return false;
              this.journal?.invalidate();
              throw error;
            }
          },
          () => {
            try {
              this.reconcileClosed(roundId, journalEvent?.at ?? this.now());
              this.revision++;
              if (journalEvent) this.journal?.append(journalEvent);
            } catch (error) {
              this.journal?.invalidate();
              throw error;
            }
          }
        );
        if (!accepted) {
          this.pollClock();
          return null;
        }
        return this.dto("player", seat);
      }
    );
    return access.ok ? access.value : null;
  }

  /** Trusted internal source for the separately gated broadcast projector. Never a wire response. */
  private franchiseComparison(guessId: number, answerId: number): "yes" | "no" | "?" {
    if (!this.seriesPreflight) return "?";
    const guess = this.catalog.seriesKeyFor(guessId),
      answer = this.catalog.seriesKeyFor(answerId);
    return !guess || !answer ? "?" : guess === answer ? "yes" : "no";
  }
  broadcastSource() {
    if (this.options.pauseOnDisconnect && !this.journal) this.pollClock();
    this.journal?.assertCurrent();
    return {
      room: this.nativeSnapshot(),
      franchiseComparison: (guessId: number, answerId: number) =>
        this.franchiseComparison(guessId, answerId),
      individual: this.mode === "individualQualifier",
      ...(this.options.clueKeys === undefined ? {} : { tournamentClues: this.tournamentClues() }),
      ...(this.journal
        ? {
            durable: true as const,
            ...(this.usesTimedRecovery() || this.qualifier
              ? { durableGeneration: this.journal.cursorGeneration }
              : {}),
          }
        : {}),
      lifecycle: this.lifecycle,
      revision: this.revision,
      duel: this.duel,
      ...(this.duel && this.duelTeams
        ? {
            duelBP: this.bp.duelOpeningBP(
              this.duelTeams,
              this.lifecycle.settledQuestions,
              this.lifecycle.bpResetEpoch
            ),
          }
        : {}),
      ...((this.duel?.rules.bestOf ?? 1) > 1
        ? { duelSeries: this.duelSeriesView()!, settledPriorGames: this.settledPriorGames }
        : {}),
      duelTeams: this.duelTeams,
      duelSideForSeat: (seatId: string): 0 | 1 | undefined => {
        const team = this.slots.get(seatId)?.teamId;
        return team && this.duelTeams
          ? team === this.duelTeams[0]
            ? 0
            : team === this.duelTeams[1]
              ? 1
              : undefined
          : undefined;
      },
      qualifier: this.qualifierView(),
      authorizedReveal:
        this.authorizedReveal && this.authorizedReveal.roundId === this.room.round?.id
          ? this.authorizedReveal
          : undefined,
      pause: this.pauseView(),
    };
  }

  nativeSnapshot(): CEERoom {
    this.journal?.assertCurrent();
    return structuredClone(this.room);
  }
}
