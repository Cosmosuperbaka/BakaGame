import {
  ceePrivateMatchDrainHTTP,
  takeCEEPrivateMatchLease,
  type CEEPrivateMatchDrain,
} from "./CEEPrivateMatchDrain";
import { ceePrivateMatchAdjudicationRoutes } from "./CEEPrivateMatchAdjudication";
import { Elysia } from "elysia";

import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";
import type { CEEPrivateMatchLiveBroadcast } from "../../application/CEEPrivateMatchLiveBroadcast";
import type { CEEPrivateMatchRoom } from "../../application/CEEPrivateMatchRoom";
import type { CEEPrivateMatchPresenceOptions } from "../../application/CEEPrivateMatchSocketPresence";
import { projectCEEPrivateMatchSocketView } from "../../application/CEEPrivateMatchSocketView";
import type { CEEPrivateMatchRuntime } from "../../application/CEEPrivateMatchRuntime";
import { ceePrivateMatchRoutes } from "./CEEPrivateMatch";
import { ceePrivateMatchBroadcastRoutes } from "./CEEPrivateMatchBroadcast";
import { ceePrivateMatchBroadcastReleaseRoutes } from "./CEEPrivateMatchBroadcastRelease";
import { ceePrivateMatchCompetitionConfigRoutes } from "./CEEPrivateMatchCompetitionConfig";
import { ceePrivateMatchDuelRulesRoutes } from "./CEEPrivateMatchDuelRules";
import {
  ceePrivateMatchCaptureSocketRoutes,
  type VerifyAssignedCapture,
} from "./CEEPrivateMatchCaptureSocket";
import {
  ceePrivateMatchCaptureConfigRoutes,
  type CEEPrivateMatchCaptureCandidate,
} from "./CEEPrivateMatchCaptureConfig";
import { ceePrivateMatchSeriesPreflightRoutes } from "./CEEPrivateMatchSeriesPreflight";
import { ceePrivateMatchSocketRoutes } from "./CEEPrivateMatchSocket";

/** Explicit composition for an isolated native CEE deployment or loopback validation.
 * Not mounted by default in the site App router, and never in the ordinary room directory.
 */
export function createCEEPrivateMatchTransport(options: {
  readonly access: CEEPrivateMatchAccess;
  readonly entry: CEEPrivateMatchRoom;
  readonly trustedOrigin: string;
  readonly drain?: CEEPrivateMatchDrain;
  readonly seriesPreflight?: true;
  readonly presence?: true | CEEPrivateMatchPresenceOptions;
  readonly captureCandidates?: (matchId: string) => readonly CEEPrivateMatchCaptureCandidate[];
  readonly canReadApprovedCapture?: (
    headers: Headers,
    matchId: string
  ) => boolean | Promise<boolean>;
  readonly verifyAssignedCapture?: VerifyAssignedCapture;
  readonly findRuntime: (matchId: string) => CEEPrivateMatchRuntime | undefined;
  readonly findBroadcast: (matchId: string) => CEEPrivateMatchLiveBroadcast | undefined;
}) {
  const { access, entry, trustedOrigin, presence, findRuntime, findBroadcast } = options;
  const findSocketRuntime = (matchId: string) => {
    const runtime = findRuntime(matchId);
    if (!runtime) return undefined;
    return {
      ...(runtime.usesDurableAdjudication()
        ? {
            durableIdentity: runtime,
            isSearchEligible: (
              view: NonNullable<ReturnType<typeof projectCEEPrivateMatchSocketView>>
            ) =>
              view.role === "player" &&
              !view.pause &&
              (!view.qualifier ||
                (view.qualifier.ownStatus === "competing" && view.qualifier.phase !== "finished")),
          }
        : {}),
      ...(runtime.usesTimedRecovery()
        ? {
            timedClock: {
              identity: runtime,
              readWake: (onlineSeatIds: readonly string[]) => {
                const release = takeCEEPrivateMatchLease(options.drain);
                if (!release) return null;
                try {
                  const wake = runtime.readTimedRoundWake(onlineSeatIds);
                  return wake
                    ? { roundId: wake.roundId, at: wake.wakeAt, delayMs: wake.delayMs }
                    : null;
                } finally {
                  release();
                }
              },
              runWake: (roundId: string, at: number) => {
                const release = takeCEEPrivateMatchLease(options.drain);
                if (!release) return;
                try {
                  runtime.runTimedRoundWake(roundId, at);
                } finally {
                  release();
                }
              },
            },
          }
        : {}),
      enter: async (headers: Headers) =>
        projectCEEPrivateMatchSocketView(await runtime.enter(headers)),
      open: async (headers: Headers) =>
        projectCEEPrivateMatchSocketView(await runtime.open(headers)),
      guess: async (headers: Headers, roundId: string, characterId: number) =>
        projectCEEPrivateMatchSocketView(await runtime.guess(headers, roundId, characterId)),
      search: (headers: Headers, keyword: string) => runtime.search(headers, keyword),
      resume: async (headers: Headers) =>
        projectCEEPrivateMatchSocketView(await runtime.resume(headers)),
      observePlayerPresence: (seatId: string, online: boolean) =>
        runtime.observePlayerPresence(seatId, online),
    };
  };
  const canReadCapture =
    presence || options.canReadApprovedCapture
      ? async (headers: Headers, matchId: string) => {
          // A provisioned capture feed requires current role approval and assignment.
          // Neither check may open the gameplay runtime or claim its writer.
          if (options.canReadApprovedCapture) {
            if (!(await options.canReadApprovedCapture(headers, matchId))) return false;
            return !!(await options.verifyAssignedCapture?.(headers, matchId));
          }
          const userId = await access.readSiteUser(headers);
          return !!(userId && presence && findRuntime(matchId)?.canConnectCapture(userId));
        }
      : undefined;
  const findDurableAdjudication = (matchId: string) => {
    const runtime = findRuntime(matchId);
    return runtime?.usesDurableAdjudication() ? runtime : undefined;
  };
  const core = new Elysia()
    .use(ceePrivateMatchDrainHTTP(options.drain))
    .use(ceePrivateMatchRoutes(entry))
    .use(ceePrivateMatchAdjudicationRoutes(access, findDurableAdjudication, trustedOrigin))
    .use(ceePrivateMatchCompetitionConfigRoutes(access, findRuntime, trustedOrigin))
    .use(ceePrivateMatchDuelRulesRoutes(access, findRuntime, trustedOrigin))
    .use(
      ceePrivateMatchSocketRoutes(access, findSocketRuntime, trustedOrigin, presence, options.drain)
    )
    .use(
      ceePrivateMatchBroadcastRoutes(
        access,
        (id) => findBroadcast(id)?.read(id) ?? null,
        canReadCapture
      )
    )
    .use(
      ceePrivateMatchBroadcastReleaseRoutes(
        access,
        (headers, id, revision) => findBroadcast(id)?.release(headers, id, revision) ?? false,
        trustedOrigin,
        findDurableAdjudication
      )
    );
  const transport = options.seriesPreflight
    ? core.use(ceePrivateMatchSeriesPreflightRoutes(access, findRuntime, trustedOrigin))
    : core;
  return presence
    ? transport
        .use(
          ceePrivateMatchCaptureSocketRoutes(
            access,
            findRuntime,
            trustedOrigin,
            presence === true ? {} : presence,
            options.canReadApprovedCapture,
            options.verifyAssignedCapture,
            options.drain
          )
        )
        .use(
          ceePrivateMatchCaptureConfigRoutes(
            access,
            findRuntime,
            options.captureCandidates ?? (() => []),
            trustedOrigin
          )
        )
    : transport;
}
