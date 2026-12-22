import { expect, test } from "bun:test";
import {
  createCEEMatchFinals,
  createCEEMatchCompetition,
  resolveCEEMatchQualifier,
  settleCEEMatchFinalsQuestion,
  settleCEEMatchCompetitionQuestion,
  type CEEMatchCompetitionHit,
} from "../src/domain/CEEMatchQualifier";

const field = [
  { entrantId: "p3", score: 5 },
  { entrantId: "p5", score: 1 },
  { entrantId: "p2", score: 8 },
  { entrantId: "p4", score: 5 },
  { entrantId: "p1", score: 10 },
];

test("rounds an odd field up, requiring a tiebreak only across the cutoff", () => {
  expect(resolveCEEMatchQualifier(field)).toEqual({
    status: "tiebreak",
    advancing: ["p1", "p2"],
    tied: ["p3", "p4"],
    remainingSlots: 1,
  });
  expect(resolveCEEMatchQualifier(field, 3, ["p4", "p3"])).toEqual({
    status: "qualified",
    advancing: ["p1", "p2", "p4"],
  });
  expect(resolveCEEMatchQualifier(field, 4)).toEqual({
    status: "qualified",
    advancing: ["p1", "p2", "p3", "p4"],
  });
});

test("rejects invalid field sizes, duplicate identities, and incomplete tiebreak results", () => {
  expect(() => resolveCEEMatchQualifier(field, 6)).toThrow();
  expect(() => resolveCEEMatchQualifier([...field, field[0]])).toThrow();
  expect(() => resolveCEEMatchQualifier(field, 3, ["p4"])).toThrow();
  expect(() => resolveCEEMatchQualifier(field, 3, ["p4", "p5"])).toThrow();
});

test("a hit earning match point unlocks only the next question and simultaneous eligible hits continue", () => {
  const start = createCEEMatchFinals(["team-a", "team-b", "team-c"], 3);
  const afterFirst = settleCEEMatchFinalsQuestion(start, {
    number: 1,
    points: [
      { entrantId: "team-a", score: 3 },
      { entrantId: "team-b", score: 3 },
    ],
    exactHits: ["team-a", "team-b"],
  });
  expect(afterFirst.champion).toBeUndefined();
  expect(start.standings.every(({ championshipEligible }) => !championshipEligible)).toBe(true);
  expect(
    afterFirst.standings.filter(({ championshipEligible }) => championshipEligible)
  ).toHaveLength(2);

  const result = settleCEEMatchFinalsQuestion(afterFirst, {
    number: 2,
    points: [{ entrantId: "team-c", score: 3 }],
    exactHits: ["team-c", "team-b", "team-a"],
  });
  expect(result.champion).toBeUndefined();
  const champion = settleCEEMatchFinalsQuestion(result, {
    number: 3,
    points: [],
    exactHits: ["team-b"],
  });
  expect(champion.champion).toBe("team-b");
  expect(() =>
    settleCEEMatchFinalsQuestion(champion, { number: 4, points: [], exactHits: [] })
  ).toThrow();
});

test("series points can qualify but cannot win, and repeated settlements cannot add points", () => {
  const start = createCEEMatchFinals(["p1", "p2"], 3);
  const first = {
    number: 1,
    points: [{ entrantId: "p1", score: 3 }],
    exactHits: [],
  };
  const afterFirst = settleCEEMatchFinalsQuestion(start, first);
  expect(afterFirst.standings[0].championshipEligible).toBe(true);
  expect(afterFirst.champion).toBeUndefined();
  expect(() => settleCEEMatchFinalsQuestion(afterFirst, first)).toThrow();
  expect(() =>
    settleCEEMatchFinalsQuestion(afterFirst, { number: 2, points: [], exactHits: ["outsider"] })
  ).toThrow();
  const afterSecond = settleCEEMatchFinalsQuestion(afterFirst, {
    number: 2,
    points: [{ entrantId: "p1", score: 1 }],
    exactHits: [],
  });
  expect(afterSecond.champion).toBeUndefined();
});

function hit(entrantId: string, kind: CEEMatchCompetitionHit["hit"]): CEEMatchCompetitionHit {
  return { entrantId, hit: kind };
}

