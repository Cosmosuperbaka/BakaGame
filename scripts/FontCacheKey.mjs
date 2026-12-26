import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";

// 只追踪字体工具安装时使用的包、完整性摘要和依赖边。将来遇到补丁、别名、
// 未知锁格式或无法还原的依赖时，改用整份锁文件，宁可多构建一次也不误复用。
function toolchain(lock, toolVersions) {
  if (lock.lockfileVersion !== "9.0" || lock.patchedDependencies) return lock;
  const packages = new Map();
  const visit = (name, version) => {
    const key = `${name}@${version}`;
    if (packages.has(key)) return true;
    const pkg = lock.packages?.[key];
    const snapshot = lock.snapshots?.[key];
    if (!pkg?.resolution?.integrity || !snapshot) return false;
    packages.set(key, { pkg, snapshot });
    return [snapshot.dependencies, snapshot.optionalDependencies].every((dependencies) =>
      Object.entries(dependencies ?? {}).every(([dependency, target]) => visit(dependency, target))
    );
  };
  for (const [name, specifier] of Object.entries(toolVersions)) {
    const entry = lock.importers?.Client?.devDependencies?.[name];
    if (!entry || entry.specifier !== specifier || !visit(name, entry.version)) return lock;
  }
  return [...packages];
}

export function fontCacheKey({ inputHash, toolVersions }, lock) {
  return createHash("sha256")
    .update(JSON.stringify([inputHash, toolchain(lock, toolVersions)]))
    .digest("hex");
}

if (import.meta.main) {
  const { computeFontInputs } = await import("../Client/scripts/build-fonts.mjs");
  const lock = parse(await readFile(new URL("../pnpm-lock.yaml", import.meta.url), "utf8"));
  console.log(`key=${fontCacheKey(await computeFontInputs(), lock)}`);
}
