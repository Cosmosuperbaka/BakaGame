import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/** 组件自带的样式表按需加载，载入先后随用户走过哪些页面而变。 */
const sheets = globSync("src/components/**/*.css").map((file) => ({
  name: path.basename(file),
  // 整条选择器就是一个类的，才算在这份样式表里定义了它。
  classes: new Set(
    Array.from(
      readFileSync(file, "utf8").matchAll(/^\s*\.([a-z][\w-]*)\s*[,{]/gm),
      ([, name]) => name!
    )
  ),
}));

it("同名的类不在两份按需加载的样式表里各写一套：先后一变，样子就跟着变", () => {
  const owners = new Map<string, string[]>();
  for (const { name, classes } of sheets)
    for (const defined of classes) owners.set(defined, [...(owners.get(defined) ?? []), name]);
  expect(owners.size).toBeGreaterThan(0);
  expect([...owners].filter(([, names]) => names.length > 1)).toEqual([]);
});
