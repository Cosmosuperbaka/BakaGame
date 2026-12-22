import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CEEPrivateMatchRuntimeJournal as Journal,
  type PrivateRuntimeEvent,
} from "../src/application/CEEPrivateMatchRuntimeJournal";
import { CEEPrivateMatchRuntimeStore as Store } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { character } from "./CEENativeFixtures";
for (const version of [1, 2])
  test(
    "exactly 2000 old events migrate on first append without losing history or receipt v" + version,
    () => {
      const dir = mkdtempSync(join(tmpdir(), "cee-legacy-page-")),
        path = join(dir, "old.db");
      const s = new Store({ path, create: true }),
        db = new Database(path);
      try {
        const id = "legacy",
          identity = "identity",
          r = "round",
          opt = { store: s, mode: "restore" as const, rosterVersion: "roster" };
        const ev: PrivateRuntimeEvent[] = [
          { kind: "open", roundId: r, at: 1, answer: character(1), hints: [] },
        ];
        if (version === 2)
          ev.push({
            kind: "bp-reset",
            roundId: r,
            at: 1,
            expectedRevision: 2,
            operationId: "old-op",
          });
        while (ev.length < 2000) ev.push({ kind: "clock", roundId: r, at: ev.length + 1 });
        s.initialize(id, JSON.stringify({ version, matchId: id, identity, events: ev }));
        db.query("UPDATE cee_private_match_runtime_v1 SET revision=2001 WHERE match_id=?").run(id);
        const restored: PrivateRuntimeEvent[] = [];
        const j = new Journal(opt, id, identity, (e) => restored.push(e));
        expect(restored).toHaveLength(2000);
        const cut = s.read(id)!;
        db.run(
          "CREATE TRIGGER fail_page BEFORE INSERT ON cee_private_match_runtime_v1 WHEN NEW.match_id LIKE '@cee:journal:%' BEGIN SELECT RAISE(ABORT,'fixture'); END"
        );
        expect(() => j.append({ kind: "clock", roundId: r, at: 2001 })).toThrow();
        expect(s.read(id)).toEqual(cut);
        db.run("DROP TRIGGER fail_page");
        const n = new Journal(opt, id, identity, () => {});
        n.append({ kind: "clock", roundId: r, at: 2001 });
        const raw = JSON.parse(s.read(id)!.snapshotJson);
        expect(raw).toMatchObject({ pages: 1, total: 2001, version: 5 });
        expect(raw.events).toHaveLength(1);
        const all: PrivateRuntimeEvent[] = [];
        const last = new Journal(opt, id, identity, (e) => all.push(e));
        expect(all).toHaveLength(2001);
        if (version === 2) {
          expect(all[1]).toMatchObject({ operationId: "old-op" });
          expect(() =>
            last.append({
              kind: "bp-reset",
              roundId: r,
              at: 2002,
              expectedRevision: last.cursorRevision,
              operationId: "old-op",
            })
          ).toThrow("Duplicate");
        }
        db.query(
          "DELETE FROM cee_private_match_runtime_v1 WHERE match_id LIKE '@cee:journal:%'"
        ).run();
        const rev = s.read(id)!.revision;
        let played = 0;
        expect(
          () =>
            new Journal(opt, id, identity, () => {
              played++;
            })
        ).toThrow("Missing");
        expect(played).toBe(0);
        expect(s.read(id)!.revision).toBe(rev);
      } finally {
        db.close();
        s.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  );
