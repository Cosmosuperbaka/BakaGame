/**
 * 作品资料库的例行任务。后台列表与提示语共用同一套叫法。
 * 键是写进数据集的任务标识，改动会让既有的运行记录对不上。
 */
export const BANGUMI_MAINTENANCE_LABELS = {
  discovery: "收录新作品",
  backup: "备份资料库",
  tagDiff: "更新角色标签",
} as const;

export type BangumiMaintenanceTask = keyof typeof BANGUMI_MAINTENANCE_LABELS;
