import type { Database } from "bun:sqlite";
import PQueue from "p-queue";
import { ensureMusicRelationIndex } from "./OpenDataset";
import { restoreCast } from "./cee/CEEAppearanceAccess";
import { BANGUMI_DISCOVERY_CONCURRENCY } from "../config/Constants";
import {
  infoboxField,
  type ApiCharacter,
  type ApiRelation,
  type ApiSubject,
} from "./BangumiApiTypes";

/**
 * 作品的角色与关联音乐：新条目发现与更新器共用的「抓取 → 写库」两段。
 *
 * 发现给新作品整部入库；更新器给近期作品补上入库之后上游新加的角色与主题曲（当季番往往先建条目、
 * 开播前后才陆续补角色与 OP/ED）。两处各写一套的话，关系码、角色归一与曲目口径迟早分叉。
 *
 * 明确的角色身份变更要纠正。单侧列表缺项不表示删除，音乐只增不删，保留合成曲目。
 */

/** 按路径取上游 JSON：404 返回 null，其余失败抛出（不能把限流当成「没有角色」）。 */
export type FetchJson = <T>(path: string) => Promise<T | null>;

/** 角色关联：接口只给中文关系名，`type` 是角色类型（人物 / 机体 / 组织…），不能当关系码。 */
const CHARACTER_RELATIONS = new Map<string, number>([
  ["主角", 1],
  ["配角", 2],
  ["客串", 3],
  ["闲角", 4],
  ["旁白", 5],
  ["声库", 6],
]);
export const characterRelationType = (relation: string | undefined): number =>
  CHARACTER_RELATIONS.get(relation ?? "") ?? 0;
/** 音乐关联：与 dump 的关系码同义，运行时据此区分片头、片尾与插曲。 */
const MUSIC_RELATIONS: Record<string, number> = {
  原声集: 3001,
  角色歌: 3002,
  片头曲: 3003,
  片尾曲: 3004,
  插入歌: 3005,
  印象曲: 3006,
  广播剧: 3007,
};
const OTHER_MUSIC_RELATION = 3099;
/** `kind` 列与构建脚本同一张映射；读取侧按关系码判定，这一列只为与基线同形。 */
const MUSIC_KINDS: Record<number, string> = {
  3001: "theme",
  3002: "character",
  3003: "opening",
  3004: "ending",
  3005: "insert",
  3006: "image",
};
const MUSIC_SUBJECT_TYPE = 3;
/** 只有动画的关联音乐有人读（猜歌只出动画题），其余类型的音乐关联不回源、不入库。 */
const ANIME_SUBJECT_TYPE = 2;

/** 作品的两张关联清单（角色、关联条目），各一次请求。 */
export interface RelationLists {
  characterRows: ApiCharacter[];
  relationRows: ApiRelation[];
}

/** 关联清单里库中还缺的详情。 */
export interface RelationDetails {
  /** 库里还没有的角色的详情；上游 404 的角色不在其中。 */
  characterDetails: Map<number, ApiCharacter>;
  /** 只收动画关联音乐。已有关系不再拉详情，记为 undefined，上游 404 记为 null。 */
  musicDetails: Map<number, ApiSubject | null | undefined>;
}

/** 写库结果：新角色要进搜索索引，计数给运维摘要。 */
export interface RelationWrite {
  insertedCharacterIds: number[];
  characterLinks: number;
  musicLinks: number;
}

const positiveId = (value: unknown): number | undefined => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
};

export async function fetchRelationLists(
  getJson: FetchJson,
  subjectId: number
): Promise<RelationLists> {
  const [characters, related] = await Promise.all([
    getJson<ApiCharacter[]>(`/v0/subjects/${subjectId}/characters`),
    getJson<ApiRelation[]>(`/v0/subjects/${subjectId}/subjects`),
  ]);
  return {
    characterRows: Array.isArray(characters) ? characters : [],
    relationRows: Array.isArray(related) ? related : [],
  };
}

const musicIdsOf = (lists: RelationLists): number[] => [
  ...new Set(
    lists.relationRows
      .filter((row) => Number(row.type) === MUSIC_SUBJECT_TYPE)
      .map((row) => positiveId(row.id))
      .filter((id): id is number => id !== undefined)
  ),
];

