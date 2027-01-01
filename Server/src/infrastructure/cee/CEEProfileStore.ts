import type { Database } from "bun:sqlite";
import type { CEECharacterSupplement } from "../CEEEnrichment";
import type { CharacterRow } from "./Rows";

type Names = Pick<CharacterRow, "name" | "name_cn" | "aliases">;

/** 基线的外部内容 FTS 不会自动跟随 characters 更新。对尚未入索引的新角色只做插入。 */
function syncNames(db: Database, id: number, before: Names, after: Names, changed: boolean) {
  if (!db.query("SELECT 1 FROM sqlite_schema WHERE name='character_search_docsize'").get()) return;
  const indexed = db.query("SELECT 1 FROM character_search_docsize WHERE id=?").get(id);
  if (indexed && !changed) return;
  if (indexed) {
    db.query(
      `INSERT INTO character_search(character_search,rowid,name,name_cn,aliases)
      VALUES ('delete',?,?,?,?)`
    ).run(id, before.name, before.name_cn, before.aliases);
  }
  db.query("INSERT INTO character_search(rowid,name,name_cn,aliases) VALUES (?,?,?,?)").run(
    id,
    after.name,
    after.name_cn,
    after.aliases
  );
}

interface CheckedProfile {
  profile: CEECharacterSupplement;
  fetchedAt: number;
  stat?: { collects?: number; comments?: number };
}

/** 仅主片核对。公开资料、全文检索及核对时间原子写回，旧缓存不能在其他分片盖过新资料。 */
export function writeCheckedProfile(
  db: Database,
  id: number,
  { profile, fetchedAt, stat }: CheckedProfile
): boolean {
  const before = db
    .query<Names, [number]>("SELECT name,name_cn,aliases FROM characters WHERE id=?")
    .get(id);
  if (!before) return false;
  const after = {
    name: profile.name ?? before.name,
    name_cn: profile.nameCn ?? before.name_cn,
    aliases: profile.aliases ? JSON.stringify(profile.aliases) : before.aliases,
  };
  const changed =
    before.name !== after.name ||
    before.name_cn !== after.name_cn ||
    before.aliases !== after.aliases;
  db.transaction(() => {
    db.run(`CREATE TABLE IF NOT EXISTS cee_profile_versions (
      character_id INTEGER PRIMARY KEY, checked_at INTEGER NOT NULL)`);
    syncNames(db, id, before, after, changed);
    db.query(
      `UPDATE characters SET name=?,name_cn=?,aliases=?,
      gender=COALESCE(?,gender), summary=COALESCE(?,summary) WHERE id=?`
    ).run(
      after.name,
      after.name_cn,
      after.aliases,
      profile.gender ?? null,
      profile.summary ?? null,
      id
    );
    if (
      stat?.collects !== undefined &&
      stat.comments !== undefined &&
      Number.isSafeInteger(stat.comments) &&
      Number.isSafeInteger(stat.collects) &&
      stat.comments >= 0 &&
      stat.collects >= 0
    ) {
      db.query("UPDATE characters SET comments=?,collects=? WHERE id=?").run(
        stat.comments,
        stat.collects,
        id
      );
    }
    db.query("INSERT OR REPLACE INTO cee_profile_versions VALUES (?,?)").run(id, fetchedAt);
  })();
  return changed;
}
