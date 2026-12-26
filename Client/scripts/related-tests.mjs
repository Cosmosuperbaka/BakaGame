import { readFileSync } from "node:fs";
import path from "node:path";
import { createVitest } from "vitest/node";

/**
 * 路由与遥测之间存在懒加载环。静态追踪会把几乎每个页面算进同一组；
 * Vitest 记录的是每份用例真正载入的模块，缺记录的测试会自动入选。
 */
export async function relatedClientTests(root, files) {
  const client = path.join(root, "Client");
  const vitest = await createVitest("test", {
    root: client,
    watch: false,
    experimental: { recordDependencies: true },
  });
  try {
    // Vitest 会无条件选中缺记录的新测试。先用不可能的模块名找出它们，
    // 避免新测试把「其它改动没有任何已知依赖」伪装成一次有效命中。
    vitest.config.related = ["\0unrelated-test-input"];
    const unknown = new Set(
      (await vitest.getRelevantTestSpecifications()).map(({ moduleId }) => moduleId)
    );
    const selected = new Set(unknown);
    for (const file of files) {
      const absolute = path.join(root, file).replaceAll("\\", "/");
      if (/\.(test|spec)\.tsx?$/.test(file)) {
        selected.add(absolute);
        continue;
      }
      vitest.config.related = [absolute];
      const specs = await vitest.getRelevantTestSpecifications();
      if (!specs.some(({ moduleId }) => !unknown.has(moduleId)))
        throw new Error(file + " 没有已记录的关联单测");
      for (const spec of specs) selected.add(spec.moduleId);
    }
    // 直接遍历源码树的守卫不会留下模块依赖记录。
    for (const { moduleId } of await vitest.globTestSpecifications()) {
      if (
        /\b(?:readdirSync|globSync|readFileSync|readFile)\s*\(/.test(readFileSync(moduleId, "utf8"))
      )
        selected.add(moduleId);
    }
    return [...selected].map((file) => path.relative(root, file).replaceAll("\\", "/")).sort();
  } finally {
    await vitest.close();
  }
}
