// Developer-only boot for the real application: reuse index.html, main.tsx, router, themes and assets.
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer, loadConfigFromFile } from "vite";

export async function startNativeTournamentPreview({
  clientDir,
  dir,
  port,
  apiPort,
  matchId,
  roles,
  accounts,
  lookupRows,
  origin,
  ttl,
}) {
  const host = "127.0.0.1";
  if (origin !== "http://" + host + ":" + port || !Number.isInteger(apiPort))
    throw Error("Invalid preview endpoint");
  const cname = "bk_local_" + randomBytes(12).toString("hex");
  const roleFor = (headers) => {
    const alias = (headers.cookie ?? "")
      .split(";")
      .map((p) => p.trim())
      .find((p) => p.startsWith(cname + "="))
      ?.slice(cname.length + 1);
    return [...accounts.entries()].find(([, a]) => a.alias === alias)?.[0];
  };
  const setRole = (rsp, role) =>
    rsp.setHeader(
      "set-cookie",
      cname +
        "=" +
        accounts.get(role).alias +
        "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
        ttl * 60
    );
  // Strip all unrelated browser cookies, and send only an in-memory synthetic session for this run.
  const translate = (out, req) => {
    const role = roleFor(req.headers);
    if (role) out.setHeader("cookie", accounts.get(role).cookie);
    else out.removeHeader("cookie");
  };
  const proxy = {
    target: "http://" + host + ":" + apiPort,
    ws: true,
    configure: (p) => {
      p.on("proxyReq", translate);
      p.on("proxyReqWs", translate);
    },
  };
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "development" },
    resolve(clientDir, "vite.config.ts"),
    clientDir
  );
  if (!loaded) throw Error("Missing upstream Vite configuration");
  const offlinePlugins = (await Promise.all(loaded.config.plugins.flat(Infinity))).filter(
    (p) => p && p.name !== "generated-fonts"
  );
  const server = await createServer({
    ...loaded.config,
    root: clientDir,
    configFile: false,
    envDir: false,
    cacheDir: resolve(dir, "vite-cache"),
    define: {
      "import.meta.env.VITE_SERVER_URL": JSON.stringify("same-origin"),
      "import.meta.env.VITE_CEE_TOURNAMENT_ENABLED": JSON.stringify("true"),
      "import.meta.env.VITE_CEE_TOURNAMENT_FEATURED_MATCH": JSON.stringify(matchId),
      "import.meta.env.VITE_CEE_TOURNAMENT_OFFLINE_CATALOG": JSON.stringify("true"),
    },
    server: {
      host,
      port,
      strictPort: true,
      hmr: false,
      proxy: { "/api": proxy, "/.well-known": { target: proxy.target } },
    },
    plugins: [
      ...offlinePlugins,
      {
        name: "isolated-offline-tournament-deny-unknown-api",
        enforce: "pre",
        configureServer(s) {
          s.middlewares.use(async (req, res, next) => {
            const path = (req.url ?? "").split("?")[0],
              deny = (code = 404) => {
                res.writeHead(code, { "Cache-Control": "no-store" });
                res.end();
              };
            if (req.headers.host !== host + ":" + port) return deny();
            if (path === "/__cee-preview/catalog.json" && req.method === "GET") {
              res.setHeader("content-type", "application/json;charset=utf-8");
              res.setHeader("cache-control", "private, no-store");
              res.end(JSON.stringify(lookupRows));
              return;
            }
            if (path === "/__cee-preview/" && req.method === "GET") {
              res.writeHead(200, {
                "content-type": "text/html;charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Security-Policy":
                  "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
                "Referrer-Policy": "same-origin",
              });
              res.end(
                '<!doctype html><html lang="zh-CN"><title>本地测试账号</title><main><h1>本地测试账号</h1><p>仅用于本机多浏览器测试。选择后返回原站首页。</p><form method="post" action="/__cee-preview/role">' +
                  Object.entries(roles)
                    .map(
                      ([role, label]) =>
                        '<button name="role" value="' + role + '">' + label + "</button>"
                    )
                    .join(" ") +
                  "</form></main></html>"
              );
              return;
            }
            if (path === "/__cee-preview/role") {
              if (
                req.method !== "POST" ||
                req.headers.origin !== origin ||
                req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded"
              )
                return deny(403);
              let body = "";
              for await (const chunk of req) {
                body += chunk;
                if (body.length > 64) return deny(400);
              }
              const params = new URLSearchParams(body),
                role = params.get("role");
              if ([...params].length !== 1 || !Object.hasOwn(roles, role)) return deny(400);
              setRole(res, role);
              res.writeHead(303, { location: "/", "cache-control": "no-store" });
              res.end();
              return;
            }
            if (path === "/" && req.method === "GET" && !roleFor(req.headers)) setRole(res, "red");
            if (
              path.startsWith("/api/") &&
              !path.startsWith("/api/cee/private-matches/") &&
              !path.startsWith("/api/cee/organizer-matches") &&
              !/^\/api\/cee\/tournament-events(?:\/|$)/u.test(path) &&
              path !== "/api/rpc/account/me"
            )
              return deny();
            next();
          });
        },
      },
    ],
  });
  try {
    await server.listen();
  } catch (e) {
    await server.close();
    throw e;
  }
  return server;
}
