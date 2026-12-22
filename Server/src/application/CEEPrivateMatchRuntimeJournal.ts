import { createCEEMatchDuel, type CEEDuelRules } from "../domain/CEEMatchDuel";
import type { CEECharacterView } from "../shared/CEE";

export interface PrivateRuntimeJournalRow {
  readonly generation: number;
  readonly revision: number;
  readonly snapshotJson: string;
  readonly readJournalPage?: (index: number) => string;
}
type Conflict = { readonly ok: false; readonly reason: "conflict" };
type Saved = { readonly ok: true; readonly generation: number; readonly revision: number };
export interface PrivateRuntimeJournalStore {
  read(matchId: string): PrivateRuntimeJournalRow | null;
  initialize(matchId: string, snapshotJson: string): Saved | Conflict;
  save(
    matchId: string,
    input: { generation: number; expectedRevision: number; snapshotJson: string }
  ): Saved | Conflict;
  saveJournalPage?(
    matchId: string,
    input: { generation: number; expectedRevision: number; snapshotJson: string },
    page: { index: number; data: string }
  ): Saved | Conflict;
  rotate(
    matchId: string,
    input: { expectedGeneration: number; expectedRevision: number }
  ): (Saved & { snapshotJson: string }) | Conflict;
}
export interface PrivateRuntimeCheckpointOptions {
  readonly store: PrivateRuntimeJournalStore;
  readonly mode: "create" | "restore";
  /** Verified roster enrollment version (must change for account/role edits). */
  readonly rosterVersion: string;
}
export type PrivateRuntimeAdjudicationEvent = {
  kind: "bp-reset" | "answer-publish";
  roundId: string;
  at: number;
  operationId: string;
  expectedRevision: number;
};

export interface PrivateRuntimeDuelRulesEvent {
  readonly kind: "duel-rules";
  readonly roundId: "pre-first";
  readonly at: number;
  readonly expectedRevision: number;
  readonly rules: CEEDuelRules;
}

export interface PrivateRuntimeCaptureConfigEvent {
  readonly kind: "capture-config";
  readonly roundId: "between-rounds";
  readonly at: number;
  readonly expectedRevision: number;
  readonly userId: string | null;
  readonly selectionKey?: string;
  readonly armed: boolean;
  readonly established: boolean;
  readonly assignmentGeneration: number;
}

export interface PrivateRuntimeCaptureEstablishEvent {
  readonly kind: "capture-establish";
  readonly roundId: string;
  readonly at: number;
  readonly assignmentGeneration: number;
  readonly pausedAt?: number;
}

export type PrivateRuntimeEvent =
  | { kind: "next-duel-game"; roundId: string; at: number; game: number; expectedRevision: number }
  | { kind: "open"; roundId: string; at: number; answer: CEECharacterView; hints: string[] }
  | {
      kind: "guess";
      roundId: string;
      at: number;
      seatId: string;
      character: CEECharacterView;
      guessId: string;
    }
  | { kind: "clock"; roundId: string; at: number }
  | { kind: "pause"; roundId: string; at: number }
  | { kind: "resume"; roundId: string; at: number; pausedAt: number }
  | { kind: "cancel"; roundId: string; at: number }
  | PrivateRuntimeAdjudicationEvent
  | PrivateRuntimeDuelRulesEvent
  | PrivateRuntimeCaptureConfigEvent
  | PrivateRuntimeCaptureEstablishEvent;

type EventMarker = Readonly<Pick<PrivateRuntimeEvent, "kind" | "roundId" | "at">>;

const MAX_EVENTS = 2_000;
const opaque = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 128 && v.trim() === v;
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const safeNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const charId = (x: unknown) => Number.isSafeInteger(x) && Number(x) > 0;
const subject = (v: unknown) =>
  record(v) && charId(v.id) && typeof v.name === "string" && typeof v.nameCn === "string";
