import { matchRoutes } from "react-router";
import { describe, expect, it } from "vitest";
import {
  ceeTournamentPath,
  tournamentApplicationPath,
  validTournamentId,
} from "./CEETournamentEntry";
import { tournamentSiteRoutes } from "./CEETournamentSiteRoutes";

describe("original site tournament entry", () => {
  it.each([
    ceeTournamentPath,
    "/cee/tournament/new",
    "/cee/tournament/events/festival",
    "/private-tools/cee/matches/new",
    ...[
      "apply",
      "enrollment",
      "player",
      "organizer",
      "broadcast-view",
      "broadcast-preview",
      "capture-preview",
    ].map((page) => "/private-tools/cee/matches/match_1/" + page),
  ])("registers %s only on explicitly enabled clients", (path) => {
    expect(matchRoutes(tournamentSiteRoutes(false), path)).toBeNull();
    expect(matchRoutes(tournamentSiteRoutes(true), path)).not.toBeNull();
  });
  it("never treats an external URL or escaped path as a featured match", () => {
    for (const invalid of ["../m", "https://example.com", "m/x", "", null, "m".repeat(129)]) {
      expect(validTournamentId(invalid)).toBe(false);
    }
    expect(tournamentApplicationPath("match_1")).toBe("/private-tools/cee/matches/match_1/apply");
  });
});
