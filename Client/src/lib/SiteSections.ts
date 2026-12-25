import { GAME_ROUTES, SITE_PAGE_ENTRIES } from "@bakagame/shared/values";

/**
 * 站内路径换成站长认得的板块名，后台的浏览排行与反馈来源共用。
 * 访问统计已经在服务端归并过（房号、筛选参数都折掉了），反馈里存的是原始路径，两种都认。
 */
const NAMES: Record<string, string> = {
  [SITE_PAGE_ENTRIES.home.path]: "首页",
  [GAME_ROUTES.faker.base]: "谁是卧底大厅",
  [`${GAME_ROUTES.faker.base}/room`]: "谁是卧底房间",
  [GAME_ROUTES.song.base]: "猜歌大厅",
  [`${GAME_ROUTES.song.base}/room`]: "猜歌房间",
  [`${GAME_ROUTES.song.base}/solo`]: "猜歌单人",
  [GAME_ROUTES.cee.base]: "那个游戏大厅",
  [`${GAME_ROUTES.cee.base}/room`]: "那个游戏房间",
  [SITE_PAGE_ENTRIES.abouts.path]: "关于页",
  [SITE_PAGE_ENTRIES.changelog.path]: "更新日志",
  [SITE_PAGE_ENTRIES.privacy.path]: "隐私说明",
  [SITE_PAGE_ENTRIES.terms.path]: "用户条款",
  "/status": "服务状态",
  "/admin": "管理后台",
};

/** 认不出的路径给 null，由调用处决定归进「其它」还是干脆不写。 */
export const siteSectionOf = (path: string): string | null => {
  const [section, child] = (path.split(/[?#]/)[0] ?? "").toLowerCase().split("/").filter(Boolean);
  if (!section) return path.startsWith("/") ? NAMES["/"] : null;
  return NAMES[`/${section}/${child}`] ?? NAMES[`/${section}`] ?? null;
};

/** 按板块名合并并从多到少排好；认不出的合成一条「其它」，数量再多也排在最后。 */
export const sectionViews = (pages: ReadonlyArray<{ path: string; views: number }>) => {
  const totals = new Map<string, number>();
  let other = 0;
  for (const { path, views } of pages) {
    const name = siteSectionOf(path);
    if (name) totals.set(name, (totals.get(name) ?? 0) + views);
    else other += views;
  }
  const known = [...totals]
    .map(([name, views]) => ({ name, views }))
    .sort((a, b) => b.views - a.views);
  return other > 0 ? [...known, { name: "其它", views: other }] : known;
};
