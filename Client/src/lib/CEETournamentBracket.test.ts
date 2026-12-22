import { describe, expect, it } from "vitest";
import { decodeBracketStage } from "./CEETournamentBracket";
const stage = {
  kind: "elimination",
  template: "doubleElimination",
  seeds: ["team-1", "team-2"],
  bestOf: 3,
  finalBestOf: 5,
  resetFinal: true,
  matches: [
    {
      id: "U1-0",
      group: "upper",
      round: 1,
      index: 0,
      bestOf: 3,
      status: "scheduled",
      teams: ["team-1", "team-2"],
      sources: [{ seed: 0 }, { seed: 1 }],
      matchId: "room-1",
    },
  ],
};
describe("tournament bracket boundary", () => {
  it("decodes the two seeds and room assigned to this account", () => {
    expect(decodeBracketStage(stage, stage.seeds, ["room-1"])).toMatchObject({
      matches: [{ matchId: "room-1", teams: stage.seeds }],
    });
  });
  it("rejects unassigned room links, unknown teams and malformed graph rows", () => {
    expect(decodeBracketStage(stage, stage.seeds, [])).toBeNull();
    expect(decodeBracketStage(stage, ["team-1"], ["room-1"])).toBeNull();
    expect(
      decodeBracketStage(
        { ...stage, matches: [{ ...stage.matches[0], sources: [{ seed: -1 }, { seed: 1 }] }] },
        stage.seeds,
        ["room-1"]
      )
    ).toBeNull();
  });
  it("keeps public bracket progress when the room identity was scoped out", () => {
    const publicMatch = { ...stage.matches[0]!, matchId: undefined };
    expect(
      decodeBracketStage({ ...stage, matches: [publicMatch] }, stage.seeds, [])?.matches[0]?.matchId
    ).toBeUndefined();
  });
});
