import type { CEEMatchRosterGrant } from "../domain/CEEMatchRoster";
import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";

/** Safe projection of a private schedule, not a CEERoom or its join/resume token. */
export interface CEEPrivateMatchScheduleView {
  readonly matchId: string;
  readonly roomId: string;
  readonly phase: "before" | "open" | "draining" | "archive";
}

export type CEEPrivateMatchEntry = CEEPrivateMatchScheduleView & CEEMatchRosterGrant;

/**
 * Read-only entry for a pre-provisioned fixed room. No live-room creation, public join,
 * host transfer, spectator subscription, or reusable authority is issued here.
 * A subsequent command must check its own session, roster and lifecycle again.
 */
export class CEEPrivateMatchRoom {
  constructor(
    private readonly access: Pick<CEEPrivateMatchAccess, "withAccess">,
    private readonly readSchedule: (
      matchId: string
    ) => CEEPrivateMatchScheduleView | null | Promise<CEEPrivateMatchScheduleView | null>
  ) {}

  async enter(headers: Headers, matchId: string): Promise<CEEPrivateMatchEntry | null> {
    const result = await this.access.withAccess(headers, matchId, "view", async (grant) => {
      const schedule = await this.readSchedule(matchId);
      if (!schedule || schedule.matchId !== matchId) return null;
      // Project explicitly: persisted schedules can contain private question and BP data.
      const { roomId, phase } = schedule;
      if (grant.role !== "player") return { matchId, roomId, phase, role: grant.role };
      return {
        matchId,
        roomId,
        phase,
        role: grant.role,
        seatId: grant.seatId,
        ...(grant.teamId === undefined ? {} : { teamId: grant.teamId }),
      };
    });
    return result.ok ? result.value : null;
  }
}
