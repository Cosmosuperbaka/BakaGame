import { ceeRelations } from "./CEEAppearanceAccess";
import type { Database } from "bun:sqlite";

/** 仍保留原作与关系，单独记下匿名详情已经不可用的作品。恢复公开后可原地解禁。 */
export function recordSubjectAccess(
  db: Database,
  id: number,
  unavailable: "locked" | "nsfw" | "missing" | null
): void {
  if (!hasAccessTable(db)) {
    if (!unavailable) return;
    db.run(`CREATE TABLE IF NOT EXISTS cee_unavailable_subjects (
      subject_id INTEGER PRIMARY KEY, reason TEXT NOT NULL
    )`);
    prepared.add(db);
  }
  if (unavailable)
    db.query("INSERT OR REPLACE INTO cee_unavailable_subjects VALUES (?,?)").run(id, unavailable);
  else db.query("DELETE FROM cee_unavailable_subjects WHERE subject_id=?").run(id);
}

const prepared = new WeakSet<Database>();
function hasAccessTable(db: Database): boolean {
  if (prepared.has(db)) return true;
  // 只记存在的结果。先打开的只读片也要能看到写者后来建的表。
  if (
    !db
      .query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='cee_unavailable_subjects'")
      .get()
  )
    return false;
  prepared.add(db);
  return true;
}

/** 仅拼接固定 SQL 片段，搜索、抽题、系列和反馈共用同一可见范围。 */
export function ceeSubjects(db: Database): string {
  return hasAccessTable(db)
    ? "(SELECT * FROM subjects WHERE nsfw=0 AND id NOT IN (SELECT subject_id FROM cee_unavailable_subjects))"
    : "(SELECT * FROM subjects WHERE nsfw=0)";
}

/** 原版先按关系列表挑类别，然后跳过打不开的详情，不能因此切到另一类别。 */
export function unavailablePrincipalTypes(db: Database, characterId: number): number[] {
  const pending = db
    .query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='cee_pending_appearances'")
    .get()
    ? db
        .query<{ type: number }, [number]>(
          `SELECT DISTINCT p.type FROM cee_pending_appearances p
         WHERE p.character_id=? AND NOT EXISTS (
           SELECT 1 FROM character_subject_relations r JOIN subjects s ON s.id=r.subject_id
           WHERE r.character_id=p.character_id AND r.subject_id=p.subject_id)`
        )
        .all(characterId)
        .map((row) => row.type)
    : [];
  if (!hasAccessTable(db)) return pending;
  const unavailable = db
    .query<{ type: number }, [number]>(
      `SELECT DISTINCT s.type FROM ${ceeRelations(db)} r
       JOIN cee_unavailable_subjects u ON u.subject_id=r.subject_id
       JOIN subjects s ON s.id=r.subject_id
       WHERE r.character_id=? AND r.relation_type IN (1,2) AND u.reason<>'nsfw'`
    )
    .all(characterId)
    .map((row) => row.type);
  return [...new Set([...pending, ...unavailable])];
}
