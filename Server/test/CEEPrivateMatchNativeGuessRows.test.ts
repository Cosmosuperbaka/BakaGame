import { createCEEPublicGuessNameIndex } from "../src/application/CEEPrivateMatchBroadcastNames";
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
      publicGuessNames: createCEEPublicGuessNameIndex([
        wrong.character,
        held.character,
        exact.character,
      ]),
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
    const withTeam = readCEEPrivateMatchNativeGuessRows(room, room.id, room.round.id, {
      ...policy,
      measuredCluesOnly: true,
      publicTeamForSeat: () => "School Team",
    });
    expect(withTeam[0]).toMatchObject({
      kind: "wrong",
      teamLabel: "School Team",
      entrantLabel: "Alpha",
      values: { gender: wrong.feedback.gender.value },
    });
    expect(
      withTeam[0] && "values" in withTeam[0] ? Object.keys(withTeam[0].values ?? {}) : []
    ).toEqual(["gender"]);
    expect(withTeam[1]).toEqual({
      kind: "complete",
      teamLabel: "School Team",
      entrantLabel: "Alpha",
    });
    const detailed = readCEEPrivateMatchNativeGuessRows(room, room.id, room.round.id, {
      ...policy,
      measuredCluesOnly: true,
      enabledComparisons: new Set(["year", "appearancesCount", "franchise"]),
      franchiseComparison: () => "no",
    });
    expect(detailed[0]).toMatchObject({
      kind: "wrong",
      feedback: { franchise: "no", appearancesCount: wrong.feedback.appearancesCount.comparison },
      values: { appearancesCount: wrong.feedback.appearancesCount.value },
    });
    expect(
      detailed[0] && "values" in detailed[0] ? detailed[0].values?.gender : undefined
    ).toBeUndefined();
    expect(detailed[1]).toEqual({ kind: "complete", entrantLabel: "Alpha" });
    const sameNameGuess = {
      ...wrong,
      character: { ...wrong.character, nameCn: exact.character.nameCn || exact.character.name },
    };
    expect(sameNameGuess.correct).toBe(false);
    expect(sameNameGuess.character.id).not.toBe(exact.character.id);
    const sameNameRoom = { ...room, round: { ...room.round, guesses: [sameNameGuess, exact] } };
    const duplicates = createCEEPublicGuessNameIndex([
      sameNameGuess.character,
      exact.character,
      held.character,
    ]);
    const readRows = (source: typeof sameNameRoom) =>
      readCEEPrivateMatchNativeGuessRows(source, room.id, source.round.id, {
        ...policy,
        publicGuessNames: duplicates,
      });
    const anonymized = readRows(sameNameRoom);
    expect(JSON.stringify(anonymized)).not.toContain(sameNameGuess.character.nameCn);
    // The public decision cannot change with the active answer.
    expect(
      readRows({
        ...sameNameRoom,
        round: {
          ...sameNameRoom.round,
          answer: { ...room.round.answer, ...held.character },
          guesses: [sameNameGuess],
        },
      })[0]
    ).toEqual(anonymized[0]);
    expect(
      readCEEPrivateMatchNativeGuessRows(room, room.id, room.round.id, {
        ...policy,
        publicGuessNames: undefined,
      })[0]
    ).toMatchObject({ kind: "wrong", characterLabel: "未猜中" });
    expect(anonymized).toEqual([
      {
        entrantLabel: "Alpha",
        kind: "wrong",
        characterLabel: "未猜中",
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

test("broadcast catalog treats normalized aliases from distinct IDs as ambiguous independent of language", () => {
  const names = createCEEPublicGuessNameIndex([
    { id: 1, name: "ＭＩＫＵ", nameCn: "初音" },
    { id: 2, name: "Unrelated", nameCn: "miku" },
    { id: 3, name: "Third", nameCn: "Third" },
  ]);
  expect(names.permits(1, "Miku")).toBe(false);
  expect(names.permits(2, "ＭＩＫＵ")).toBe(false);
  expect(names.permits(3, "THIRD")).toBe(true);
  expect(names.permits(2, "初音")).toBe(false);
});
