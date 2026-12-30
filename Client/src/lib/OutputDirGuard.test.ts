import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  OUTPUT_MARKER,
  OUTPUT_PREFIX,
  assertSafeOutputDir,
} from "../../scripts/output-dir-guard.mjs";

describe("截图脚本的输出目录护栏", () => {
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "output-dir-guard-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("拒绝工作区自身、祖先与越界路径", () => {
    for (const target of [".", "", "..", "../sibling", "a/../.."])
      expect(() => assertSafeOutputDir(root, target)).toThrow(/内部的子目录/);
  });

  it("拒绝已存在、名字不对且没有标记文件的目录（例如源码目录）", async () => {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "App.tsx"), "export {}");
    expect(() => assertSafeOutputDir(root, "src")).toThrow(/拒绝清空/);
  });

  it("拒绝联接本身、联接下已存在和将创建的目录，连回工作区也不例外", async () => {
    const alias = `${OUTPUT_PREFIX}-linked`;
    await mkdir(join(root, "assets"));
    await mkdir(join(root, "assets", OUTPUT_PREFIX));
    await symlink(
      join(root, "assets"),
      join(root, alias),
      process.platform === "win32" ? "junction" : "dir"
    );
    for (const target of [alias, join(alias, OUTPUT_PREFIX), join(alias, "new")])
      expect(() => assertSafeOutputDir(root, target)).toThrow(/链接|联接/);
  });

  it("文件名碰巧和截图目录同名，或标记是目录时也不能清空", async () => {
    await writeFile(join(root, OUTPUT_PREFIX), "原文件");
    await mkdir(join(root, "other", OUTPUT_MARKER), { recursive: true });
    expect(() => assertSafeOutputDir(root, OUTPUT_PREFIX)).toThrow(/目录/);
    expect(() => assertSafeOutputDir(root, "other")).toThrow(/拒绝清空/);
  });

  it("放行约定前缀的目录、带标记文件的目录与尚不存在的目录", async () => {
    await mkdir(join(root, `${OUTPUT_PREFIX}-ab`));
    await mkdir(join(root, "custom"));
    await writeFile(join(root, "custom", OUTPUT_MARKER), "");
    expect(assertSafeOutputDir(root, `${OUTPUT_PREFIX}-ab`)).toBe(
      join(root, `${OUTPUT_PREFIX}-ab`)
    );
    expect(assertSafeOutputDir(root, "custom")).toBe(join(root, "custom"));
    expect(assertSafeOutputDir(root, "fresh")).toBe(join(root, "fresh"));
  });
});
