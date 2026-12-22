import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { projectCEEPrivateMatchSocketView } from "../src/application/CEEPrivateMatchSocketView";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { character } from "./CEENativeFixtures";

import { expect, test } from "bun:test";
import { importCEEAuditedSeriesCatalog } from "../src/domain/CEEAuditedSeriesCatalog";
import { buildCEEFeedback } from "../src/domain/CEERules";
import { projectCEEPrivateGuessTags } from "../src/application/CEEPrivateMatchTagFeedback";
import type { CEECharacterView, CEESettings } from "../src/shared/CEE";
import { CEE_TOURNAMENT_CLUE_KEYS } from "../src/shared/CEETournamentClues";

const actor = (
  subjectTags: string[],
  characterTags: string[],
  voiceActors: string[],
  studio: string
): CEECharacterView => ({
  id: 1,
  name: "角色",
  nameCn: "角色",
  gender: "?",
  popularity: 0,
  summary: "",
  appearances: [],
  comparisonAppearances: [],
  metaTags: [],
  highestRating: -1,
  earliestAppearance: -1,
  latestAppearance: -1,
  subjectTags,
  characterTags,
  voiceActors,
  extraTags: [{ section: "动画制作", tags: [studio] }],
});
test("uses native feedback, never projects tags of the answer, withheld owners, or disabled groups", () => {
  const guess = actor(["音乐", "校园"], ["吉他手"], ["甲"], "示例甲");
  const answer = actor(["校园", "仅答案"], ["吉他手"], ["乙"], "示例乙");
  const native = buildCEEFeedback(guess, answer, {
    subjectTagNum: 4,
    characterTagNum: 4,
  } as CEESettings);
  const enabled = new Set(CEE_TOURNAMENT_CLUE_KEYS);
  const visible = projectCEEPrivateGuessTags(native, enabled, (raw) => raw === "校园");
  expect(visible.tags).toEqual([
    { kind: "subject", text: "音乐", matched: false },
    { kind: "character", text: "吉他手", matched: true },
    { kind: "voice", text: "甲", matched: false },
  ]);
  expect(visible.extraTags).toEqual([
    { section: "动画制作", tags: [{ text: "示例甲", matched: false }] },
  ]);
  expect(JSON.stringify(visible)).not.toMatch(/校园|仅答案|示例乙/);
  expect(projectCEEPrivateGuessTags(native, new Set(["voiceActors"]), () => false)).toEqual({
    tags: [{ kind: "voice", text: "甲", matched: false }],
  });
  expect(projectCEEPrivateGuessTags(native, new Set(), () => false)).toEqual({});
});

for (const extended of [false, true])
  test(
    "native player and broadcast year range; independent count and franchise switch=" + extended,
    async () => {
      const matchId = "clue-policy";
      const users = ["aa", "bb"];
      const entrants = users.map((id) => ({ userId: id, seatId: id, teamId: id }));
      const roster = createCEEMatchRoster({
        matchId,
        ownerUserId: "host",
        refereeUserIds: [],
        entrants,
      });
      const access = new CEEPrivateMatchAccess(
        { currentUserId: async (h) => h.get("fixture") },
        () => roster
      );
      const headers = (id: string) => new Headers({ fixture: id });
      const manifest = {
        schemaVersion: 1,
        revision: "fixture",
        reviews: [1, 2, 3, 4].map((id) => ({
          characterId: id,
          relation: id === 4 ? "cameo" : "main",
          seriesKey: id === 3 ? "different" : "original",
          evidence: "https://review.example/sample",
        })),
      };
      const runtime = new CEEPrivateMatchRuntime({
        matchId,
        roomId: "clue-policy-room",
        access,
        seats: entrants.map((e) => ({ ...e, name: e.seatId })),
        duel: { teams: ["aa", "bb"], rules: { matchPoint: 3 } },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => ({ ...character(id), latestAppearance: 2024 }),
        settings: {
          ...createDefaultCEESettings(2026),
          maxAttempts: 4,
          timeLimit: 0,
          syncMode: false,
        },
        auditedSeriesCatalog: {
          manifest,
          expectedVersion: importCEEAuditedSeriesCatalog(manifest).version,
        },
        now: () => 1,
        playerClues: ["rating", "popularity"],
        clueKeys: extended
          ? ["year", "subjectTags", "appearancesCount", "franchise"]
          : ["year", "subjectTags"],
      });
      const projection = new CEEPrivateMatchLiveBroadcast({
        matchId,
        runtime,
        access,
        publicFeedback: ["gender", "rating"],
        publishAcceptedGuesses: true,
        approvedLabelsByPlayerId: new Map([
          ["aa", "A"],
          ["bb", "B"],
        ]),
        now: () => 1,
      });
      const round = (await runtime.open(headers("host")))?.roundId;
      if (!round) throw Error("no round");
      await runtime.guess(headers("aa"), round, 2);
      const own = projectCEEPrivateMatchSocketView(await runtime.enter(headers("aa")))
        ?.history?.[0];
      const other = projectCEEPrivateMatchSocketView(await runtime.enter(headers("bb")));
      expect(Object.keys(own?.feedback ?? {}).sort()).toEqual(
        (extended
          ? ["year", "latestYear", "appearancesCount", "franchise"]
          : ["year", "latestYear"]
        ).sort()
      );
      expect(own?.feedback?.latestYear).not.toBe(own?.feedback?.year);
      expect(own?.values).toEqual({
        year: 2020,
        latestYear: 2024,
        ...(extended ? { appearancesCount: character(2).appearances.length } : {}),
      });
      expect(own?.feedback?.franchise).toBe(extended ? "yes" : undefined);
      const compare = runtime.broadcastSource().franchiseComparison;
      expect([2, 3, 4, 55].map((id) => compare(id, 1))).toEqual(["yes", "no", "?", "?"]);
      expect(own?.tags).toEqual([{ kind: "subject", text: "校园", matched: true }]);
      expect(other?.history).toEqual([]);
      expect(own?.extraTags).toBeUndefined();
      await runtime.guess(headers("aa"), round, 1);
      const shown = projection.read(matchId)?.liveGuesses;
      expect(shown?.[0]).toMatchObject({ kind: "wrong", tags: own?.tags, feedback: own?.feedback });
      expect(shown?.[1]).toEqual({ side: 0, entrantLabel: "A", kind: "complete" });
    }
  );
