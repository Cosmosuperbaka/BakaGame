import type { AdminBangumiMirrorStatus } from "@bakagame/shared";

// 与其余后台假数据同一个「现在」：2027-01-01 12:00（北京时间）。
const NOW = Date.UTC(2027, 0, 1, 4);
const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;

/** 各项正常：刷新、每日任务与索引都在预期时长内。 */
export const MIRROR_HEALTHY: AdminBangumiMirrorStatus = {
  generatedAt: NOW,
  role: "writer",
  dataset: {
    subjects: 36342,
    characters: 223204,
    refreshed: 36342,
    pendingIndex: 0,
    latestRefreshAt: NOW - 5 * 60_000,
    baselineAt: NOW - 30 * DAY,
    failingSubjects: 13,
    latestSubjectDate: "2026-12-31",
    fileUpdatedAt: NOW - 5 * 60_000,
    maintenance: [
      {
        task: "backup",
        finishedAt: NOW - 8 * HOUR,
        ok: true,
        summary: "已备份",
        error: null,
      },
      {
        task: "discovery",
        finishedAt: NOW - 8 * HOUR,
        ok: true,
        summary: "新收录 42 部作品",
        error: null,
      },
    ],
  },
  updater: {
    running: true,
    paused: false,
    rate: 14.5,
    players: 2,
    startedAt: NOW - 12 * HOUR,
    lastRound: { at: NOW - 60_000, refreshed: 1, error: null },
  },
  schedule: { nextDailyAt: NOW + 16 * HOUR, tagDiffConfigured: false },
  provider: {
    mode: "local",
    retryAt: null,
    degradedCount: 0,
    lastDegradedAt: null,
    lastErrorCode: null,
  },
  search: {
    configured: true,
    healthy: true,
    subjects: 36342,
    characters: 223204,
    isIndexing: false,
  },
  alerts: [],
};

/** 超过预期时长没有更新，且最近一次发现失败。 */
export const MIRROR_STALE: AdminBangumiMirrorStatus = {
  ...MIRROR_HEALTHY,
  dataset: {
    ...MIRROR_HEALTHY.dataset!,
    latestRefreshAt: NOW - 3 * DAY,
    pendingIndex: 128,
    maintenance: [
      MIRROR_HEALTHY.dataset!.maintenance[0],
      {
        task: "discovery",
        finishedAt: NOW - 2 * DAY,
        ok: false,
        summary: "收录失败",
        error: "新条目搜索失败：HTTP 503",
      },
      {
        task: "tagDiff",
        finishedAt: NOW - HOUR,
        ok: false,
        summary: "更新失败",
        error: "拉取标签增量失败：HTTP 502",
      },
    ],
  },
  schedule: { ...MIRROR_HEALTHY.schedule, tagDiffConfigured: true },
  alerts: [
    { level: "warning", code: "refresh_stale", message: "作品资料已经 3 天没有更新过" },
    {
      level: "error",
      code: "discovery_failed",
      message: "「收录新作品」上次没有成功：新条目搜索失败：HTTP 503",
    },
    { level: "warning", code: "discovery_stale", message: "「收录新作品」已经 2 天没有运行" },
    {
      level: "error",
      code: "tagDiff_failed",
      message: "「更新角色标签」上次没有成功：拉取标签增量失败：HTTP 502",
    },
  ],
};

/** 本地数据与搜索都不可用，查询已降级到网络回源。 */
export const MIRROR_DEGRADED: AdminBangumiMirrorStatus = {
  ...MIRROR_HEALTHY,
  dataset: null,
  updater: { ...MIRROR_HEALTHY.updater!, running: false },
  provider: {
    mode: "remote",
    retryAt: NOW + 4 * 60_000,
    degradedCount: 3,
    lastDegradedAt: NOW - 60_000,
    lastErrorCode: "BANGUMI_DATA_UNAVAILABLE",
  },
  search: { configured: true, healthy: false, subjects: null, characters: null, isIndexing: false },
  alerts: [
    {
      level: "error",
      code: "local_degraded",
      message: "本站的作品资料暂时用不了，正在直接向 Bangumi 查询，会慢一些",
    },
    { level: "error", code: "dataset_unavailable", message: "作品资料库读不出来" },
    { level: "error", code: "updater_stopped", message: "自动更新停了" },
    {
      level: "error",
      code: "search_unhealthy",
      message: "作品和角色搜索连不上，玩家可能搜不出结果",
    },
  ],
};

/** 只读分片：不跑更新器和维护任务，搜索未配置。 */
export const MIRROR_READER: AdminBangumiMirrorStatus = {
  ...MIRROR_HEALTHY,
  role: "reader",
  dataset: { ...MIRROR_HEALTHY.dataset!, latestRefreshAt: null, maintenance: [] },
  updater: null,
  schedule: { nextDailyAt: null, tagDiffConfigured: false },
  search: {
    configured: false,
    healthy: false,
    subjects: null,
    characters: null,
    isIndexing: false,
  },
};
