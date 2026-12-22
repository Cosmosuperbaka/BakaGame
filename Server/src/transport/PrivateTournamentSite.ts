import { Elysia } from "elysia";
import type { AccountDependencies } from "./routes/Account";
import { CEEPrivateMatchProvisionService } from "../application/CEEPrivateMatchProvisionService";
import { ceeOrganizerMatchRoutes } from "./routes/CEEOrganizerMatch";
import { ceePrivateMatchRoutes } from "./routes/CEEPrivateMatch";

type ProvisionOptions = ConstructorParameters<typeof CEEPrivateMatchProvisionService>[0];

/** Explicit trusted composition, never enabled by a browser payload. */
export interface PrivateTournamentSiteOptions extends Pick<
  ProvisionOptions,
  "store" | "mayCreate" | "now"
> {
  readonly dispose: () => void | Promise<void>;
}

export function createPrivateTournamentSite(
  account: AccountDependencies,
  clientUrl: string,
  options: PrivateTournamentSiteOptions
) {
  const trustedOrigin = new URL(clientUrl.split(",")[0]!.trim()).origin;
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
  const transport = new Elysia({ name: "cee-private-tournament-enrollment" })
    .use(ceeOrganizerMatchRoutes(provision.access, provision, trustedOrigin))
    .use(ceePrivateMatchRoutes(provision.entry));
  return { transport, dispose: options.dispose };
}
