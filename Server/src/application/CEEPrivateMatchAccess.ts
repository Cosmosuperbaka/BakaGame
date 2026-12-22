import type { CEEMatchRoster, CEEMatchRosterGrant } from "../domain/CEEMatchRoster";
import type { AccountService } from "./AccountService";

export type CEEPrivateMatchAction = "view" | "play" | "officiate" | "manage";

type RosterResult = CEEMatchRoster | null | undefined;
type AccessResult<T> = { ok: false } | { ok: true; value: T };

function permits(grant: CEEMatchRosterGrant, action: CEEPrivateMatchAction): boolean {
  switch (action) {
    case "view":
      return true;
    case "play":
      return grant.role === "player";
    case "officiate":
      return grant.role === "owner" || grant.role === "referee";
    case "manage":
      return grant.role === "owner";
    default:
      return false;
  }
}

/** Each operation rechecks the site session and this match's roster, independently of room host. */
export class CEEPrivateMatchAccess {
  constructor(
    private readonly accounts: Pick<AccountService, "currentUserId">,
    private readonly findRoster: (matchId: string) => RosterResult | Promise<RosterResult>
  ) {}

  /** Identity only. It confers no roster permission (used by separately scoped capture). */
  readSiteUser(headers: Headers): Promise<string | null> {
    return this.accounts.currentUserId(headers);
  }

  /**
   * The callback is the boundary for opening a room or reading its private data. Never
   * hydrate those before checking the grant, and never cache a grant on a connection.
   * The callback must still enforce game-phase and action-specific room rules.
   */
  async withAccess<T>(
    headers: Headers,
    matchId: string,
    action: CEEPrivateMatchAction,
    run: (grant: CEEMatchRosterGrant, userId: string) => T | Promise<T>
  ): Promise<AccessResult<T>> {
    if (
      typeof matchId !== "string" ||
      !matchId ||
      matchId.length > 128 ||
      matchId !== matchId.trim()
    ) {
      return { ok: false };
    }
    const userId = await this.accounts.currentUserId(headers);
    if (!userId) return { ok: false };

    const roster = await this.findRoster(matchId);
    if (!roster || roster.matchId !== matchId) return { ok: false };
    const grant = roster.grant(userId);
    if (!grant || !permits(grant, action)) return { ok: false };
    return { ok: true, value: await run(grant, userId) };
  }
}
