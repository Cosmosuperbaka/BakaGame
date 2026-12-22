import { expect, it } from "vitest";
import { decodePrivateQualifierView } from "./CEEPrivateQualifierView";

it("keeps official read-only standings but discards raw IDs and premature winner labels", () => {
  expect(
    decodePrivateQualifierView({
      phase: "tiebreak",
      ownStatus: "waiting",
      activeEntrantIds: ["internal-id"],
      winner: "premature",
      standings: [{ label: "选手 A", score: 9, eligible: false, entrantId: "internal" }],
    })
  ).toEqual({
    phase: "tiebreak",
    ownStatus: "waiting",
    standings: [{ label: "选手 A", score: 9, eligible: false }],
  });
});

it("only displays finished winners and rejects malformed standings", () => {
  expect(
    decodePrivateQualifierView({
      phase: "finished",
      winner: "队伍 A",
      standings: [{ label: "队伍 A", score: 6, eligible: true }],
    })?.winner
  ).toBe("队伍 A");
  expect(
    decodePrivateQualifierView({
      phase: "qualifier",
      standings: [{ label: "A", score: -1, eligible: false }],
    })
  ).toBeUndefined();
});
