import { lstatSync, realpathSync, readdirSync, rmSync, rmdirSync, unlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** Never clean a directory outside the test-owned, randomly named direct child. */
export function removeOwnedFixtureDirectory(
  dir: string,
  root: string,
  prefix: string,
  flat = false
) {
  const actual = realpathSync(dir);
  if (
    dirname(actual) !== realpathSync(root) ||
    !basename(actual).startsWith(prefix) ||
    !lstatSync(resolve(dir)).isDirectory()
  )
    throw new Error("Unsafe fixture cleanup directory");
  if (!flat) {
    rmSync(actual, { recursive: true, force: true });
    return;
  }
  for (const file of readdirSync(actual)) unlinkSync(join(actual, file));
  rmdirSync(actual);
}