const keepsMusic = (subjectType: number): boolean => subjectType === ANIME_SUBJECT_TYPE;

/**
 * 裁剪判据（与全量构建一致）：有角色关联的作品，或带关联音乐的动画，才入库。
 * 别的类型只挂着音乐（游戏原声、广播剧 CD…）而没有角色时，两边都用不上：猜歌只读动画，
 * CEE 只经由角色读作品。
 */
export const hasRelationMaterial = (lists: RelationLists, subjectType: number): boolean =>
  lists.characterRows.length > 0 || (keepsMusic(subjectType) && musicIdsOf(lists).length > 0);

/**
 * 只看两张清单时的预判：作品类型要等详情才知道，这里先按「可能是动画」放行带音乐的，
 * 两样都没有的直接裁掉，省下一次详情请求。
 */
export const mayHaveRelationMaterial = (lists: RelationLists): boolean =>
  hasRelationMaterial(lists, ANIME_SUBJECT_TYPE);

const hasCharacter = (db: Database, characterId: number): boolean =>
  db.query("SELECT 1 FROM characters WHERE id=?").get(characterId) !== null;

const hasMusicLink = (db: Database, subjectId: number, musicId: number): boolean =>
  db
    .query("SELECT 1 FROM subject_music_relations WHERE subject_id=? AND music_id=?")
    .get(subjectId, musicId) !== null;

/**
 * 并发抓取缺失的详情（并发窗口受限）：作品常有数十个角色，串行会拖到天亮。
 * 只抓库里还没有的角色、该作品还没关联的音乐——更新器反复核对同一部作品时不重复拉详情。
 * 音乐只给动画抓（见 `hasRelationMaterial`）：没抓详情的音乐，写库时也不会落关联。
 * 任何一个失败都整体抛出；等其余任务落定再抛，避免失败之后还有请求在占用额度。
 */
export async function fetchRelationDetails(
  getJson: FetchJson,
  db: Database,
  subject: { id: number; type: number },
  lists: RelationLists
): Promise<RelationDetails> {
  const subjectId = subject.id;
  const queue = new PQueue({ concurrency: BANGUMI_DISCOVERY_CONCURRENCY });
  const characterDetails = new Map<number, ApiCharacter>();
  const musicDetails = new Map<number, ApiSubject | null | undefined>();
  const requested = new Set<number>();
  const jobs: Array<Promise<void>> = [];
  for (const row of lists.characterRows) {
    const characterId = positiveId(row.id);
    if (characterId === undefined || requested.has(characterId)) continue;
    requested.add(characterId);
    if (hasCharacter(db, characterId)) continue;
    jobs.push(
      queue.add(async () => {
        const detail = await getJson<ApiCharacter>(`/v0/characters/${characterId}`);
        if (detail) characterDetails.set(characterId, detail);
      })
    );
  }
  for (const musicId of keepsMusic(subject.type) ? musicIdsOf(lists) : []) {
    if (hasMusicLink(db, subjectId, musicId)) {
      musicDetails.set(musicId, undefined);
      continue;
    }
    jobs.push(
      queue.add(async () => {
        musicDetails.set(musicId, await getJson<ApiSubject>(`/v0/subjects/${musicId}`));
      })
    );
  }
  const settled = await Promise.allSettled(jobs);
  for (const item of settled) if (item.status === "rejected") throw item.reason;
  return { characterDetails, musicDetails };
}

/** 写库（须在调用方的事务内）：补角色、核对角色身份并补音乐关联。 */
export function writeRelations(
  db: Database,
  subjectId: number,
  lists: RelationLists,
  details: RelationDetails
): RelationWrite {
  const characters = writeCharacters(db, subjectId, lists, details);
  return { ...characters, musicLinks: writeMusicRelations(db, subjectId, lists, details) };
}