function character(v: unknown): v is CEECharacterView {
  return (
    record(v) &&
    subject(v) &&
    (v.imageUrl === undefined || typeof v.imageUrl === "string") &&
    (v.gender === "male" || v.gender === "female" || v.gender === "?") &&
    typeof v.summary === "string" &&
    [v.popularity, v.highestRating, v.earliestAppearance, v.latestAppearance].every(safeNumber) &&
    [v.subjectTags, v.characterTags, v.voiceActors, v.metaTags].every(strings) &&
    Array.isArray(v.appearances) &&
    v.appearances.every(
      (a: unknown) => record(a) && subject(a) && [a.year, a.rating, a.ratingCount].every(safeNumber)
    ) &&
    Array.isArray(v.comparisonAppearances) &&
    v.comparisonAppearances.every(subject) &&
    Array.isArray(v.extraTags) &&
    v.extraTags.every(
      (section: unknown) =>
        record(section) && typeof section.section === "string" && strings(section.tags)
    )
  );
}

function pickCharacter(source: CEECharacterView): CEECharacterView {
  const {
    id,
    name,
    nameCn,
    imageUrl,
    gender,
    popularity,
    summary,
    highestRating,
    earliestAppearance,
    latestAppearance,
    subjectTags,
    characterTags,
    voiceActors,
    metaTags,
    appearances,
    comparisonAppearances,
    extraTags,
  } = source;
  return {
    id,
    name,
    nameCn,
    ...(imageUrl === undefined ? {} : { imageUrl }),
    gender,
    popularity,
    summary,
    highestRating,
    earliestAppearance,
    latestAppearance,
    subjectTags: [...subjectTags],
    characterTags: [...characterTags],
    voiceActors: [...voiceActors],
    metaTags: [...metaTags],
    appearances: appearances.map(({ id, name, nameCn, year, rating, ratingCount }) => ({
      id,
      name,
      nameCn,
      year,
      rating,
      ratingCount,
    })),
    comparisonAppearances: comparisonAppearances.map(({ id, name, nameCn }) => ({
      id,
      name,
      nameCn,
    })),
    extraTags: extraTags.map(({ section, tags }) => ({ section, tags: [...tags] })),
  };
}

function isAdjudicationKind(kind: unknown): kind is PrivateRuntimeAdjudicationEvent["kind"] {
  return kind === "bp-reset" || kind === "answer-publish";
}

function operationKey(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,128}$/u.test(value);
}

function projectCommittedDuelRules(value: unknown): CEEDuelRules {
  if (
    !record(value) ||
    Object.keys(value).some(
      (k) =>
        ![
          "seriesPoints",
          "exactPoints",
          "matchPoint",
          "overtime",
          "resetBPOnOvertime",
          "bestOf",
          "resetBPBetweenGames",
        ].includes(k)
    )
  )
    throw new Error("Invalid durable duel rules");
  const { bestOf, resetBPBetweenGames } = value;
  if (
    (bestOf !== undefined && bestOf !== 1 && bestOf !== 3 && bestOf !== 5) ||
    (resetBPBetweenGames !== undefined && typeof resetBPBetweenGames !== "boolean")
  )
    throw new Error("Invalid durable series rules");
  const { seriesPoints, exactPoints, matchPoint, overtime, resetBPOnOvertime } = value;
  if (
    !epoch(seriesPoints) ||
    seriesPoints > 1000 ||
    !epoch(exactPoints) ||
    exactPoints < 1 ||
    exactPoints < seriesPoints ||
    exactPoints > 1000 ||
    !epoch(matchPoint) ||
    matchPoint < 1 ||
    matchPoint > 100_000 ||
    typeof resetBPOnOvertime !== "boolean" ||
    !record(overtime)
  )
    throw new Error("Invalid durable duel rules");

  const { mode, target } = overtime;
  if (mode === "cs" && Object.keys(overtime).length === 1) {
    return createCEEMatchDuel({
      seriesPoints,
      exactPoints,
      matchPoint,
      resetBPOnOvertime,
      bestOf,
      resetBPBetweenGames,
      overtime: { mode },
    }).rules;
  }
  if (
    mode === "race" &&
    Object.keys(overtime).length === 2 &&
    epoch(target) &&
    target >= 1 &&
    target <= 1000
  ) {
    return createCEEMatchDuel({
      seriesPoints,
      exactPoints,
      matchPoint,
      resetBPOnOvertime,
      bestOf,
      resetBPBetweenGames,
      overtime: { mode, target },
    }).rules;
  }
  throw new Error("Invalid durable overtime rules");
}

