import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchRuntimeStore as Store } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
for (const [bestOf, reset] of [
  [1, false],
  [3, false],
  [5, true],
] as const)
  test("native durable BO" + bestOf + " resetBetween=" + reset, async () => {
    const dir = mkdtempSync(join(tmpdir(), "cee-bo-")),
      db = new Store({ path: join(dir, "series.db"), create: true });
    try {
      const matchId = "series",
        seats = [
          { userId: "a", seatId: "A", name: "A", teamId: "left" },
          { userId: "b", seatId: "B", name: "B", teamId: "right" },
        ];
      const roster = createCEEMatchRoster({
        matchId,
        ownerUserId: "o",
        refereeUserIds: [],
        entrants: seats,
      });
      const access = new CEEPrivateMatchAccess(
        { currentUserId: async (h) => h.get("fixture") },
        () => roster
      );
      const h = (u: string) => new Headers({ fixture: u });
      let now = 1;
      const rt = (mode: "create" | "restore") =>
        new CEEPrivateMatchRuntime({
          matchId,
          roomId: "series-room",
          seats,
          access,
          now: () => now,
          startAt: 10,
          pickAnswer: async () => character(1),
          getCharacter: async (id) => character(id),
          catalog: { version: "fixture", seriesKeyFor: (id) => "series" + id },
          settings: {
            ...createDefaultCEESettings(2026),
            timeLimit: 0,
            maxAttempts: 1,
            syncMode: false,
          },
          duel: { teams: ["left", "right"] },
          checkpoint: { store: db, mode, rosterVersion: "v1" },
        });
      let r = rt("create");
      const cfg = (await r.readDuelRules(h("o")))!;
      expect(
        await r.updateDuelRules(
          h("o"),
          { ...cfg.rules, matchPoint: 1, bestOf, resetBPBetweenGames: reset },
          cfg.revision
        )
      ).not.toBeNull();
      now = 12;
      let serial = 2;
      const winGame = async (game: number) => {
        for (let i = 0; i < 2; i++) {
          const q = (await r.open(h("o")))!.roundId!;
          expect(q).toBeTruthy();
          expect(await r.guess(h("a"), q, 1)).not.toBeNull();
          if (game > 1 && i === 0) {
            const reused = await r.guess(h("b"), q, 2);
            if (reset) {
              expect(reused).not.toBeNull();
              continue;
            }
            expect(reused).toBeNull();
          }
          expect(await r.guess(h("b"), q, serial++)).not.toBeNull();
        }
      };
      for (let game = 1; game <= (bestOf + 1) / 2; game++) {
        await winGame(game);
        const v = r.duelSeriesView()!;
        expect(v.wins).toEqual([game, 0]);
        expect(v.game).toBe(game);
        expect((await r.enter(h("a")))?.duel?.scores).toEqual([6, 0]);
        const cmd = { game, expectedRevision: v.revision };
        if (game === (bestOf + 1) / 2) {
          expect(v.phase).toBe("finished");
          expect(await r.nextDuelGame(h("o"), cmd)).toBeNull();
          break;
        }
        expect(v.phase).toBe("between-games");
        expect(await r.nextDuelGame(h("a"), cmd)).toBeNull();
        expect(await r.open(h("o"))).toBeNull();
        const before = (await r.readAdjudication(h("o")))!.bpResetEpoch;
        const next = await r.nextDuelGame(h("o"), cmd);
        expect(next).toMatchObject({ game: game + 1, wins: [game, 0], phase: "playing" });
        expect(await r.nextDuelGame(h("o"), cmd)).toBeNull();
        r = rt("restore");
        expect(r.duelSeriesView()).toMatchObject({
          game: game + 1,
          wins: [game, 0],
          phase: "playing",
        });
        expect((await r.enter(h("a")))?.duel?.scores).toEqual([0, 0]);
        expect(r.broadcastSource().settledPriorGames).toBe(game * 2);
        expect((await r.enter(h("a")))?.duelSeries).toMatchObject({ game: game + 1 });
        const view = await r.readAdjudication(h("o"));
        expect(view?.bpResetEpoch).toBe(before + Number(reset));
      }
      r = rt("restore");
      expect(r.duelSeriesView()).toMatchObject({
        phase: "finished",
        winner: 0,
        wins: [(bestOf + 1) / 2, 0],
      });
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
