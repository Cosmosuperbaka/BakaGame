import type { AccountDependencies } from "./routes/Account";
import { createCEEProvisionedMatchTransport } from "./routes/CEEProvisionedMatchTransport";
import { CEEPrivateMatchProvisionService } from "../application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../application/CEEPrivateMatchProvisionRegistry";

type RegistryOptions = ConstructorParameters<typeof CEEPrivateMatchProvisionRegistry>[0];
type ProvisionOptions = ConstructorParameters<typeof CEEPrivateMatchProvisionService>[0];

/** Explicit, trusted site configuration. No browser payload or environment default can enable it. */
export interface PrivateTournamentSiteOptions
  extends
    Pick<RegistryOptions, "checkpointStore" | "configure" | "broadcast">,
    Pick<ProvisionOptions, "store" | "mayCreate" | "now"> {
  /** Close only the two dedicated private tournament databases after outstanding work drains. */
  readonly dispose: () => void | Promise<void>;
}

export function createPrivateTournamentSite(
  account: AccountDependencies,
  clientUrl: string,
  options: PrivateTournamentSiteOptions
) {
  if (!options.store.events) throw new Error("Private tournament event directory is required");
  const trustedOrigin = new URL(clientUrl).origin;
  const provision = new CEEPrivateMatchProvisionService({
    accounts: {
      async currentUserId(headers) {
        try {
          await account.ready;
          return await account.service.currentUserId(headers);
        } catch {
          return null;
        }
      },
    },
    store: options.store,
    mayCreate: options.mayCreate,
    now: options.now,
  });
  const registry = new CEEPrivateMatchProvisionRegistry({
    provision,
    checkpointStore: options.checkpointStore,
    configure: options.configure,
    broadcast: options.broadcast,
  });
  const drain = createTournamentDrain();
  const transport = createCEEProvisionedMatchTransport(provision, {
    trustedOrigin,
    drain,
    seriesPreflight: true,
    presence: true,
    eventDirectory: true,
    findRuntime: registry.findRuntime,
    findBroadcast: registry.findBroadcast,
    verifyAssignedCapture: registry.verifyAssignedCapture,
  });
  let disposal: Promise<void> | undefined;
  return {
    transport,
    dispose: () => (disposal ??= drain.stop().then(() => options.dispose())),
  };
}

/** A process-local admission barrier; no public drain or reopen route. */
function createTournamentDrain() {
  let accepting = true;
  let active = 0;
  let finish: (() => void) | undefined;
  let stopped: Promise<void> | undefined;
  return {
    tryAcquire(): (() => void) | null {
      if (!accepting) return null;
      active++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
        if (active === 0) finish?.();
      };
    },
    stop(): Promise<void> {
      if (stopped) return stopped;
      accepting = false;
      stopped =
        active === 0
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              finish = resolve;
            });
      return stopped;
    },
  };
}