function expectedCursor(value: unknown): value is number {
  return epoch(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;
}

function hasVersionedFacts(kind: unknown): boolean {
  return (
    isAdjudicationKind(kind) ||
    kind === "duel-rules" ||
    kind === "next-duel-game" ||
    isCaptureKind(kind)
  );
}

function isCaptureKind(kind: unknown): kind is "capture-config" | "capture-establish" {
  return kind === "capture-config" || kind === "capture-establish";
}

function readCaptureConfig(
  value: Record<string, unknown>,
  at: number
): PrivateRuntimeCaptureConfigEvent {
  const { userId, selectionKey, expectedRevision, assignmentGeneration, armed, established } =
    value;
  const hasSelection = Object.hasOwn(value, "selectionKey");
  if (
    value.roundId !== "between-rounds" ||
    Object.keys(value).length !== (hasSelection ? 9 : 8) ||
    !expectedCursor(expectedRevision) ||
    !epoch(assignmentGeneration) ||
    (userId !== null && !opaque(userId)) ||
    typeof armed !== "boolean" ||
    typeof established !== "boolean" ||
    (hasSelection && (userId === null || !operationKey(selectionKey))) ||
    (armed && userId === null) ||
    (established && !armed)
  )
    throw new Error("Invalid durable capture assignment");
  return {
    kind: "capture-config",
    roundId: "between-rounds",
    at,
    expectedRevision,
    userId,
    armed,
    established,
    assignmentGeneration,
    ...(hasSelection ? { selectionKey: selectionKey as string } : {}),
  };
}

function readCaptureEstablished(
  value: Record<string, unknown>,
  roundId: string,
  at: number,
  active: string | null
): PrivateRuntimeCaptureEstablishEvent {
  const { assignmentGeneration, pausedAt } = value;
  const hasPause = Object.hasOwn(value, "pausedAt");
  if (
    Object.keys(value).length !== (hasPause ? 5 : 4) ||
    (roundId !== "between-rounds" && roundId !== active) ||
    !expectedCursor(assignmentGeneration) ||
    (hasPause && (roundId === "between-rounds" || !epoch(pausedAt) || pausedAt > at))
  )
    throw new Error("Invalid durable capture establishment");
  return {
    kind: "capture-establish",
    roundId,
    at,
    assignmentGeneration,
    ...(hasPause ? { pausedAt: pausedAt as number } : {}),
  };
}

function projectLiveEvent(event: PrivateRuntimeEvent): PrivateRuntimeEvent {
  const { kind, roundId, at } = event;
  switch (kind) {
    case "open":
      return { kind, roundId, at, answer: pickCharacter(event.answer), hints: [...event.hints] };
    case "guess":
      return {
        kind,
        roundId,
        at,
        seatId: event.seatId,
        character: pickCharacter(event.character),
        guessId: event.guessId,
      };
    case "capture-config":
      return {
        kind,
        roundId: event.roundId,
        at,
        expectedRevision: event.expectedRevision,
        userId: event.userId,
        armed: event.armed,
        established: event.established,
        assignmentGeneration: event.assignmentGeneration,
        ...(event.selectionKey === undefined ? {} : { selectionKey: event.selectionKey }),
      };
    case "capture-establish":
      return {
        kind,
        roundId,
        at,
        assignmentGeneration: event.assignmentGeneration,
        ...(event.pausedAt === undefined ? {} : { pausedAt: event.pausedAt }),
      };
    case "next-duel-game":
      return { kind, roundId, at, game: event.game, expectedRevision: event.expectedRevision };
    case "duel-rules":
      return {
        kind,
        roundId: event.roundId,
        at,
        expectedRevision: event.expectedRevision,
        rules: projectCommittedDuelRules(event.rules),
      };
    case "bp-reset":
    case "answer-publish":
      return {
        kind,
        roundId,
        at,
        operationId: event.operationId,
        expectedRevision: event.expectedRevision,
      };
    case "resume":
      return { kind, roundId, at, pausedAt: event.pausedAt };
    default:
      return { kind, roundId, at };
  }
}

function epoch(value: unknown): value is number {
  return safeNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

function eventFrom(
  value: unknown,
  time: number,
  active: string | null,
  ids: Set<string>
): PrivateRuntimeEvent {
  if (!record(value) || !opaque(value.roundId) || !epoch(value.at) || value.at < time) {
    throw new Error("Invalid native event clock");
  }
  const { kind, roundId, at } = value;
  if (kind === "duel-rules") {
    if (
      roundId !== "pre-first" ||
      !expectedCursor(value.expectedRevision) ||
      Object.keys(value).length !== 5
    ) {
      throw new Error("Invalid durable duel rule event");
    }
    return {
      kind,
      roundId,
      at,
      expectedRevision: value.expectedRevision,
      rules: projectCommittedDuelRules(value.rules),
    };
  }
  if (kind === "capture-config") return readCaptureConfig(value, at);
  if (kind === "capture-establish") return readCaptureEstablished(value, roundId, at, active);
  if (roundId === "pre-first" || roundId === "between-rounds")
    throw new Error("Invalid native round identity");
  if (kind === "open" && character(value.answer) && strings(value.hints) && !ids.has(roundId)) {
    ids.add(roundId);
    return { kind, roundId, at, answer: pickCharacter(value.answer), hints: [...value.hints] };
  }
  if (roundId !== active) throw new Error("Detached native journal event");
  if (
    kind === "guess" &&
    opaque(value.seatId) &&
    character(value.character) &&
    opaque(value.guessId) &&
    !ids.has(value.guessId)
  ) {
    ids.add(value.guessId);
    return {
      kind,
      roundId,
      at,
      seatId: value.seatId,
      character: pickCharacter(value.character),
      guessId: value.guessId,
    };
  }
  if (kind === "clock" || kind === "cancel" || kind === "pause") return { kind, roundId, at };
  if (kind === "resume" && epoch(value.pausedAt) && value.pausedAt <= at) {
    return { kind, roundId, at, pausedAt: value.pausedAt };
  }
  if (
    kind === "next-duel-game" &&
    expectedCursor(value.expectedRevision) &&
    typeof value.game === "number" &&
    Number.isInteger(value.game) &&
    value.game >= 1 &&
    value.game <= 4 &&
    Object.keys(value).length === 5
  )
    return { kind, roundId, at, game: value.game, expectedRevision: value.expectedRevision };
  if (isAdjudicationKind(kind)) {
    const { operationId, expectedRevision } = value;
    if (
      Object.keys(value).length !== 5 ||
      !operationKey(operationId) ||
      !expectedCursor(expectedRevision)
    )
      throw new Error("Invalid native adjudication receipt");
    return { kind, roundId, at, operationId, expectedRevision };
  }
  throw new Error("Invalid native event payload");
}

interface ReceiptValidation {
  readonly operations: Set<string>;
  readonly publishedRounds: Set<string>;
  revisionOffset: number;
}

function validateFactCursor(
  version: number,
  expectedRevision: number,
  priorEvents: number,
  maxOffset: number,
  checks: ReceiptValidation
): void {
  const offset = expectedRevision - priorEvents;
  if (version !== 2 || offset < checks.revisionOffset || offset > maxOffset) {
    throw new Error("Invalid native adjudication revision");
  }
  checks.revisionOffset = offset;
}

function validateReceipt(event: PrivateRuntimeAdjudicationEvent, checks: ReceiptValidation): void {
  if (checks.operations.has(event.operationId))
    throw new Error("Duplicate native operation receipt");
  if (event.kind === "answer-publish") {
    if (checks.publishedRounds.has(event.roundId))
      throw new Error("Duplicate native answer publication");
    checks.publishedRounds.add(event.roundId);
  }
  checks.operations.add(event.operationId);
}

function readEnvelope(raw: string, matchId: string, identity: string) {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Invalid native checkpoint encoding");
  }
  if (
    !record(data) ||
    (data.version !== 1 && data.version !== 2) ||
    data.matchId !== matchId ||
    data.identity !== identity ||
    (data.version === 2 && Object.keys(data).length !== 4) ||
    !Array.isArray(data.events) ||
    data.events.length > MAX_EVENTS
  ) {
    throw new Error("Invalid native checkpoint");
  }
  return { version: data.version, events: data.events as unknown[] };
}

interface CaptureSequence {
  userId: string | null;
  generation: number;
  armed: boolean;
  established: boolean;
}

function verifyCapture(
  sequence: EventSequence,
  event: PrivateRuntimeCaptureConfigEvent | PrivateRuntimeCaptureEstablishEvent
): void {
  const capture = sequence.capture;
  if (event.kind === "capture-config") {
    const expected = capture.generation + Number(event.userId !== capture.userId);
    if (event.assignmentGeneration !== expected)
      throw new Error("Unexpected capture assignment generation");
    sequence.capture = {
      userId: event.userId,
      generation: event.assignmentGeneration,
      armed: event.armed,
      established: event.established,
    };
    return;
  }
  if (
    capture.userId === null ||
    !capture.armed ||
    capture.established ||
    capture.generation !== event.assignmentGeneration
  ) {
    throw new Error("Unarmed, stale or duplicate capture establishment");
  }
  if (event.pausedAt !== undefined) {
    if (event.pausedAt !== (sequence.pausedAt ?? sequence.time)) {
      throw new Error("Capture establishment changed the active hold");
    }
    sequence.pausedAt = event.pausedAt;
  } else if (sequence.pausedAt !== undefined && event.roundId === "between-rounds") {
    throw new Error("Detached capture establishment during a hold");
  }
  capture.established = true;
}

interface EventSequence {
  time: number;
  active: string | null;
  pausedAt?: number;
  started: boolean;
  capture: CaptureSequence;
}

function advanceSequence(sequence: EventSequence, event: PrivateRuntimeEvent): void {
  if (
    sequence.pausedAt !== undefined &&
    event.kind !== "resume" &&
    event.kind !== "cancel" &&
    event.kind !== "capture-establish"
  ) {
    throw new Error("Native journal advanced while paused");
  }
  if (event.kind === "duel-rules" && sequence.started)
    throw new Error("Durable duel rules changed after opening");
  if (event.kind === "capture-config" || event.kind === "capture-establish")
    verifyCapture(sequence, event);
  switch (event.kind) {
    case "open":
      sequence.started = true;
      sequence.active = event.roundId;
      break;
    case "cancel":
      sequence.active = null;
      sequence.pausedAt = undefined;
      break;
    case "pause":
      sequence.pausedAt = event.at;
      break;
    case "resume":
      if (
        sequence.pausedAt === undefined
          ? event.pausedAt < sequence.time
          : sequence.pausedAt !== event.pausedAt
      ) {
        throw new Error("Native resume does not match persisted pause");
      }
      sequence.pausedAt = undefined;
      break;
  }
  sequence.time = event.at;
}

function validation() {
  return {
    sequence: {
      time: -1,
      active: null,
      started: false,
      capture: { userId: null, generation: 0, armed: false, established: false },
    } as EventSequence,
    receipts: {
      operations: new Set<string>(),
      publishedRounds: new Set<string>(),
      revisionOffset: 1,
    } as ReceiptValidation,
    ids: new Set<string>(),
    count: 0,
  };
}
function consume(
  checks: ReturnType<typeof validation>,
  value: unknown,
  version: number,
  maxOffset: number
) {
  const event = eventFrom(value, checks.sequence.time, checks.sequence.active, checks.ids);
  advanceSequence(checks.sequence, event);
  if (isCaptureKind(event.kind) && version !== 2)
    throw new Error("Invalid durable capture version");
  if ("expectedRevision" in event)
    validateFactCursor(version, event.expectedRevision, checks.count, maxOffset, checks.receipts);
  if ("operationId" in event) validateReceipt(event, checks.receipts);
  checks.count++;
  return event;
}
const PAGE_LIMIT = 128;
function restorePages(
  row: PrivateRuntimeJournalRow,
  matchId: string,
  identity: string,
  checks: ReturnType<typeof validation>,
  onEvent: (e: PrivateRuntimeEvent) => void
) {
  const root = JSON.parse(row.snapshotJson);
  const segmented = root.version === 5;
  if (
    segmented &&
    (!row.readJournalPage ||
      root.matchId !== matchId ||
      root.identity !== identity ||
      Object.keys(root).length !== 6 ||
      !Number.isSafeInteger(root.pages) ||
      root.pages < 1 ||
      !Number.isSafeInteger(root.total) ||
      root.total < root.pages ||
      root.total >= row.revision ||
      !Array.isArray(root.events) ||
      root.events.length > PAGE_LIMIT)
  )
    throw new Error("Invalid private journal manifest");
  let tail: PrivateRuntimeEvent[];
  const maxOffset = row.revision - (segmented ? root.total : root.events?.length);
  if (!Number.isSafeInteger(maxOffset) || (root.version !== 1 && maxOffset < 1))
    throw new Error("Invalid native journal revision");
  function page(raw: string) {
    const data = readEnvelope(raw, matchId, identity);
    const clean = data.events.map((v) => consume(checks, v, data.version, maxOffset));
    if (data.version === 2 && !clean.some((e) => hasVersionedFacts(e.kind)))
      throw new Error("Empty native adjudication version");
    for (const e of clean) onEvent(e);
    return clean;
  }
  if (segmented) {
    for (let i = 0; i < root.pages; i++) {
      if (!page(row.readJournalPage!(i)).length) throw new Error("Empty private journal page");
    }
    tail = page(
      JSON.stringify({
        version: root.events.some((e: unknown) => record(e) && hasVersionedFacts(e.kind)) ? 2 : 1,
        matchId,
        identity,
        events: root.events,
      })
    );
    if (checks.count !== root.total) throw new Error("Private journal sequence missing");
  } else tail = page(row.snapshotJson);
  return { tail, pages: segmented ? root.pages : 0 };
}

/** Internal permission cursor, never a browser DTO. No runtime consistency/ownership writes. */
export interface CEECommittedCapturePermission {
  readonly userId: string;
  readonly assignmentGeneration: number;
  readonly writerGeneration: number;
  readonly revision: number;
}

/**
 * Read only the latest committed assignment on an already approved sealed actor's behalf.
 * The stored journal is validated with the normal parser, but native state is never replayed,
 * rehydrated, published, or claimed. The caller separately pins the runtime seed on actual load.
 */
export function readCommittedCapturePermission(
  matchId: string,
  row: PrivateRuntimeJournalRow | null,
  approved: Readonly<{ userId: string; selectionKey: string }>
): CEECommittedCapturePermission | null {
  if (
    !row ||
    !Number.isSafeInteger(row.generation) ||
    row.generation < 1 ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < row.generation
  )
    return null;
  try {
    const envelope: unknown = JSON.parse(row.snapshotJson);
    if (
      !record(envelope) ||
      (envelope.version !== 2 && envelope.version !== 5) ||
      envelope.matchId !== matchId ||
      typeof envelope.identity !== "string" ||
      !/^[a-f0-9]{64}$/u.test(envelope.identity)
    )
      return null;
    let assignment: PrivateRuntimeCaptureConfigEvent | undefined;
    restorePages(row, matchId, envelope.identity, validation(), (event) => {
      if (event.kind === "capture-config") assignment = event;
    });
    if (
      assignment?.kind !== "capture-config" ||
      assignment.userId !== approved.userId ||
      assignment.selectionKey !== approved.selectionKey ||
      assignment.assignmentGeneration < 1
    )
      return null;
    return Object.freeze({
      userId: approved.userId,
      assignmentGeneration: assignment.assignmentGeneration,
      writerGeneration: row.generation,
      revision: row.revision,
    });
  } catch {
    return null;
  }
}

/** Write-ahead transition journal for the fixed private runtime. A broken writer never answers. */
export class CEEPrivateMatchRuntimeJournal {
  private events: PrivateRuntimeEvent[] = [];
  private generation = 0;
  private readonly checks = validation();
  private pages = 0;
  private revision = 0;
  private broken = false;
  private observedWallClock = -1;

  constructor(
    private readonly options: PrivateRuntimeCheckpointOptions,
    private readonly matchId: string,
    private readonly identity: string,
    replay: (event: PrivateRuntimeEvent) => void,
    readClock?: () => number
  ) {
    if (matchId.startsWith("@cee:")) throw new TypeError("Reserved private runtime identifier");
    if (!opaque(options.rosterVersion)) throw new TypeError("A stable roster version is required");
    if (options.mode === "create") {
      if (readClock) this.assertClock(readClock());
      const result = options.store.initialize(matchId, this.encode([]));
      if (!result.ok) throw new Error("Native checkpoint already exists");
      this.generation = result.generation;
      this.revision = result.revision;
      return;
    }
    if (options.mode !== "restore") throw new TypeError("Unknown checkpoint mode");
    const old = options.store.read(matchId);
    if (!old) throw new Error("Native checkpoint missing");
    const { tail, pages } = restorePages(old, matchId, identity, this.checks, () => {});
    this.events = tail;
    this.pages = pages;
    if (readClock) this.assertClock(readClock());
    try {
      if (pages) restorePages(old, matchId, identity, validation(), replay);
      else for (const event of tail) replay(event);
    } catch {
      throw new Error("Invalid native checkpoint replay");
    }
    const result = options.store.rotate(matchId, {
      expectedGeneration: old.generation,
      expectedRevision: old.revision,
    });
    if (!result.ok || result.snapshotJson !== old.snapshotJson)
      throw new Error("Native checkpoint claim conflict");
    this.generation = result.generation;
    this.revision = result.revision;
  }
  private encode(events: PrivateRuntimeEvent[]) {
    const version = events.some(({ kind }) => hasVersionedFacts(kind)) ? 2 : 1;
    return JSON.stringify({ version, matchId: this.matchId, identity: this.identity, events });
  }
  get cursorGeneration(): number {
    return this.generation;
  }

  get cursorRevision(): number {
    return this.revision;
  }

  get lastEvent(): EventMarker | undefined {
    const latest = this.events.at(-1);
    return latest && { kind: latest.kind, roundId: latest.roundId, at: latest.at };
  }

  /** Fence a backwards trusted server clock before it can resurrect guesses or lengthen a timer. */
  assertClock(now: number): void {
    if (this.broken) throw new Error("Native checkpoint is unavailable");
    if (!epoch(now) || now < this.observedWallClock || now < (this.events.at(-1)?.at ?? -1)) {
      this.broken = true;
      throw new Error("Native checkpoint clock moved backwards");
    }
    this.observedWallClock = now;
  }

  invalidate() {
    this.broken = true;
  }

  assertCurrent() {
    if (this.broken) throw new Error("Native checkpoint is unavailable");
    try {
      const row = this.options.store.read(this.matchId);
      if (!row || row.generation !== this.generation || row.revision !== this.revision)
        throw new Error("Native checkpoint writer changed");
    } catch (error) {
      this.broken = true;
      throw error;
    }
  }
  append(event: PrivateRuntimeEvent) {
    try {
      if (this.broken) throw new Error("Native journal unavailable");
      if ("expectedRevision" in event && event.expectedRevision !== this.revision)
        throw new Error("Native adjudication cursor mismatch");
      const segmented = this.options.store.saveJournalPage !== undefined;
      if (!segmented && this.events.length >= MAX_EVENTS)
        throw new Error("Legacy store cannot segment native journal");
      const projected = projectLiveEvent(event);
      const accepted = consume(
        this.checks,
        projected,
        hasVersionedFacts(projected.kind) ? 2 : 1,
        this.revision + 1 - (this.checks.count + 1)
      );
      const seal =
        segmented &&
        (this.events.length >= PAGE_LIMIT ||
          (this.events.length > 0 && this.encode(this.events).length >= 2 * 1024 * 1024));
      const events = seal ? [accepted] : [...this.events, accepted];
      const pages = this.pages + (seal ? 1 : 0);
      const snapshotJson = pages
        ? JSON.stringify({
            version: 5,
            matchId: this.matchId,
            identity: this.identity,
            pages,
            total: this.checks.count,
            events,
          })
        : this.encode(events);
      const input = { generation: this.generation, expectedRevision: this.revision, snapshotJson };
      const result = seal
        ? this.options.store.saveJournalPage!(this.matchId, input, {
            index: this.pages,
            data: this.encode(this.events),
          })
        : this.options.store.save(this.matchId, input);
      if (!result.ok) throw new Error("Native checkpoint write conflict");
      this.pages = pages;
      this.generation = result.generation;
      this.revision = result.revision;
      this.events = events;
    } catch (error) {
      this.broken = true;
      throw error;
    }
  }
}
