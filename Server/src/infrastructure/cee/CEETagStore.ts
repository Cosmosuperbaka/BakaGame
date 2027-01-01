import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { AppError } from "../../domain/Errors";

export type ExtraTagRow = [
  characterId: number,
  sectionPosition: number,
  tagPosition: number,
  section: string,
  tag: string,
];
export interface TagSnapshot {
  roles?: { version: string; entries: Array<[number, string[]]> };
  extras: Array<{ id: number; version: string; rows: ExtraTagRow[] }>;
}

/** 角色标签的整组写入：增量应用与整表重建；事务内同步完成。 */
export class CEETagStore {
  constructor(private readonly db: Database) {}

  // 位点跟随数据集备份和恢复。还要校验实际行，防止单表导入后误认成最新版本。
  private ensureVersions(): void {
    this.db.run(`CREATE TABLE IF NOT EXISTS cee_tag_versions (
      subject_id INTEGER PRIMARY KEY, version TEXT NOT NULL, digest TEXT NOT NULL
    )`);
  }

  private digest(subjectId: number): string {
    const row = subjectId
      ? this.db
          .query<{ data: string }, [number]>(
            `
          SELECT json_group_array(json_array(character_id,section_position,tag_position,section,tag)) AS data
          FROM (SELECT * FROM character_extra_tags WHERE subject_id=?
            ORDER BY character_id,section_position,tag_position)`
          )
          .get(subjectId)
      : this.db
          .query<{ data: string }, []>(
            `
          SELECT json_group_array(json_array(character_id,position,tag)) AS data
          FROM (SELECT * FROM character_tags ORDER BY character_id,tag)`
          )
          .get();
    return createHash("sha256").update(row!.data).digest("hex");
  }

  readTagVersion(subjectId: number): string | undefined {
    this.ensureVersions();
    const row = this.db
      .query<{ version: string; digest: string }, [number]>(
        "SELECT version,digest FROM cee_tag_versions WHERE subject_id=?"
      )
      .get(subjectId);
    return row && row.digest === this.digest(subjectId) ? row.version : undefined;
  }

  private saveVersion(subjectId: number, version: string): void {
    this.ensureVersions();
    this.db
      .query("INSERT OR REPLACE INTO cee_tag_versions VALUES (?,?,?)")
      .run(subjectId, version, this.digest(subjectId));
  }

  /** 同版普通、专属标签一起提交。普通词表只重写内容或顺序有变化的角色。 */
  applyTagSnapshot(snapshot: TagSnapshot): { replaced: number; removed: number } {
    return this.db.transaction(() => {
      const changed: Array<[number, string[]]> = [];
      let removed: number[] = [];
      if (snapshot.roles) {
        const existing = new Map(
          this.db
            .query<{ id: number; tags: string }, []>(
              `SELECT character_id AS id,json_group_array(tag ORDER BY position) AS tags
               FROM character_tags GROUP BY character_id`
            )
            .all()
            .map((row) => [row.id, row.tags])
        );
        for (const [id, tags] of snapshot.roles.entries) {
          if (!tags.length) continue;
          if (existing.get(id) !== JSON.stringify(tags)) changed.push([id, tags]);
          existing.delete(id);
        }
        removed = [...existing.keys()];
        this.applyTagChanges(changed, removed, snapshot.roles.version);
      }
      for (const { id, version, rows } of snapshot.extras) {
        if (!rows.length) throw new AppError("BANGUMI_DATA_INVALID", "不能写入空游戏标签");
        this.db.query("DELETE FROM character_extra_tags WHERE subject_id=?").run(id);
        const insert = this.db.query("INSERT INTO character_extra_tags VALUES (?,?,?,?,?,?)");
        for (const [character, sectionIndex, tagIndex, section, tag] of rows)
          insert.run(character, id, sectionIndex, tagIndex, section, tag);
        this.saveVersion(id, version);
      }
      return { replaced: changed.length, removed: removed.length };
    })();
  }

  /**
   * 应用角色标签增量（上游 CCB-TagsCI 的 diff）。
   *
   * 同一角色的标签是**一整组**：`position` 是它在 id_tags 数组里的下标，原版按
   * `slice(0, characterTagNum)` 取前若干个，所以只能整组替换、不能逐条增删（会错位）。
   * `removed` 必须一起处理，否则留下指向不存在角色的悬空行。
   */
  applyTagChanges(replaced: Array<[number, string[]]>, removed: number[], version?: string): void {
    const apply = this.db.transaction(() => {
      for (const [characterId, tags] of replaced) {
        this.db.query("DELETE FROM character_tags WHERE character_id=?").run(characterId);
        tags.forEach((tag, position) => {
          this.db
            .query("INSERT OR IGNORE INTO character_tags VALUES (?,?,?)")
            .run(characterId, position, tag);
        });
      }
      for (const characterId of removed) {
        this.db.query("DELETE FROM character_tags WHERE character_id=?").run(characterId);
      }
      if (version) this.saveVersion(0, version);
    });
    apply();
  }

  /**
   * 用全量产物整表重建角色标签：增量基线对不上时的唯一安全出路。
   * 单事务内先清后灌，任何一步失败都整体回滚，不会留下半张标签表。
   */
  replaceAllTags(entries: Array<[number, string[]]>, version?: string): void {
    const insert = this.db.query("INSERT OR IGNORE INTO character_tags VALUES (?,?,?)");
    this.db.transaction(() => {
      this.db.query("DELETE FROM character_tags").run();
      for (const [characterId, tags] of entries) {
        tags.forEach((tag, position) => insert.run(characterId, position, tag));
      }
      if (version) this.saveVersion(0, version);
    })();
  }
}
