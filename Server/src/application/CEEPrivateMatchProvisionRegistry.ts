import type { CEEPublicGuessNameIndex } from "./CEEPrivateMatchBroadcastNames";
import type { CEEMatchBroadcastFeedbackKey } from "../shared/CEEMatchBroadcast";
import { CEEPrivateMatchLiveBroadcast } from "./CEEPrivateMatchLiveBroadcast";
import type {
  CEEPrivateMatchProvisionService,
  ProvisionedRuntimeOptions,
} from "./CEEPrivateMatchProvisionService";
import type { CEEPrivateMatchRuntime } from "./CEEPrivateMatchRuntime";
import {
  readCommittedCapturePermission,
  type CEECommittedCapturePermission,
  type PrivateRuntimeJournalStore,
} from "./CEEPrivateMatchRuntimeJournal";

interface ReadoutPolicy {
  readonly now?: () => number;
  readonly approvedDuelTeamLabels?: ReadonlyMap<string, string>;
  readonly publicFeedback?: readonly CEEMatchBroadcastFeedbackKey[];
  readonly publicGuessNames?: CEEPublicGuessNameIndex;
  readonly publishAcceptedGuesses?: boolean;
}
interface LiveServices {
  readonly runtime: CEEPrivateMatchRuntime;
  readonly broadcast?: CEEPrivateMatchLiveBroadcast;
}
interface RegistryOptions {
  readonly provision: CEEPrivateMatchProvisionService;
  /** Dedicated gameplay store, never the provision database or the ordinary room snapshot store. */
  readonly checkpointStore: PrivateRuntimeJournalStore;
  /** Trusted static deployment configuration, not owner/browser JSON. */
  readonly configure: (
    matchId: string
  ) => Omit<ProvisionedRuntimeOptions, "checkpoint"> | undefined;
  readonly broadcast?: (matchId: string) => ReadoutPolicy | undefined;
}

/**
 * Opt-in composition seam only. Call through a private authenticated transport.
 * There is no public directory, production default, or browser-accessible restart operation.
 */
export class CEEPrivateMatchProvisionRegistry {
  private readonly live = new Map<string, LiveServices>();

  constructor(private readonly options: RegistryOptions) {}

  private open(matchId: string, reload: boolean): LiveServices | undefined {
    const cached = this.live.get(matchId);
    if (cached && !reload) return cached;
    if (!this.options.provision.isSealedForRuntime(matchId)) return undefined;
    const config = this.options.configure(matchId);
    if (!config) return undefined;
    const persisted = this.options.checkpointStore.read(matchId);
    if (reload && !persisted) return undefined;
    const policy = this.options.broadcast?.(matchId);
    const teamNames = this.options.provision.approvedTeamLabels(matchId);
    const labels = policy ? this.options.provision.approvedSeatLabels(matchId) : undefined;
    const runtime = this.options.provision.createRuntime(matchId, {
      ...config,
      ...(teamNames.size ? { approvedTeamLabels: teamNames } : {}),
      checkpoint: { store: this.options.checkpointStore, mode: persisted ? "restore" : "create" },
    });
    if (!runtime) return undefined;
    const broadcast = policy
      ? new CEEPrivateMatchLiveBroadcast({
          ...policy,
          ...(teamNames.size ? { approvedDuelTeamLabels: teamNames } : {}),
          matchId,
          runtime,
          access: this.options.provision.access,
          approvedLabelsByPlayerId: labels!,
          approvedTeamBySeat: this.options.provision.approvedSeatTeamLabels(matchId),
        })
      : undefined;
    const next = { runtime, broadcast };
    // Publish both views only after the durable runtime initialized or claimed its own writer.
    this.live.set(matchId, next);
    return next;
  }

  readonly findRuntime = (matchId: string) => this.open(matchId, false)?.runtime;

  readonly findBroadcast = (matchId: string) =>
    this.options.broadcast ? this.open(matchId, false)?.broadcast : undefined;

  /** Guard for the dedicated producer socket; do not use findRuntime as a permission test. */
  readonly verifyAssignedCapture = async (
    headers: Headers,
    matchId: string
  ): Promise<CEECommittedCapturePermission | null> => {
    try {
      const approved = await this.options.provision.approvedCaptureForProduction(headers, matchId);
      if (!approved) return null;
      return readCommittedCapturePermission(
        matchId,
        this.options.checkpointStore.read(matchId),
        approved
      );
    } catch {
      return null;
    }
  };

  /** Trusted lifecycle harness or managed process handoff only; never mount a browser route. */
  reload(matchId: string): boolean {
    return this.open(matchId, true) !== undefined;
  }
}
