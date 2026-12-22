import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { projectCEEPrivateMatchSocketView } from "../src/application/CEEPrivateMatchSocketView";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

for (const count of [2, 3])
  test(
    "sealed team names are identical on player, organizer and stream after rename and restore: " +
      count,
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "cee-roster-labels-"));
      const store = createCEEPrivateMatchProvisionStore(join(dir, "roster.sqlite"));
      const checkpointStore = new CEEPrivateMatchRuntimeStore({
        path: join(dir, "round.sqlite"),
        create: true,
      });
      try {
        const h = (v: string) => new Headers({ fixture: v });
        const owner = h("organizer");
        const provision = new CEEPrivateMatchProvisionService({
          store,
          accounts: { currentUserId: async (h) => h.get("fixture") },
          mayCreate: (id) => id === "organizer",
          now: () => 1000,
        });
        const registry = new CEEPrivateMatchProvisionRegistry({
          provision,
          checkpointStore,
          configure: () => ({
            settings: createDefaultCEESettings(2026),
            catalog: { version: "approved-label-fixture", seriesKeyFor: () => undefined },
            pickAnswer: async () => character(1),
            getCharacter: async (id) => character(id),
          }),
          broadcast: () => ({
            now: () => 1000,
            approvedDuelTeamLabels: new Map([["team-1", "stale fallback"]]),
          }),
        });
        const names = ["冬木", "星海", "花咲"].slice(0, count);
        const created = await provision.create(owner, {
          title: "合成赛",
          timeZone: "UTC",
          startAt: 500,
          endAt: 100000,
          seatLimit: count,
          mode: count === 2 ? "duel" : "teamQualifier",
          ...(count > 2 ? { teamCount: count } : {}),
          teamNames: names.map((n) => "旧" + n),
        });
        if (!created) throw Error("create failed");
        const id = created.matchId;
        expect(registry.findRuntime(id)).toBeUndefined();
        const edited = await provision.updateTeams(owner, id, {
          expectedRevision: created.revision,
          teamNames: names,
        });
        expect(edited?.teams.map((t) => t.label)).toEqual(names);
        expect(registry.findRuntime(id)).toBeUndefined();
        for (let i = 0; i < count; i++) {
          const item = (await provision.apply(h("p" + i), id, { label: "选手" + i }))!.application!;
          const current = (await provision.readOwner(owner, id))!;
          expect(
            await provision.review(owner, id, {
              applicationId: item.applicationId,
              expectedRevision: current.revision,
              decision: "approve",
              teamId: "team-" + (i + 1),
            })
          ).not.toBeNull();
        }
        const current = (await provision.readOwner(owner, id))!;
        expect(await provision.seal(owner, id, current.revision)).not.toBeNull();
        for (let pass = 0; pass < 2; pass++) {
          if (pass) expect(registry.reload(id)).toBe(true);
          const runtime = registry.findRuntime(id)!;
          for (const who of [owner, h("p0")]) {
            const state = projectCEEPrivateMatchSocketView(await runtime.enter(who))!;
            expect(
              count === 2 ? state.duel?.teamNames : state.qualifier?.standings.map((s) => s.label)
            ).toEqual(names);
          }
          expect(
            registry
              .findBroadcast(id)
              ?.read(id)
              ?.scores.map((s) => s.label)
          ).toEqual(names);
        }
      } finally {
        checkpointStore.close();
        store.close();
      }
    }
  );
