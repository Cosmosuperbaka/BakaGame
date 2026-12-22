/** Internal account grants for one competition. Never include the roster in a room snapshot. */
export interface CEEMatchRosterManifest {
  readonly matchId: string;
  readonly ownerUserId: string;
  readonly refereeUserIds: readonly string[];
  readonly entrants: readonly {
    readonly userId: string;
    readonly seatId: string;
    readonly teamId?: string;
  }[];
}

export type CEEMatchRosterGrant =
  | Readonly<{ role: "owner" }>
  | Readonly<{ role: "referee" }>
  | Readonly<{ role: "player"; seatId: string; teamId?: string }>;

export interface CEEMatchRoster {
  readonly matchId: string;
  /** The caller supplies only the user ID resolved by the site's authenticated session. */
  readonly grant: (userId: string | null | undefined) => CEEMatchRosterGrant | undefined;
}

function requireId(value: string): void {
  // IDs are opaque and compared exactly, never case-folded or inferred from a nickname.
  if (typeof value !== "string" || !value || value !== value.trim()) {
    throw new Error("Invalid match roster identifier");
  }
}

/** Build a match-scoped, immutable lookup; fail closed on any ambiguous role or seat. */
export function createCEEMatchRoster(input: CEEMatchRosterManifest): CEEMatchRoster {
  requireId(input.matchId);
  if (!Array.isArray(input.refereeUserIds) || !Array.isArray(input.entrants)) {
    throw new Error("Invalid match roster lists");
  }
  const grants = new Map<string, CEEMatchRosterGrant>();
  const seats = new Set<string>();
  const assign = (userId: string, grant: CEEMatchRosterGrant) => {
    requireId(userId);
    if (grants.has(userId)) throw new Error("Duplicate match roster account");
    grants.set(userId, Object.freeze(grant));
  };
  assign(input.ownerUserId, { role: "owner" });
  for (const userId of input.refereeUserIds) assign(userId, { role: "referee" });
  for (const { userId, seatId, teamId } of input.entrants) {
    requireId(seatId);
    if (seats.has(seatId)) throw new Error("Duplicate match roster seat");
    seats.add(seatId);
    if (teamId !== undefined) requireId(teamId);
    assign(
      userId,
      teamId === undefined ? { role: "player", seatId } : { role: "player", seatId, teamId }
    );
  }
  return Object.freeze({
    matchId: input.matchId,
    grant: (userId: string | null | undefined) =>
      typeof userId === "string" ? grants.get(userId) : undefined,
  });
}

export function readCEEMatchRosterGrant(
  roster: CEEMatchRoster,
  userId: string | null | undefined
): CEEMatchRosterGrant | undefined {
  return roster.grant(userId);
}