test("fixed qualifier count, odd half rounds up, and exact count breaks equal score", () => {
  const start = createCEEMatchCompetition(["a", "b", "c", "d", "e"], {
    qualifierQuestions: 2,
    seriesPoints: 1,
    exactPoints: 1,
  });
  const first = settleCEEMatchCompetitionQuestion(start, 1, [hit("a", "exact")]);
  expect(first.state.phase).toBe("qualifier");
  expect(first.resetBP).toBe(false);
  expect(first.state.standings[0]?.score).toBe(1);
  expect(start.standings[0]?.score).toBe(0);
  const second = settleCEEMatchCompetitionQuestion(first.state, 2, [
    hit("b", "series"),
    hit("c", "exact"),
    hit("d", "series"),
  ]);
  expect(second.state.phase).toBe("tiebreak");
  expect(second.state.advancedEntrantIds).toEqual(["a", "c"]);
  expect(second.state.activeEntrantIds).toEqual(["b", "d"]);
  expect(second.state.nextStageSlots).toBe(1);
  expect(second.state.qualifierQuestionsSettled).toBe(2);
  expect(second.state.tiebreakQuestionsSettled).toBe(0);
});

test("extra rounds only score the boundary pool, narrow unresolved slots, and reset finals totals", () => {
  const start = createCEEMatchCompetition(["p1", "p2", "p3", "p4", "p5"], {
    qualifierQuestions: 1,
  });
  const boundary = settleCEEMatchCompetitionQuestion(start, 1, [
    hit("p1", "exact"),
    hit("p2", "series"),
    hit("p3", "series"),
    hit("p4", "series"),
  ]).state;
  expect(boundary.activeEntrantIds).toEqual(["p2", "p3", "p4"]);
  expect(() => settleCEEMatchCompetitionQuestion(boundary, 2, [hit("p1", "exact")])).toThrow();
  const narrowed = settleCEEMatchCompetitionQuestion(boundary, 2, [hit("p2", "exact")]);
  expect(narrowed.resetBP).toBe(false);
  expect(narrowed.state.activeEntrantIds).toEqual(["p3", "p4"]);
  expect(narrowed.state.advancedEntrantIds).toEqual(["p1", "p2"]);
  const tiedAgain = settleCEEMatchCompetitionQuestion(narrowed.state, 3, []);
  expect(tiedAgain.state.phase).toBe("tiebreak");
  const finals = settleCEEMatchCompetitionQuestion(tiedAgain.state, 4, [hit("p4", "series")]);
  expect(finals.resetBP).toBe(true);
  expect(finals.state.phase).toBe("finals");
  expect(finals.state.tiebreakQuestionsSettled).toBe(3);
  expect(finals.state.activeEntrantIds).toEqual(["p1", "p2", "p4"]);
  expect(finals.state.standings.map(({ score, exactHits }) => [score, exactHits])).toEqual([
    [0, 0],
    [0, 0],
    [0, 0],
  ]);
});

test("finals match point is effective next question, simultaneous eligible exact hits do not decide", () => {
  const start = createCEEMatchCompetition(["a", "b", "c"], {
    qualifierQuestions: 1,
    matchPoint: 3,
  });
  const finalists = settleCEEMatchCompetitionQuestion(start, 1, [
    hit("a", "exact"),
    hit("b", "exact"),
  ]).state;
  const qualified = settleCEEMatchCompetitionQuestion(finalists, 2, [
    hit("a", "exact"),
    hit("b", "exact"),
  ]);
  expect(qualified.state.winner).toBeNull();
  expect(
    qualified.state.standings.every(({ championshipEligible }) => championshipEligible)
  ).toBeTruthy();
  const simultaneous = settleCEEMatchCompetitionQuestion(qualified.state, 3, [
    hit("b", "exact"),
    hit("a", "exact"),
  ]);
  expect(simultaneous.state.winner).toBeNull();
  expect(simultaneous.resetBP).toBe(false);
  const result = settleCEEMatchCompetitionQuestion(simultaneous.state, 4, [
    hit("a", "series"),
    hit("b", "exact"),
  ]);
  expect(result.state.winner).toBe("b");
  expect(result.state.phase).toBe("finished");
  expect(result.state.activeEntrantIds).toEqual([]);
  expect(() => settleCEEMatchCompetitionQuestion(result.state, 5, [])).toThrow();
});

test("rejects duplicate reports and skipped or replayed question numbers", () => {
  const start = createCEEMatchCompetition(["a", "b", "c"]);
  expect(() => settleCEEMatchCompetitionQuestion(start, 2, [])).toThrow();
  expect(() =>
    settleCEEMatchCompetitionQuestion(start, 1, [hit("a", "miss"), hit("a", "exact")])
  ).toThrow();
  const once = settleCEEMatchCompetitionQuestion(start, 1, []).state;
  expect(() => settleCEEMatchCompetitionQuestion(once, 1, [])).toThrow();
});
