import { expect, test } from "bun:test";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("2000+ native transitions survive OS kill after SQLite commit before guess ACK", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-segment-crash-"));
  const db = join(dir, "synthetic.sqlite"),
    mark = join(dir, "committed.json");
  const child = (mode: string) =>
    Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "fixtures", "CEEPrivateSegmentedCrash.ts"),
        db,
        mark,
        mode,
      ],
      { stdout: "pipe", stderr: "pipe" }
    );
  const w = child("writer");
  try {
    const until = Date.now() + 75_000;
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
    expect(result.total).toBeGreaterThan(2000);
    expect(result.score).toEqual([3, 3]);
    expect(result.receiptReplay).toBe(true);
    console.info("synthetic crash result", result);
  } finally {
    if (w.exitCode === null) {
      w.kill("SIGKILL");
      await w.exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);
