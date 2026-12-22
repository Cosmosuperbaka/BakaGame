import type { CEEPublicGuessNameIndex } from "./CEEPrivateMatchBroadcastNames";
import { getCEEDuelScore } from "../domain/CEEMatchDuel";
import { getCEEMatchLifecycleView } from "../domain/CEEMatchLifecycle";
import type {
  CEEMatchBroadcastFeedbackKey,
  CEEMatchBroadcastScore,
  CEEMatchBroadcastSnapshot,
} from "../shared/CEEMatchBroadcast";
import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";
import {
  advanceCEEMatchBroadcast,
  captureCEEMatchBroadcastSettlement,
} from "./CEEPrivateMatchBroadcastProjection";
import { readCEEPrivateMatchNativeClosure } from "./CEEPrivateMatchNativeClosure";
import type { CEEPrivateMatchRuntime } from "./CEEPrivateMatchRuntime";

interface BroadcastOptions {
  readonly matchId: string;
  readonly runtime: Pick<CEEPrivateMatchRuntime, "broadcastSource">;
  readonly access: Pick<CEEPrivateMatchAccess, "withAccess">;
  readonly publicGuessNames?: CEEPublicGuessNameIndex;
  readonly approvedTeamBySeat?: ReadonlyMap<string, string>;
  readonly approvedLabelsByPlayerId: ReadonlyMap<string, string>;
  readonly publicFeedback?: readonly CEEMatchBroadcastFeedbackKey[];
  readonly publishAcceptedGuesses?: boolean;
  /** Separately approved display labels; never expose raw team IDs. */
  readonly approvedDuelTeamLabels?: ReadonlyMap<string, string>;
  readonly now?: () => number;
  /** Optional generation baseline, supplied by the caller; no match data is persisted here. */
  readonly initialRevision?: number;
}

const phaseOrdinal = { before: 0, open: 1, draining: 2, archive: 3 } as const;

const DURABLE_GENERATION_STRIDE = 1_000_000;

/** A new writer's first read is newer even after ephemeral in-process presence revisions reset. */
function readoutRevision(
  previous: number,
  nativeRevision: number,
  phase: keyof typeof phaseOrdinal,
  durableGeneration: number | null,
  initialRevision: number
): number {
  const local = nativeRevision * 4 + phaseOrdinal[phase] + 1;
  if (
    durableGeneration !== null &&
    (!Number.isSafeInteger(durableGeneration) ||
      durableGeneration < 1 ||
      !Number.isSafeInteger(local) ||
      local < 1 ||
      local >= DURABLE_GENERATION_STRIDE)
  ) {
    throw new RangeError("Invalid durable broadcast generation");
  }
  const candidate =
    durableGeneration === null
      ? previous + 1
      : initialRevision + (durableGeneration - 1) * DURABLE_GENERATION_STRIDE + local;
  if (!Number.isSafeInteger(candidate) || candidate < 1) {
    throw new RangeError("Invalid broadcast revision");
  }
  return candidate;
}
function hidePublication(snapshot: CEEMatchBroadcastSnapshot): CEEMatchBroadcastSnapshot {
  if (!snapshot.releasedQuestion && snapshot.revealableQuestionNumber === undefined)
    return snapshot;
  const { releasedQuestion: _answer, revealableQuestionNumber: _ready, ...visible } = snapshot;
  return Object.freeze(visible);
}
function sampleDuelClock(
  stable: CEEMatchBroadcastSnapshot | undefined,
  source: ReturnType<BroadcastOptions["runtime"]["broadcastSource"]>,
  phase: keyof typeof phaseOrdinal,
  now: number
): CEEMatchBroadcastSnapshot | null {
  const { room, lifecycle } = source;
  if (
    !stable?.duelBoard ||
    !source.duel ||
    !lifecycle.active ||
    room.phase !== "guessing" ||
    !room.round ||
    room.round.id !== lifecycle.active.id ||
    !(phase === "open" || phase === "draining")
  )
    return stable ?? null;
  // Response-only sample: wall time must never increment the publication/action revision.
  const p = source.pause;
  const units = [...room.round.units.values()].filter((u) => !u.ended && !u.completed);
  const deadlines = new Set(units.map((u) => u.deadlineAt));
  const at =
    p?.state === "resuming" ? p.resumeAt : !p && deadlines.size === 1 ? units[0]?.deadlineAt : null;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= now) return stable;
  return {
    ...stable,
    duelBoard: {
      ...stable.duelBoard,
      clock: {
        kind: p ? "resuming" : "active",
        deadlineAt: at,
        serverNow: now,
        roundNumber: room.roundNumber,
      },
    },
  };
}

/** Private, pull-based readout using a same-turn snapshot of the isolated native runtime. */
export class CEEPrivateMatchLiveBroadcast {
  private snapshot?: CEEMatchBroadcastSnapshot;
  private lastTransitionAt = -1;
  private lastNativeRevision = -1;
  private lastSettledCount = 0;
  private readonly initialRevision: number;
  private readonly approvedLabels: ReadonlyMap<string, string>;
  private readonly approvedTeamLabels: ReadonlyMap<string, string>;
  private readonly publicFeedback: readonly CEEMatchBroadcastFeedbackKey[];

  constructor(private readonly options: BroadcastOptions) {
    this.initialRevision = options.initialRevision ?? 0;
    if (!Number.isSafeInteger(this.initialRevision) || this.initialRevision < 0) {
      throw new RangeError("Invalid broadcast generation");
    }
    this.approvedLabels = new Map(options.approvedLabelsByPlayerId);
    this.approvedTeamLabels = new Map(options.approvedDuelTeamLabels);
    this.publicFeedback = [...(options.publicFeedback ?? [])];
  }

