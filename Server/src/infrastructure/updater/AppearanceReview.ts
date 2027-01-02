import type { Database } from "bun:sqlite";
import type { ApiCharacter, ApiCharacterSubject } from "../BangumiApiTypes";
import { characterRelationType, type FetchJson } from "../SubjectRelations";

const WAIT_MS = 5 * 60_000;
const MAX_REVERSE = 12;
export type RedirectedProfile = (id: number) => Promise<ApiCharacter | null>;

export interface StoredLink {
  subject_id: number;
  relation_type: number;
  present: number;
}
interface Evidence {
  link: StoredLink;
  source: "empty-cast" | "empty-works" | "redirect";
  target: number;
}
interface Review {
  absent: StoredLink[];
  evidence: Evidence[];
  positive: Set<number>;
}
const validId = (id: unknown): id is number =>
  typeof id === "number" && Number.isSafeInteger(id) && id > 0;

/** 不把详情返回的另一个编号当成本角色。新编号须已入库，且新角色和作品互指。 */
async function replacement(
  db: Database,
  getJson: FetchJson,
  id: number,
  redirectedProfile?: RedirectedProfile
) {
  const detail = await redirectedProfile?.(id);
  const target = detail?.id;
  if (!validId(target) || target === id || !detail?.name?.trim()) return;
  if (!db.query("SELECT 1 FROM characters WHERE id=?").get(target)) return;
  const rows = await getJson<ApiCharacterSubject[]>(`/v0/characters/${target}/subjects`);
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    !rows.every((row) => validId(row?.id) && characterRelationType(row.staff))
  )
    return;
  const works = new Map(rows.map((row) => [row.id!, characterRelationType(row.staff)]));
  if (works.size === rows.length) return { target, works };
}

async function castRoles(getJson: FetchJson, sid: number) {
  const cast = await getJson<ApiCharacter[]>(`/v0/subjects/${sid}/characters`);
  if (
    !Array.isArray(cast) ||
    !cast.every((row) => validId(row?.id) && characterRelationType(row.relation))
  )
    return;
  const roles = new Map(cast.map((row) => [row.id!, characterRelationType(row.relation)]));
  if (roles.size === cast.length) return roles;
}

function confirmedTarget(
  db: Database,
  sid: number,
  roles: Map<number, number>,
  moved: { target: number; works: Map<number, number> }
) {
  const role = moved.works.get(sid);
  return (
    (role === 1 || role === 2) &&
    roles.get(moved.target) === role &&
    db
      .query(
        "SELECT 1 FROM character_subject_relations WHERE character_id=? AND subject_id=? AND relation_type=?"
      )
      .get(moved.target, sid, role)
  );
}

function listedSubjects(remote: Map<number, ApiCharacterSubject> | null) {
  const positive = new Set<number>();
  for (const [subject, row] of remote ?? [])
    if (characterRelationType(row.staff)) positive.add(subject);
  return positive;
}

function recordAbsence(review: Review, link: StoredLink, workCount: number, castCount: number) {
  if (workCount && castCount) review.absent.push(link);
  else if (workCount || castCount)
    review.evidence.push({ link, source: castCount ? "empty-works" : "empty-cast", target: 0 });
}

/** 角色和作品两侧都查。两份非空名单的明确缺席沿用原有撤销路径。
 * 单侧空表或已合并的旧编号只记录可恢复的可见性，不能清空原始关联。 */
export async function reviewMissing(
  db: Database,
  getJson: FetchJson,
  id: number,
  local: StoredLink[],
  remote: Map<number, ApiCharacterSubject> | null,
  redirectedProfile?: RedirectedProfile
): Promise<Review> {
  const review: Review = { absent: [], evidence: [], positive: listedSubjects(remote) };
  const missing = local.filter(
    (row) => (row.relation_type === 1 || row.relation_type === 2) && !remote?.has(row.subject_id)
  );
  if (!missing.length || missing.length > MAX_REVERSE) return review;
  if (remote && remote.size !== review.positive.size) return review;
  const moved = remote === null ? await replacement(db, getJson, id, redirectedProfile) : undefined;
  if (!remote && !moved) return review;
  for (const link of missing) {
    const sid = link.subject_id;
    const roles = await castRoles(getJson, sid);
    if (!roles) continue;
    if (roles.has(id)) {
      review.positive.add(sid);
      continue;
    }
    if (moved) {
      if (confirmedTarget(db, sid, roles, moved))
        review.evidence.push({ link, source: "redirect", target: moved.target });
    } else recordAbsence(review, link, remote?.size ?? 0, roles.size);
  }
  // 不能因一部作品合并就遮住仍在其他有效作品中活跃的旧编号。
  if (moved && review.evidence.length !== missing.length) review.evidence.length = 0;
  return review;
}

/** 与角色关系写入处于同一事务。阳性记录立即恢复，异常和单次空表不改变已确认的可见性。 */
export function applyReviews(db: Database, id: number, review: Review, now: number): boolean {
  const previous = db
    .query<
      {
        subject_id: number;
        source: string;
        target: number;
        seen_at: number;
        confirmed: number;
      },
      [number]
    >("SELECT * FROM cee_appearance_reviews WHERE character_id=?")
    .all(id);
  if (!previous.length && !review.evidence.length) return false;
  const pending = new Map(review.evidence.map((e) => [e.link.subject_id, e]));
  const removed = new Set(review.absent.map((r) => r.subject_id));
  const clear = db.query(
    "DELETE FROM cee_appearance_reviews WHERE character_id=? AND subject_id=?"
  );
  for (const row of previous) {
    if (
      (row.target > 0 && review.positive.size > 0) ||
      review.positive.has(row.subject_id) ||
      removed.has(row.subject_id) ||
      (!row.confirmed && !pending.has(row.subject_id))
    )
      clear.run(id, row.subject_id);
  }
  let needsConfirmation = false;
  for (const [sid, { source, target, link }] of pending) {
    const prior = previous.find((row) => row.subject_id === sid);
    const same = prior && prior.source === source && prior.target === target;
    if (prior?.confirmed && (same || !target || prior.target)) continue;
    const observedAt = same ? prior.seen_at : now;
    const confirmed = now - observedAt >= WAIT_MS;
    const saved = db
      .query(
        `INSERT OR REPLACE INTO cee_appearance_reviews
      (character_id,subject_id,source,target,seen_at,confirmed)
      SELECT character_id,subject_id,?,?,?,? FROM character_subject_relations
      WHERE character_id=? AND subject_id=? AND relation_type=?`
      )
      .run(source, target, observedAt, Number(confirmed), id, sid, link.relation_type);
    if (saved.changes && !confirmed) needsConfirmation = true;
  }
  return needsConfirmation;
}
