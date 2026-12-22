import { expect, test } from "bun:test";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("BO3 survives OS kill after game advance commits before organizer ACK", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-series-crash-"));
  const db = join(dir, "synthetic.sqlite"),
    mark = join(dir, "committed.json");
  const child = (mode: string) =>
    Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "fixtures", "CEEPrivateSeriesCrash.ts"),
        db,
        mark,
        mode,
      ],
      { stdout: "pipe", stderr: "pipe" }
    );
  const w = child("writer");
  try {
    const until = Date.now() + 8_000;
    while (!existsSync(mark) && w.exitCode === null && Date.now() < until) await Bun.sleep(25);
    if (!existsSync(mark)) {
      w.kill("SIGKILL");
      await w.exited;
      throw Error(
        "writer did not reach postcommit barrier: " + (await new Response(w.stderr).text())
      );
    }
    w.kill("SIGKILL");
    await w.exited;
    const r = child("reader");
    const exit = await r.exited;
    if (exit !== 0) throw Error("fresh process failed: " + (await new Response(r.stderr).text()));
    const result = JSON.parse(await new Response(r.stdout).text());
    expect(result).toEqual({
      recovered: [1, 0],
      game: 2,
      final: [2, 0],
      oldRejected: true,
      bpPreserved: true,
    });
    console.info("synthetic crash result", result);
  } finally {
    if (w.exitCode === null) {
      w.kill("SIGKILL");
      await w.exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);
