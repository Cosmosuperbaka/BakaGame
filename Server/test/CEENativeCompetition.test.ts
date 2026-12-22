import { afterEach, describe, expect, test } from "bun:test";
import { ceeTestHarness } from "./CEENativeFixtures";

const active: ReturnType<typeof ceeTestHarness>[] = [];
const harness = () => {
  const room = ceeTestHarness();
  active.push(room);
  return room;
};
afterEach(() => active.splice(0).forEach(({ service }) => service.close()));

describe("CEE native competition clue projection", () => {
  test("only host opts in; live and settled views never expose unrestricted guess feedback", async () => {
    const h = harness();
    const host = await h.create("Host");
    const visitor = await h.join("Guest");
    const mask = { gender: true, year: false, rating: false, popularity: true };
    expect(h.snapshot(host).settings.competitionClues).toBeFalsy();
    await expect(h.configure(visitor, { competitionClues: mask })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(h.snapshot(host).settings.competitionClues).toBeFalsy();
    await h.configure(host, { competitionClues: mask, useImageHint: 3, useHints: [8] });
    expect(h.snapshot(visitor).settings.competitionClues).toEqual(mask);
    await h.ready(visitor);
    await h.send(host, "cee.game.start", {});
    await expect(h.configure(host, { competitionClues: null })).rejects.toMatchObject({
      code: "INVALID_PHASE",
    });
    await expect(h.send(host, "cee.game.imageHint", {})).rejects.toMatchObject({
      code: "HINT_LOCKED",
    });
    await h.guess(host, 2);
    const live = h.privateState(host);
    expect(live.answer).toBeNull();
    expect(live.hints).toEqual([]);
    expect(live.imageHintAvailable).toBe(false);
    expect(live.guesses).toEqual([]);
    expect(live.competitionGuesses).toHaveLength(1);
    const wrong = live.competitionGuesses![0]!;
    expect(Object.keys(wrong.feedback).sort()).toEqual(["gender", "popularity"]);
    expect(Object.keys(wrong.character).sort()).toEqual(["id", "name", "nameCn"]);
    expect(wrong.correct).toBe(false);
    expect(h.privateState(visitor).competitionGuesses).toEqual([]);
    expect(h.snapshot(visitor).roundSummary).toBeNull();

    await h.guess(host, 1);
    const summary = h.snapshot(visitor).roundSummary!;
    expect(h.snapshot(host).phase).toBe("settled");
    expect(summary.answer.id).toBe(1);
    expect(summary.guesses).toEqual([]);
    expect(summary.competitionGuesses).toHaveLength(2);
    expect(summary.competitionGuesses?.map(({ correct }) => correct)).toEqual([false, true]);
    expect(summary.winners).toHaveLength(1);
    await h.send(host, "cee.game.next", {});
    await h.configure(host, { competitionClues: null });
    await h.ready(visitor);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 2);
    expect(h.privateState(host).competitionGuesses).toBeUndefined();
    expect(h.privateState(host).guesses[0]?.character.imageUrl).toContain("/2.jpg");
  });
});
