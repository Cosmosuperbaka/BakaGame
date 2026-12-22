import { rosterEnabled, shells } from "./shells.generated.mjs";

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

export function shellKey(pathname) {
  const normalized = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  if (publicPages.has(normalized)) return normalized;
  if (runtimePages.has(normalized)) return "@runtime";
  if (
    rosterEnabled &&
    /^\/private-tools\/cee\/matches\/(?:new|[\w-]{1,128}\/(?:apply|enrollment))$/.test(normalized)
  )
    return "@runtime";
  const room = /^\/(whoisfaker|songuessr|cee)\/room\/[^/]+$/.exec(normalized);
  return room ? "@room/" + room[1] : null;
}

export default {
  fetch(request) {
    const { method } = request;
    if (method !== "GET" && method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const key = shellKey(new URL(request.url).pathname);
    const status = key === null ? 404 : 200;
    const headers = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    };
    if (status === 404 || key?.startsWith("@")) headers["X-Robots-Tag"] = "noindex";
    return new Response(method === "HEAD" ? null : shells[key ?? "@404"], { status, headers });
  },
};
