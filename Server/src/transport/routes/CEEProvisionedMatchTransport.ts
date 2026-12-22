import type { CEEPrivateMatchProvisionService } from "../../application/CEEPrivateMatchProvisionService";
import { ceeOrganizerMatchRoutes } from "./CEEOrganizerMatch";
import { createCEEPrivateMatchTransport } from "./CEEPrivateMatchTransport";

type PrivateTransportOptions = Parameters<typeof createCEEPrivateMatchTransport>[0];

/** Explicit mount for a provisioned competition app. Its provision service must use
 * the site's account authority; this plugin neither logs users in nor creates sessions.
 * Ordinary and ranked app composition do not import this module.
 */
export function createCEEProvisionedMatchTransport(
  provision: CEEPrivateMatchProvisionService,
  options: Omit<
    PrivateTransportOptions,
    "access" | "entry" | "captureCandidates" | "canReadApprovedCapture"
  >
) {
  const verifyAssignedCapture = options.verifyAssignedCapture ?? (async () => null);
  return createCEEPrivateMatchTransport({
    ...options,
    access: provision.access,
    entry: provision.entry,
    captureCandidates: (id) => provision.captureCandidates(id),
    canReadApprovedCapture: (headers, id) => provision.canReadApprovedCapture(headers, id),
    verifyAssignedCapture,
  }).use(
    ceeOrganizerMatchRoutes(provision.access, provision, options.trustedOrigin, async (headers, id) =>
      (await provision.canReadApprovedCapture(headers, id)) &&
      !!(await verifyAssignedCapture(headers, id))
    )
  );
}
