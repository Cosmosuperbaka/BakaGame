import { lstatSync } from "node:fs";
import path from "node:path";

/** 脚本在自己产出的目录里放的标记文件：有它才证明这个目录是脚本以前创建的。 */
export const OUTPUT_MARKER = ".generated-by-script";
/** 约定的目录名前缀：名字本身就说明这是截图产物，而不是源码目录。 */
export const OUTPUT_PREFIX = "storybook-shots";

/**
 * 截图脚本会在开始前递归删除输出目录。`--out` 来自命令行，误写成 `.`、`..` 或源码目录
 * 就会把工作区删光，所以删除之前先校验：
 * 1. 必须是 root 的真子目录（不能是 root 本身、祖先、也不能越出 root）；
 * 2. 从 root 往下逐段拒绝文件、符号链接和目录联接，不能穿过它们写入或清空目标；
 * 3. 目标已存在时，目录名以约定前缀开头，或里面有脚本自己放的普通标记文件，否则拒绝。
 * 返回规范化后的绝对路径。
 */
export function assertSafeOutputDir(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, target);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative))
    throw new Error(`输出目录必须是 ${resolvedRoot} 内部的子目录，拒绝：${resolved}`);
  let current = resolvedRoot;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) return resolved;
    if (entry.isSymbolicLink()) throw new Error(`输出路径经过链接或目录联接，拒绝：${current}`);
    if (!entry.isDirectory()) throw new Error(`输出路径不是目录，拒绝：${current}`);
  }
  const named = path.basename(resolved).startsWith(OUTPUT_PREFIX);
  const marker = lstatSync(path.join(resolved, OUTPUT_MARKER), { throwIfNoEntry: false });
  if (marker && !marker.isFile()) throw new Error(`标记不是普通文件，拒绝清空：${resolved}`);
  if (!named && !marker)
    throw new Error(
      `拒绝清空 ${resolved}：目录已存在，名字不以 ${OUTPUT_PREFIX} 开头，里面也没有本脚本留下的标记文件`
    );
  return resolved;
}
