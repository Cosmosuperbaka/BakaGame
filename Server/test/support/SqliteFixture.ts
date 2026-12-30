import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 每例独占目录，连同快照、日志等伴生文件一并回收。 */
export function sqliteDirectory(prefix: string) {
  const path = mkdtempSync(join(tmpdir(), prefix));
  return {
    path,
    [Symbol.dispose]() {
      rmSync(path, { recursive: true, force: true });
    },
  };
}

/** 小型夹具在内存里建表、铺数据，只写出一次。被测代码仍打开独立的真实文件。 */
export function writeSqliteFixture(path: string, seed: (db: Database) => void) {
  const db = new Database(":memory:");
  try {
    db.transaction(() => seed(db))();
    writeFileSync(path, db.serialize());
  } finally {
    db.close();
  }
}
