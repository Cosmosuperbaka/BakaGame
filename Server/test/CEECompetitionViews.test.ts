import { expect, test } from "bun:test";
import { ceePrivateState, ceeSnapshot } from "../src/application/CEEViews";
import type { CEEPlayerRecord, CEERoom } from "../src/domain/CEEModel";
import { applyCEEGuess, beginCEERound, settleCEERound } from "../src/domain/CEERound";
import { createTestRoomPolicy } from "../src/domain/TestRooms";
import { createDefaultCEESettings, type CEECharacterView } from "../src/shared/Index";

const testRooms = createTestRoomPolicy(() => false);

function character(id: number): CEECharacterView {
  const work = { id: 100 + id, name: `Work ${id}`, nameCn: `Work ${id}` };
  return {
    id,
    name: `Character ${id}`,
    nameCn: `Character ${id}`,
    gender: "female",
    popularity: 100 + id,
    summary: "private hint",
    imageUrl: `https://images.invalid/${id}.jpg`,
    appearances: [{ ...work, year: 2020, rating: 8, ratingCount: 100 }],
    highestRating: 8,
    earliestAppearance: 2020,
    latestAppearance: 2020,
    subjectTags: ["private tag"],
    characterTags: [],
    voiceActors: [],
    metaTags: ["private tag"],
    comparisonAppearances: [work],
    extraTags: [],
  };
}

function member(id: string, membership: CEEPlayerRecord["membership"] = "active"): CEEPlayerRecord {
  return {
    id,
    name: id,
    membership,
    online: true,
    ready: true,
    team: null,
    score: 0,
    status: "waiting",
    attempts: 0,
    marks: "",
    syncCompleted: false,
    sessionToken: "fixture",
    joinedAt: 0,
    lastSeenAt: 0,
  };
}

test("native round projects only enabled competition clues without changing normal judgment", () => {
  for (const enabled of [false, true]) {
    const host = member("host");
    const player = member("player");
    const observer = member("observer", "spectator");
    const room: CEERoom = {
      id: "fixture",
      name: "Fixture",
      visibility: "public",
      allowSpectators: true,
      hostPlayerId: host.id,
      players: new Map([host, player, observer].map((seat) => [seat.id, seat])),
      settings: {
        ...createDefaultCEESettings(2027),
        timeLimit: 0,
        spectatorsSeeAnswers: true,
        ...(enabled
          ? { competitionClues: { gender: true, year: false, rating: false, popularity: false } }
          : {}),
      },
      phase: "waiting",
      roundNumber: 0,
      setterPlayerId: null,
      phaseDeadlineAt: null,
      round: null,
      summary: null,
      chat: [],
      spectatorRequests: new Map(),
      createdAt: 0,
      lastActivityAt: 0,
    };
    beginCEERound(room, character(1), ["private hint"], 100, () => 0);
    expect(applyCEEGuess(room, host, character(2), 200).correct).toBe(false);
    const hostView = ceePrivateState(room, host, testRooms);
    const spectatorView = ceePrivateState(room, observer, testRooms);
    if (enabled) {
      expect(hostView.guesses).toEqual([]);
      expect(Object.keys(hostView.competitionGuesses?.[0]?.feedback ?? {})).toEqual(["gender"]);
      expect(spectatorView.answer).toBeNull();
      expect(hostView.imageHintAvailable).toBe(false);
    } else {
      expect(hostView.guesses).toHaveLength(1);
      expect(hostView.competitionGuesses).toBeUndefined();
      expect(spectatorView.answer?.id).toBe(1);
    }
    expect(applyCEEGuess(room, player, character(1), 300).correct).toBe(true);
    if (room.phase !== "settled") settleCEERound(room);
    const summary = ceeSnapshot(room).roundSummary;
    expect(summary?.answer.id).toBe(1);
    if (enabled) {
      expect(summary?.guesses).toEqual([]);
      expect(summary?.competitionGuesses).toHaveLength(2);
      expect(summary?.competitionGuesses?.map((guess) => Object.keys(guess.feedback))).toEqual([
        ["gender"],
        ["gender"],
      ]);
    } else {
      expect(summary?.guesses).toHaveLength(2);
    }
  }
});
