import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// 打包作业在安装依赖之前也要执行；此入口只依赖 Node 与 Git。
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/**
 * 壳版本号门禁的判定与取数。
 *
 * 原生改动必须升版。只改清单里的其他字段可以沿用版本，但不能降版。
 */

export const SHELLS = [
  {
    id: "desktop",
    name: "桌面壳",
    sourcePrefixes: ["Desktop/src-tauri/src/", "Desktop/splash/"],
    versionFile: "Desktop/src-tauri/Cargo.toml",
    // 清单里第一处 version = "…" 属于 [package]；依赖项的 version 写在它后面。
    readVersion: (text) => /^version\s*=\s*"([^"]+)"/m.exec(text)?.[1],
  },
  {
    id: "android",
    name: "移动壳",
    sourcePrefixes: ["Mobile/android/app/src/main/"],
    versionFile: "Mobile/package.json",
    readVersion: (text) => {
      try {
        return JSON.parse(text).version;
      } catch {
        return undefined;
      }
    },
  },
];

/**
 * @param {string[]} changedFiles 与基线相比有变化的文件（仓库相对路径、正斜杠）
 * @param {(file: string) => string | null | undefined} versionBefore 基线版本，null 表示新建的壳
 * @param {(file: string) => string | undefined} versionAfter 当前该版本号文件的版本
 * @returns {string[]} 违规说明，空数组表示通过
 */
export function shellVersionViolations(changedFiles, versionBefore, versionAfter, shells = SHELLS) {
  const problems = [];
  for (const shell of shells) {
    const touched = changedFiles.filter((file) =>
      shell.sourcePrefixes.some((prefix) => file.startsWith(prefix))
    );
    if (!touched.length && !changedFiles.includes(shell.versionFile)) continue;
    const before = versionBefore(shell.versionFile);
    const after = versionAfter(shell.versionFile);
    const valid = (value) => typeof value === "string" && /^\d+\.\d+\.\d+$/.test(value);
    if (valid(after) && before === null) continue;
    if (valid(after) && valid(before)) {
      const comparison = after.localeCompare(before, "en", { numeric: true });
      if (comparison > 0 || (!touched.length && comparison === 0)) continue;
    }
    problems.push(
      `${shell.name}的 ${shell.versionFile} 版本不符合要求（${before ?? "无法解析"} → ${after ?? "无法解析"}），` +
        `请把该文件的版本号抬一档。注意：抬版本号会让持续集成在合入主分支后自动构建并发布新安装包。`
    );
  }
  return problems;
}

const git = (...args) =>
  execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

/** PR 检出的是合并结果，直接与目标分支 SHA 比。CI 已给出基线时不退回最后一次提交。 */
export function resolveBaseline(env = process.env, run = git) {
  const { GITHUB_EVENT_NAME: event, SHELL_VERSION_BASE: base } = env;
  if (event === "push" || event === "pull_request") {
    if (event === "push" && /^0{40}$/.test(base)) return { reason: "新分支首次推送，没有旧版" };
    if (!/^[a-f0-9]{40}$/.test(base)) throw new Error("没有有效的壳版本比较基线");
    try {
      run("rev-parse", "--verify", `${base}^{commit}`);
    } catch {
      throw new Error("检出历史缺少壳版本比较基线，请检查浅克隆范围");
    }
    return { base };
  }
  try {
    run("rev-parse", "--verify", "HEAD");
  } catch {
    return { reason: "当前目录没有可用的 git 历史" };
  }
  try {
    run("rev-parse", "--verify", "HEAD^");
    return { base: "HEAD^" };
  } catch {
    return { reason: "取不到上一个提交（浅克隆或首个提交）" };
  }
}

export function changedSince(base, run = git) {
  const paths = SHELLS.flatMap((shell) => [...shell.sourcePrefixes, shell.versionFile]);
  // -z 保留文件名原文，避免 Git 给非 ASCII 路径加引号后无法命中目录前缀。
  return run("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--", ...paths)
    .split("\0")
    .filter(Boolean);
}

/** 文件不存在与已有清单读不出版本是两种状态，后者必须阻止发布。 */
export function versionAt(commit, shell, run = git) {
  if (!run("ls-tree", "--name-only", commit, "--", shell.versionFile).trim()) return null;
  return shell.readVersion(run("show", `${commit}:${shell.versionFile}`));
}