  /** Internal reader. The readout route must first authenticate and authorize the organizer. */
  read(matchId: string): CEEMatchBroadcastSnapshot | null {
    return matchId === this.options.matchId ? this.refresh(false) : null;
  }

  /** Explicit, revision-pinned answer publication. It never opens or alters gameplay. */
  async release(headers: Headers, matchId: string, expectedRevision: number): Promise<boolean> {
    if (
      matchId !== this.options.matchId ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 1
    ) {
      return false;
    }
    const result = await this.options.access.withAccess(headers, matchId, "manage", (grant) => {
      if (grant.role !== "owner") return false;
      const source = this.options.runtime.broadcastSource();
      if (source.durable) return false; // Durable publication requires an official operation receipt.
      const current = this.refresh(false, source);
      if (current?.revision !== expectedRevision) return false;
      return this.refresh(true, source)?.releasedQuestion !== undefined;
    });
    return result.ok && result.value;
  }

  private refresh(
    release: boolean,
    source = this.options.runtime.broadcastSource()
  ): CEEMatchBroadcastSnapshot | null {
    const { room, lifecycle, revision } = source;
    const durable = source.durable === true;
    const lastTransitionAt = lifecycle.lastTransitionAt ?? -1;
    if (
      lifecycle.matchId !== this.options.matchId ||
      lifecycle.roomId !== room.id ||
      !Number.isSafeInteger(revision) ||
      revision < this.lastNativeRevision ||
      lastTransitionAt < this.lastTransitionAt ||
      lifecycle.settledQuestions < this.lastSettledCount
    ) {
      return null;
    }

    const committedScores = this.getCommittedScores(source);
    const now = (this.options.now ?? Date.now)();
    const phase = getCEEMatchLifecycleView(lifecycle, now).phase;
    const roundId = room.round?.id;
    // This internal marker is set only by an acknowledged journal commit or validated replay.
    const committedReveal = durable && !!roundId && source.authorizedReveal?.roundId === roundId;
    const settlement =
      (!durable || committedReveal) &&
      (phase === "open" || phase === "draining") &&
      !lifecycle.active &&
      roundId &&
      readCEEPrivateMatchNativeClosure(room, lifecycle.roomId, roundId)
        ? captureCEEMatchBroadcastSettlement(room, lifecycle, committedScores ?? [])
        : undefined;
    if (release && !settlement) return null;

    const currentRevision = this.snapshot?.revision ?? this.initialRevision;
    const projected = advanceCEEMatchBroadcast(this.snapshot, {
      lifecycle,
      now,
      revision: readoutRevision(
        currentRevision,
        revision,
        phase,
        // Untimed durable replay has no volatile clock state and retains its original numbering.
        durable ? (source.durableGeneration ?? 1) : null,
        this.initialRevision
      ),
      settlement,
      committedScores,
      duelSeries: source.duelSeries,
      duelBoard:
        source.duelBP && source.duelTeams && committedScores?.length === 2
          ? {
              sides: source.duelBP.sides.map((bp, i) => ({
                side: i as 0 | 1,
                label: committedScores[i]!.label,
                bpCount: bp.count,
                bpLabels: bp.names,
                bpRecent: bp.recent,
              })),
            }
          : undefined,
      pause: source.pause,
      release: release || (committedReveal && settlement) ? true : undefined,
      live: this.options.publishAcceptedGuesses
        ? {
            room,
            franchiseComparison: source.franchiseComparison,
            approvedLabelsByPlayerId: this.approvedLabels,
            publicSideForSeat: source.duelSideForSeat,
            approvedTeamBySeat: source.individual ? undefined : this.options.approvedTeamBySeat,
            publicGuessNames: this.options.publicGuessNames,
            publicFeedback:
              source.tournamentClues ?? this.publicFeedback.filter((k) => k !== "latestYear"),
            measuredCluesOnly: source.tournamentClues !== undefined,
            // The native adapter sources only guesses formally accepted by this pinned round.
            isPublished: () => true,
          }
        : undefined,
    });

    // Never let a cached label survive invalid/missing persisted authority in durable mode.
    const next =
      durable && !(committedReveal && settlement) ? hidePublication(projected) : projected;
    const unchanged =
      this.snapshot &&
      revision === this.lastNativeRevision &&
      JSON.stringify(this.snapshot) === JSON.stringify({ ...next, revision: currentRevision });
    if (!unchanged) this.snapshot = next;
    this.lastTransitionAt = lastTransitionAt;
    this.lastNativeRevision = revision;
    this.lastSettledCount = lifecycle.settledQuestions;
    return sampleDuelClock(this.snapshot, source, phase, now);
  }

  private getCommittedScores({
    duel,
    duelTeams,
    settledPriorGames,
    qualifier,
    lifecycle,
  }: ReturnType<CEEPrivateMatchRuntime["broadcastSource"]>):
    readonly CEEMatchBroadcastScore[] | undefined {
    if (qualifier) {
      return qualifier.standings.map(({ label, score, eligible }) => ({
        label,
        score,
        matchPoint: eligible && qualifier.phase !== "finished",
      }));
    }
    if (!duel || !duelTeams) return undefined;
    if (duel.questionsSettled + (settledPriorGames ?? 0) !== lifecycle.settledQuestions) {
      throw new Error("Committed duel and lifecycle disagree");
    }
    const scores = getCEEDuelScore(duel);
    return duelTeams.map((team, index) => ({
      label: this.approvedTeamLabels.get(team) ?? (index === 0 ? "队伍 A" : "队伍 B"),
      score: scores[index],
      matchPoint: duel.phase === "regulation" && duel.regulation[index] >= duel.rules.matchPoint,
    }));
  }
}
