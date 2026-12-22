import { expect, test } from "bun:test";
import { expandRoom } from "../src/application/CEERoomSnapshots";
import { readCEEPrivateMatchNativeGuessRows } from "../src/application/CEEPrivateMatchNativeGuessRows";
import { ceeTestHarness } from "./CEENativeFixtures";

test("only published native guesses supply allowlisted live rows", async () => {
  const h = ceeTestHarness();
  try {
    const a = await h.create("private player A");
    const b = await h.join("private player B");
    await h.configure(a, { nonstopMode: true });
    await h.ready(b);
    await h.send(a, "cee.game.start", {});
    await h.guess(a, 3);
    await h.guess(b, 4);
    await h.guess(a, 1);
    const snapshot = h.service.exportSnapshots()[0];
    if (!snapshot) throw new Error("Expected a native snapshot");
    const room = expandRoom(snapshot, h.now(), 0);
    if (!room?.round) throw new Error("Expected a native round");
    expect(room.phase).toBe("guessing");
    const [wrong, held, exact] = room.round.guesses;
    if (!wrong || !held || !exact) throw new Error("Expected accepted guesses");
    const policy = {
      publicLabelForSeat: (seatId: string) =>
        seatId === a.id ? "Alpha" : seatId === b.id ? "Beta" : undefined,
      isPublished: (guessId: string) => guessId !== held.id,
      enabledComparisons: new Set(["gender"] as const),
    };
    const rows = readCEEPrivateMatchNativeGuessRows(room, room.id, room.round.id, policy);
    expect(rows).toEqual([
      {
        entrantLabel: "Alpha",
        kind: "wrong",
        characterLabel: wrong.character.nameCn || wrong.character.name,
        feedback: { gender: wrong.feedback.gender.comparison },
      },
      { entrantLabel: "Alpha", kind: "complete" },
    ]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(exact.character.nameCn || exact.character.name);
    expect(text).not.toContain("private player");
    expect(text).not.toContain(wrong.id);
    expect(readCEEPrivateMatchNativeGuessRows(room, room.id, "stale", policy)).toEqual([]);
  } finally {
    h.service.close();
  }
});
