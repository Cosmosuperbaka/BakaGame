import type { Database } from "bun:sqlite";

const ready = new WeakSet<Database>();

/** 只读分片可能先于写入端打开；旧基线没有核对表时沿用原表。 */
function hasReviews(db: Database): boolean {
  if (ready.has(db)) return true;
  if (
    !db
      .query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='cee_appearance_reviews'")
      .get()
  )
    return false;
  ready.add(db);
  return true;
}

/** 只有两轮确认的关系才停用。合并前的编号也不参与搜索和新题，标签不迁移。 */
export function ceeCharacters(db: Database): string {
  return hasReviews(db)
    ? "(SELECT * FROM characters WHERE id NOT IN (SELECT character_id FROM cee_appearance_reviews WHERE confirmed=1 AND target>0))"
    : "characters";
}

export function ceeRelations(db: Database): string {
  return hasReviews(db)
    ? `(SELECT link.* FROM character_subject_relations link
        WHERE NOT EXISTS (SELECT 1 FROM cee_appearance_reviews v
          WHERE v.character_id=link.character_id AND v.subject_id=link.subject_id AND v.confirmed=1)
        AND link.character_id NOT IN (SELECT character_id FROM cee_appearance_reviews WHERE confirmed=1 AND target>0))`
    : "character_subject_relations";
}

/** 重新出现在作品的有效名单中即可恢复，不等角色侧下次轮询。 */
export function restoreCast(db: Database, subjectId: number, ids: number[]): void {
  if (
    !ids.length ||
    !hasReviews(db) ||
    !db.query("SELECT 1 FROM cee_appearance_reviews LIMIT 1").get()
  )
    return;
  db.query(
    `DELETE FROM cee_appearance_reviews
    WHERE (subject_id=? OR target>0) AND character_id IN (SELECT value FROM json_each(?))`
  ).run(subjectId, JSON.stringify(ids));
}
