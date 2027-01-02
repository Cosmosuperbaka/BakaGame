import { ceeRelations } from "./CEEAppearanceAccess";
import type { Database } from "bun:sqlite";
import {
  deriveCEEFranchises,
  type CEEFranchiseRole,
  type CEEFranchiseSubject,
} from "../../domain/CEEFranchises";
import type { SubjectRow } from "./Rows";
import { ceeSubjects } from "./CEESubjectAccess";

/** 每个角色属于哪个作品系列。编号用整型数组存，跨线程移交时不用复制。 */
export interface CEEFranchiseTable {
  /** 升序的角色编号，与 `franchises` 逐项对应。 */
  readonly characters: Int32Array<ArrayBuffer>;
  readonly franchises: Int32Array<ArrayBuffer>;
  readonly names: ReadonlyMap<number, string>;
}
interface RoleRow {
  character_id: number;
  subject_id: number;
  relation_type: number;
}
/** 角色在作品里的身份：主角、配角算登场，其余（客串、闲角、旁白等）只在没有别的登场时才看。 */
const MAIN_ROLE = 1;
const SUPPORT_ROLE = 2;
/**
 * 一次读这么多，读进内存就放掉读锁再算。数据线程每天要往同一个文件里写，边读边算的话它得干等一两秒，
 * 搜索和出题跟着停。
 */
const PAGE = 1_000;

type FranchiseSubjectRow = Pick<
  SubjectRow,
  "id" | "name" | "name_cn" | "raw_tags" | "meta_tags" | "heat"
> & { aliases: string };
function* readSubjects(db: Database): Generator<CEEFranchiseSubject> {
  // 角色歌、原声集之类的音乐条目人人都有，不能说明系列。
  const query = db.query<FranchiseSubjectRow, [number, number]>(
    `SELECT id, name, name_cn, aliases, raw_tags, meta_tags, heat FROM ${ceeSubjects(db)}
     WHERE type <> 3 AND id > ? ORDER BY id LIMIT ?`
  );
  for (let rows = query.all(0, PAGE); rows.length > 0; rows = query.all(rows.at(-1)!.id, PAGE))
    for (const row of rows)
      yield {
        id: row.id,
        label: row.name_cn || row.name,
        names: [row.name, row.name_cn, ...(JSON.parse(row.aliases) as string[])],
        tags: JSON.parse(row.raw_tags) as Record<string, number>,
        metaTags: JSON.parse(row.meta_tags) as string[],
        heat: row.heat,
      };
}
function* readRoles(db: Database): Generator<CEEFranchiseRole> {
  const { last } = db
    .query<{ last: number | null }, []>(
      "SELECT max(character_id) AS last FROM character_subject_relations"
    )
    .get()!;
  const query = db.query<RoleRow, [number, number]>(
    `SELECT r.character_id, r.subject_id, r.relation_type
     FROM ${ceeRelations(db)} r JOIN ${ceeSubjects(db)} s ON s.id = r.subject_id
     WHERE s.type <> 3 AND r.character_id BETWEEN ? AND ?
     ORDER BY r.relation_type > ${SUPPORT_ROLE}`
  );
  for (let first = 0; first <= (last ?? -1); first += PAGE) {
    // 主角与配角排在前面，读到客串时已经知道这个角色有没有正经登场过。
    const credited = new Set<number>();
    for (const row of query.all(first, first + PAGE - 1)) {
      if (row.relation_type <= SUPPORT_ROLE) credited.add(row.character_id);
      else if (credited.has(row.character_id)) continue;
      yield {
        characterId: row.character_id,
        subjectId: row.subject_id,
        main: row.relation_type === MAIN_ROLE,
      };
    }
  }
}

export function readCEEFranchises(db: Database): CEEFranchiseTable {
  const { characters, names } = deriveCEEFranchises(readSubjects(db), readRoles(db));
  const entries = [...characters].sort(([a], [b]) => a - b);
  const used = new Set(characters.values());
  return {
    characters: Int32Array.from(entries, ([id]) => id),
    franchises: Int32Array.from(entries, ([, franchise]) => franchise),
    names: new Map([...names].filter(([franchise]) => used.has(franchise))),
  };
}
