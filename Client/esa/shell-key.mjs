const publicPages = new Set([
  "/",
  "/whoisfaker",
  "/songuessr",
  "/cee",
  "/abouts",
  "/abouts/changelog",
  "/abouts/privacy",
  "/abouts/terms",
]);
const runtimePages = new Set([
  "/admin",
  "/status",
  "/songuessr/solo",
  "/cee/ranked",
  "/animecharguessr",
]);
const ROOM = /^\/(whoisfaker|songuessr|cee)\/room\/[^/]+$/;
const REPLAY = /^\/replay\/[^/]+$/;
/** 赛事大厅、某个赛事的各个页签（管理页再分几块）、其中一场对局与它的直播画面。 */
const TOURNAMENT =
  /^\/cee\/tournament(?:\/[^/]+(?:\/match\/[^/]+(?:\/screen)?|\/[^/]+(?:\/[^/]+)?)?)?$/;

/** 这个路径该用哪一份静态外壳；不是站内页面时为 null，由入口回 404。 */
export function shellKey(pathname) {
  const normalized = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  if (publicPages.has(normalized)) return normalized;
  if (runtimePages.has(normalized) || REPLAY.test(normalized) || TOURNAMENT.test(normalized))
    return "@runtime";
  const room = ROOM.exec(normalized);
  return room ? "@room/" + room[1] : null;
}
