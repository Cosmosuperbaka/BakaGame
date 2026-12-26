import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";

it("真实 lint 能拦下 React、共享入口和分块错误，类型规则只管应用源码", { timeout: 35_000 }, () => {
  const root = resolve(import.meta.dirname, "../..");
  const temp = join(root, "test-results");
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, "client-lint-"));
  const write = (file: string, contents: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), contents);
  };
  try {
    mkdirSync(join(cwd, "scripts"));
    for (const file of [".oxlintrc.json", "scripts/lint-contracts.mjs", "tsconfig.app.json"])
      copyFileSync(join(root, file), join(cwd, file));
    write(
      "tsconfig.json",
      JSON.stringify({ files: [], references: [{ path: "./tsconfig.app.json" }] })
    );
    write(
      "src/wrong-name.tsx",
      [
        'import { useState, useEffect } from "react";',
        'import { schema } from "@bakagame/shared";',
        "export const unsafe: any = schema;",
        "export function Sample(p: { on: boolean }) {",
        "  if (p.on) useState(false);",
        "  useEffect(() => console.log(p.on), []);",
        "  return <span>{Date.now()}</span>;",
        "}",
        'export async function load() { Promise.resolve(1); return await import("./Good"); }',
        "export function deep(n: number) {" +
          "if (n) {".repeat(7) +
          "return 1;" +
          "}".repeat(7) +
          "}",
      ].join("\n")
    );
    write(
      "src/Good.ts",
      [
        'import type { X } from "@bakagame/shared";',
        'import { type Y } from "@bakagame/shared";',
        'export { value } from "@bakagame/shared/values";',
        "export type { X, Y };",
        'export const lazy = () => import("@bakagame/shared");',
      ].join("\n")
    );
    write("src/Good.test.ts", 'export const test = await import("./Good");');
    write("e2e/bad-name.ts", "Promise.resolve(1);");
    write("scripts/Bad.mjs", "console.log(window.name); const unused = 1;");

    const require = createRequire(import.meta.url);
    const cli = join(dirname(require.resolve("oxlint/package.json")), "bin/oxlint");
    const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const [command, ...args] = scripts.lint.split(" ");
    expect(command).toBe("oxlint");
    const result = spawnSync(process.execPath, [cli, ...args, "--format=json", "."], {
      cwd,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(result.status, result.error?.message ?? result.stderr).toBe(1);
    const { diagnostics } = JSON.parse(result.stdout) as {
      diagnostics: Array<{ filename: string; code: string }>;
    };
    const rules = (file: string) =>
      diagnostics
        .filter(({ filename }) => filename.replaceAll("\\", "/") === file)
        .map(({ code }) => code)
        .sort();
    expect(rules("src/wrong-name.tsx")).toEqual([
      "check-file(filename-naming-convention)",
      "contracts(no-restricted-imports)",
      "contracts(recover-chunks)",
      "react-hooks-js(exhaustive-deps)",
      "react-hooks-js(purity)",
      "react-hooks-js(rules-of-hooks)",
      "react-refresh(only-export-components)",
      "react-refresh(only-export-components)",
      "react-refresh(only-export-components)",
      "sonarjs(cognitive-complexity)",
      "typescript(no-explicit-any)",
      "typescript(no-floating-promises)",
    ]);
    expect(rules("src/Good.ts")).toEqual([]);
    expect(rules("src/Good.test.ts")).toEqual([]);
    expect(rules("e2e/bad-name.ts")).toEqual(["check-file(filename-naming-convention)"]);
    expect(rules("scripts/Bad.mjs")).toEqual(["eslint(no-undef)", "eslint(no-unused-vars)"]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
