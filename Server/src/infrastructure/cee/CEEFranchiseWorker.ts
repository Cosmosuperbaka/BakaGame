// ==================== 推算作品系列的一次性线程 ====================
// 要把整个番组库过一遍，得算几秒：不放进数据线程，免得那几秒里搜索和出题都没反应。算完交回就结束。
import { openDataset } from "../OpenDataset";
import { readCEEFranchises } from "./CEEFranchiseReader";

declare const self: Worker;

self.onmessage = ({ data: dbPath }: MessageEvent<string>) => {
  const db = openDataset(dbPath, true);
  try {
    const table = readCEEFranchises(db);
    self.postMessage(table, [table.characters.buffer, table.franchises.buffer]);
  } finally {
    db.close();
  }
};
