import { resolve } from "node:path";
import tailwind from "@tailwindcss/vite";
import { createServer } from "vite";

const entryId = "cee-private-browser-fixture";
const privateTools = "/private-tools/cee/matches/";

export async function startFixtureVite({ clientDir, cacheDir, host, port, backendPort }) {
  const vite = await createServer({
    root: clientDir,
    configFile: false,
    envDir: false,
    cacheDir,
    resolve: {
      alias: {
        "@bakagame/shared/values": resolve(clientDir, "../Server/src/shared/Values.ts"),
        "@bakagame/shared": resolve(clientDir, "../Server/src/shared/Index.ts"),
        "@": resolve(clientDir, "src"),
      },
    },
    esbuild: { jsx: "automatic" },
    optimizeDeps: {
      noDiscovery: true,
      include: [
        "react",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "react-dom",
        "react-dom/client",
        "react-router",
        "lucide-react",
        "tailwind-merge",
        "clsx",
        "class-variance-authority",
        "@radix-ui/react-select",
        "@radix-ui/react-slot",
        "@radix-ui/react-tooltip",
      ],
    },
    server: {
      host,
      port,
      strictPort: true,
      hmr: false,
      proxy: {
        "/api/cee/private-matches/": { target: `http://${host}:${backendPort}`, ws: true },
      },
    },
    plugins: [
      tailwind(),
      {
        name: entryId,
        resolveId(id) {
          if (id === entryId || id === "virtual:build-info" || id === "virtual:app-version")
            return id;
        },
        load(id) {
          if (id === "virtual:build-info") return "export const currentCommit = 'fixture'";
          if (id === "virtual:app-version") return "export default 'local-fixture'";
          if (id !== entryId) return;
          return [
            'import React from "react";',
            'import {createRoot} from "react-dom/client";',
            'import {createBrowserRouter,RouterProvider} from "react-router";',
            'import "/src/index.css";',
            'import {createCEEPrivateMatchOrganizerRoutes} from "/src/config/CEEPrivateMatchOrganizerRoutes.tsx";',
            'import {CEEPrivateMatchPlayer} from "/src/components/cee/CEEPrivateMatchPlayer.tsx";',
            'const router = createBrowserRouter([...createCEEPrivateMatchOrganizerRoutes(true), {path:"/private-tools/cee/matches/browser-match/player",element:React.createElement(CEEPrivateMatchPlayer,{matchId:"browser-match"})}]);',
            'createRoot(document.getElementById("root")).render(React.createElement(RouterProvider,{router}));',
          ].join("\n");
        },
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (!req.url?.startsWith(privateTools)) return next();
            res.setHeader("Content-Type", "text/html;charset=utf-8");
            res.end(
              `<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/@id/${entryId}"></script>`
            );
          });
        },
      },
    ],
  });
  try {
    await vite.listen();
  } catch (error) {
    await vite.close();
    throw error;
  }
  return vite;
}
