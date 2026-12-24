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

/** 这个路径该用哪一份静态外壳；不是站内页面时为 null，由入口回 404。 */
export function shellKey(pathname) {
  const normalized = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  if (publicPages.has(normalized)) return normalized;
  if (runtimePages.has(normalized) || REPLAY.test(normalized)) return "@runtime";
  const room = ROOM.exec(normalized);
  return room ? "@room/" + room[1] : null;
}
