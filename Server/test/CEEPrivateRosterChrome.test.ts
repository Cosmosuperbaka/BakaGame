import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { createAccountTestApp } from "./AccountFixtures";

const run = process.env.CEE_ROSTER_CHROME === "1" ? test : test.skip;
const client = fileURLToPath(new URL("../../Client/", import.meta.url));

run(
  "real Chrome: site-authenticated organizer registration, review and sealed roster",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "bakagame-roster-chrome-"));
    chmodSync(dir, 0o700);
    const store = createCEEPrivateMatchProvisionStore(join(dir, "provision.sqlite"));
    const dist = resolve(client, "dist");
    let fixture: ReturnType<typeof createAccountTestApp> | undefined;
    let child: ReturnType<typeof Bun.spawn> | undefined;
    const listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname.startsWith("/api/"))
          return fixture?.app.handle(request) ?? new Response(null, { status: 503 });
        const requested = resolve(dist, "." + pathname);
        if (requested !== dist && requested.startsWith(dist + sep)) {
          const file = Bun.file(requested);
          if (await file.exists()) return new Response(file);
        }
        if (!pathname.includes(".") || pathname === "/")
          return new Response(Bun.file(join(dist, "index.html")));
        return new Response(null, { status: 404 });
      },
    });
    const origin = "http://127.0.0.1:" + listener.port;
    const allowed = new Set<string>();
    try {
      fixture = createAccountTestApp({
        clientUrl: origin,
        privateTournament: {
          store,
          mayCreate: (id) => allowed.has(id),
          dispose: () => store.close(),
        },
      });
      const cookies: string[] = [];
      for (const qq of ["10001", "20002", "30003", "40004"]) {
        const session = await fixture.signIn(qq);
        expect(session.response.status).toBe(200);
        expect(session.cookie).toContain("bakagame.session_token=");
        cookies.push(session.cookie);
      }
      const ownerId = await fixture.service.currentUserId(new Headers({ cookie: cookies[0] }));
      if (!ownerId) throw new Error("Missing organizer identity");
      allowed.add(ownerId);
      const node = Bun.which("node");
      if (!node) throw new Error("Missing Node.js");
      const browserProcess = Bun.spawn([node, "scripts/cee-private-roster-chrome.mjs"], {
        cwd: client,
        stdin: "pipe",
        stdout: "inherit",
        stderr: "inherit",
      });
      child = browserProcess;
      await browserProcess.stdin.write(JSON.stringify({ origin, cookies }));
      await browserProcess.stdin.end();
      expect(await browserProcess.exited).toBe(0);
    } finally {
      if (child && child.exitCode === null) child.kill();
      await listener.stop(true);
      if (fixture) await fixture.dispose();
      else store.close();
      if (resolve(dir).startsWith(resolve(tmpdir()) + sep + "bakagame-roster-chrome-"))
        rmSync(dir, { recursive: true, force: true });
    }
  },
  90_000
);
