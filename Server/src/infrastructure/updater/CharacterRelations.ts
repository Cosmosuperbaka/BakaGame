import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import type { ApiCharacterSubject } from "../BangumiApiTypes";
import { characterRelationType, type FetchJson } from "../SubjectRelations";
import {
  applyReviews,
  reviewMissing,
  type StoredLink,
  type RedirectedProfile,
} from "./AppearanceReview";

interface PersonCredit {
  id: number;
  name: string;
  subject_type: number;
  subject_id?: number;
}
interface VoiceRow {
  person_id: number;
  name: string;
  name_cn: string;
}
const validId = (id: unknown): id is number =>
  typeof id === "number" && Number.isSafeInteger(id) && id > 0;

/** 人物接口包含同一人在多部作品的记录，也包含客串配音。按作品类型取首个位置，保留人物原名。 */
function voiceList(rows: PersonCredit[]): Map<number, string> {
  if (!Array.isArray(rows)) throw new Error("人物关系不是列表");
  const actors = new Map<number, string>();
  let hasPlaceholder = false;
  for (const row of rows) {
    if (!validId(row?.subject_type)) throw new Error("缺少配音作品类别");
    if (row.subject_type !== 2 && row.subject_type !== 4) continue;
    // 已有作品、尚未指定人物时，上游可能同时给出零编号和空原名。
    if (row.id === 0 && row.name === "" && validId(row.subject_id)) {
      hasPlaceholder = true;
      continue;
    }
    if (!validId(row.id) || typeof row.name !== "string" || !row.name.trim())
      throw new Error("配音人物信息无效");
    if (!actors.has(row.id)) actors.set(row.id, row.name);
  }
  if (hasPlaceholder && !actors.size) throw new Error("配音清单只有空关联");
  return actors;
}

export function ensureCharacterRelations(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cee_voice_confirmation (
      character_id INTEGER PRIMARY KEY, digest TEXT NOT NULL, seen_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cee_pending_appearances (
      character_id INTEGER NOT NULL, subject_id INTEGER NOT NULL, type INTEGER NOT NULL,
      PRIMARY KEY(character_id,subject_id)
    );
    CREATE TABLE IF NOT EXISTS cee_appearance_reviews (
      character_id INTEGER NOT NULL, subject_id INTEGER NOT NULL, source TEXT NOT NULL,
      target INTEGER NOT NULL, seen_at INTEGER NOT NULL, confirmed INTEGER NOT NULL,
      PRIMARY KEY(character_id,subject_id)
    );
    CREATE INDEX IF NOT EXISTS cee_appearance_review_subject ON cee_appearance_reviews(subject_id);
  `);
}

/** 声优清单缩短时隔一段时间再确认，空响应和截断不会一轮清走整组。 */
export async function refreshCharacterVoices(
  db: Database,
  getJson: FetchJson,
  id: number,
  now: number
): Promise<"ok" | "confirm" | "missing"> {
  const rows = await getJson<PersonCredit[]>(`/v0/characters/${id}/persons`);
  if (rows === null) return "missing";
  const actors = voiceList(rows);
  const previous = db
    .query<VoiceRow, [number]>(
      "SELECT person_id,name,name_cn FROM character_vas WHERE character_id=? ORDER BY position"
    )
    .all(id);
  const translations = new Map(previous.map((row) => [row.person_id, row.name_cn]));
  if (previous.some((row) => !actors.has(row.person_id))) {
    const digest = createHash("sha256")
      .update(JSON.stringify([...actors]))
      .digest("hex");
    const pending = db
      .query<{ digest: string; seen_at: number }, [number]>(
        "SELECT digest,seen_at FROM cee_voice_confirmation WHERE character_id=?"
      )
      .get(id);
    if (pending?.digest !== digest) {
      db.query("INSERT OR REPLACE INTO cee_voice_confirmation VALUES (?,?,?)").run(id, digest, now);
      return "confirm";
    }
    if (now - pending.seen_at < 5 * 60_000) return "confirm";
  }
  const same =
    previous.length === actors.size &&
    [...actors].every(
      ([personId, name], i) => previous[i]?.person_id === personId && previous[i]?.name === name
    );
  db.transaction(() => {
    db.query("DELETE FROM cee_voice_confirmation WHERE character_id=?").run(id);
    if (same) return;
    db.query("DELETE FROM character_vas WHERE character_id=?").run(id);
    const insert = db.query("INSERT INTO character_vas VALUES (?,?,?,?,?)");
    let position = 0;
    for (const [personId, name] of actors)
      insert.run(id, position++, personId, name, translations.get(personId) ?? "");
  })();
  return "ok";
}

const validSubject = (row: ApiCharacterSubject) =>
  validId(row?.id) && validId(row.type) && typeof row.staff === "string" && row.staff.length > 0;

export async function refreshCharacterWorks(
  db: Database,
  getJson: FetchJson,
  id: number,
  requestSubject: (subjectId: number) => void,
  now = Date.now(),
  redirectedProfile?: RedirectedProfile
): Promise<"ok" | "missing" | "confirm"> {
  const rows = await getJson<ApiCharacterSubject[]>(`/v0/characters/${id}/subjects`);
  if (rows !== null && (!Array.isArray(rows) || !rows.every(validSubject)))
    throw new Error("角色作品关系清单无效");
  const remote = new Map((rows ?? []).map((row) => [row.id!, row]));
  if (remote.size !== (rows?.length ?? 0)) throw new Error("角色作品关系清单有重复编号");
  const local = db
    .query<StoredLink, [number]>(
      `SELECT r.subject_id,r.relation_type,s.id IS NOT NULL AS present
        FROM character_subject_relations r LEFT JOIN subjects s ON r.subject_id=s.id WHERE r.character_id=?`
    )
    .all(id);
  const existing = new Map(local.map((row) => [row.subject_id, row]));
  const review = await reviewMissing(
    db,
    getJson,
    id,
    local,
    rows === null ? null : remote,
    redirectedProfile
  );
  const confirm = db.transaction(() => {
    const pending = applyReviews(db, id, review, now);
    if (rows?.length) db.query("DELETE FROM cee_pending_appearances WHERE character_id=?").run(id);
    for (const [subjectId, row] of remote) {
      const role = characterRelationType(row.staff);
      const current = existing.get(subjectId);
      if (!role) continue;
      if (current && current.relation_type !== role) {
        db.query(
          "UPDATE character_subject_relations SET relation_type=? WHERE character_id=? AND subject_id=?"
        ).run(role, id, subjectId);
      }
      if (!current?.present && (role === 1 || role === 2)) {
        // 只保留类别以决定是否回退。必须再核对匿名作品详情和反向角色清单才能正式补入。
        db.query("INSERT INTO cee_pending_appearances VALUES (?,?,?)").run(
          id,
          subjectId,
          row.type!
        );
        requestSubject(subjectId);
      }
    }
    for (const row of review.absent)
      db.query(
        "DELETE FROM character_subject_relations WHERE character_id=? AND subject_id=? AND relation_type=?"
      ).run(id, row.subject_id, row.relation_type);
    return pending;
  })();
  if (confirm) return "confirm";
  return rows === null && !review.evidence.length ? "missing" : "ok";
}