/** 角色：只补库中没有的，已有角色不动（它们的详情由各自的作品覆盖）。 */
function writeCharacters(
  db: Database,
  subjectId: number,
  lists: RelationLists,
  details: RelationDetails
): Omit<RelationWrite, "musicLinks"> {
  const insertedCharacterIds: number[] = [];
  const confirmed: number[] = [];
  let characterLinks = 0;
  for (const [order, row] of lists.characterRows.entries()) {
    const characterId = positiveId(row.id);
    if (characterId === undefined) continue;
    const detail = details.characterDetails.get(characterId);
    if (detail && !hasCharacter(db, characterId)) {
      // 角色详情没有中文名字段，与构建脚本一样只能从 infobox 取。
      const nameCn = infoboxField(detail.infobox, ["简体中文名", "中文名"])[0] ?? "";
      const characterAliases = infoboxField(detail.infobox, ["别名"]);
      db.query("INSERT INTO characters VALUES (?,?,?,?,?,?,?,?,?)").run(
        characterId,
        Number(detail.type ?? row.type ?? 0),
        String(detail.name ?? ""),
        nameCn,
        detail.gender === "male" || detail.gender === "female" ? detail.gender : "?",
        JSON.stringify(characterAliases),
        String(detail.summary ?? ""),
        Number(detail.stat?.comments ?? 0),
        Number(detail.stat?.collects ?? 0)
      );
      insertedCharacterIds.push(characterId);
    } else if (!hasCharacter(db, characterId)) {
      // 上游已无此角色（404）且库里也没有：不建指向不存在角色的关联。
      continue;
    }
    const role = characterRelationType(row.relation);
    if (role) confirmed.push(characterId);
    characterLinks += db
      .query(
        `INSERT INTO character_subject_relations VALUES (?,?,?,?)
        ON CONFLICT(character_id,subject_id) DO UPDATE SET
          relation_type=excluded.relation_type, relation_order=excluded.relation_order
        WHERE excluded.relation_type<>0 AND (relation_type<>excluded.relation_type OR relation_order<>excluded.relation_order)`
      )
      .run(characterId, subjectId, role, order).changes;
  }
  restoreCast(db, subjectId, confirmed);
  return { insertedCharacterIds, characterLinks };
}

/** 关联音乐：连曲目一起带出来（猜歌的出题素材）。返回新增的关联数。 */
function writeMusicRelations(
  db: Database,
  subjectId: number,
  lists: RelationLists,
  details: RelationDetails
): number {
  if (!details.musicDetails.size) return 0;
  ensureMusicRelationIndex(db);
  // 原名是上游原始字段。单独按音乐编号保留有译名的条目，让已有基线也能在例行刷新时补齐。
  db.run(
    "CREATE TABLE IF NOT EXISTS music_original_titles (music_id INTEGER PRIMARY KEY, title TEXT NOT NULL)"
  );
  const saveOriginal = db.query(
    `INSERT INTO music_original_titles (music_id, title)
       SELECT music_id, ? FROM subject_music_relations
       WHERE subject_id = ? AND music_id = ? AND title <> ?
       ON CONFLICT(music_id) DO UPDATE SET title = excluded.title
       WHERE title <> excluded.title`
  );
  let added = 0;
  for (const [order, row] of lists.relationRows.entries()) {
    if (Number(row.type) !== MUSIC_SUBJECT_TYPE) continue;
    const musicId = positiveId(row.id);
    if (musicId === undefined || !details.musicDetails.has(musicId)) continue;
    const music = details.musicDetails.get(musicId);
    const original = String(music?.name || row.name || "").trim();
    if (music === undefined) {
      if (original) saveOriginal.run(original, subjectId, musicId, original);
      continue;
    }
    const title = String(music?.name_cn || music?.name || row.name_cn || row.name || "");
    if (!title) continue;
    const relationType = MUSIC_RELATIONS[String(row.relation ?? "")] ?? OTHER_MUSIC_RELATION;
    added += db
      .query("INSERT OR IGNORE INTO subject_music_relations VALUES (?,?,?,?,?,?,?)")
      .run(
        subjectId,
        musicId,
        relationType,
        order,
        title,
        infoboxField(music?.infobox, ["艺术家", "歌手", "演唱"]).join("、") || null,
        MUSIC_KINDS[relationType] ?? "theme"
      ).changes;
    if (original && original !== title) saveOriginal.run(original, subjectId, musicId, original);
  }
  return added;
}
