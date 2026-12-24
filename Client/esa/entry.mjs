import { shellKey } from "./shell-key.mjs";
import { shells } from "./shells.generated.mjs";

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
