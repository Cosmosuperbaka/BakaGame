#!/usr/bin/env node
/**
 * 把 CI 产出的 npm 运行时锁（`server-npm-lock` 制品）打包成「可经 SSH 下发」的形态。
 *
 * 为什么需要（审查 F51）：生产容器入口用 npm 安装运行时依赖，CI 的解析权威却是根
 * pnpm-lock.yaml，两条解析路径并存会让「获验的依赖树」与「线上装的依赖树」不是同一棵。
 * CI 已经用 `Server/scripts/ExportNpmLock.mjs` 产出唯一一枚 npm 口径锁；本脚本**不重新解析
 * 任何东西**，只做三件事：校验那枚锁的口径、算它的 sha256、压成单行 base64 以便随部署
 * 作业下发。因此不存在第二套真相：锁的内容完全由 CI 决定。
 *
 * 下发体积有上限（见 `DEFAULT_MAX_B64_CHARS`）：锁本体经 SSH 调用搬运，单条环境变量有硬边界。
 * 超限时中止获验部署。
 *
 * Bun 精确版本取自获验修订的服务端清单。新锁包含运行器，旧锁仍需验收树上已有的版本。
 * 用法：node Server/scripts/StageNpmLock.mjs <lock.json> <outDir> <target-package.json> [--max-b64-chars N]
 * 输出：stdout 一行 JSON 摘要，含 lockSha256、pins 和 bunVersion。
 * 退出码：0 成功；1 输入不合口径或超限。
 */

import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * 默认上限：单行 base64 的字符数。锁本体由部署作业里单独一次 SSH 调用上传（只带这一个大变量），
 * 不与部署脚本挤在同一条远端命令里。真正的硬边界是 Linux 单个参数与单条环境变量各自不超过
 * 128 KiB（MAX_ARG_STRLEN）：远端 shell 以 `-c` 收到整段命令，命令里的 `export` 行又会进入
 * 之后每个子进程的环境。上限因此取在 128 KiB 之下、为上传脚本自身与变量名留出余量。
 */
export const DEFAULT_MAX_B64_CHARS = 120_000;

const EXACT = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export const extractBunVersion = (manifest) => {
  const version = manifest?.devDependencies?.bun;
  if (typeof version !== "string" || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version))
    throw new Error("获验修订的 Server/package.json 必须固定 Bun 的三段式精确版本");
  return version;
};

/** 从锁里取出「直接依赖 → 精确版本」；别名包（npm: 协议）不进核对面。 */
export const extractPins = (lock) => {
  const roots = lock?.packages?.[""]?.dependencies;
  if (!roots || typeof roots !== "object") throw new Error('锁缺少 packages[""].dependencies');
  const pins = [];
  const aliases = [];
  for (const [name, value] of Object.entries(roots)) {
    if (typeof value !== "string") throw new Error(`${name} 的版本不是字符串`);
    if (value.startsWith("npm:")) {
      aliases.push(name);
      continue;
    }
    if (!EXACT.test(value))
      throw new Error(
        `${name} 在锁里是区间 "${value}" 而非精确版本：CI 的 ExportNpmLock 应当把它们钉死，检查制品是否与本脚本口径一致`
      );
    pins.push(`${name}@${value}`);
  }
  return { pins, aliases };
};

export const stage = (lockText, maxB64Chars = DEFAULT_MAX_B64_CHARS, bunVersion) => {
  const lock = JSON.parse(lockText);
  if (lock.lockfileVersion !== 3)
    throw new Error(`lockfileVersion=${String(lock.lockfileVersion)}，npm ci 需要 3`);
  for (const [name, entry] of Object.entries(lock.packages ?? {})) {
    if (name === "" || typeof entry !== "object" || entry === null) continue;
    if (!entry.resolved) throw new Error(`产物里 ${name} 缺 resolved，npm ci 会拒绝这样的锁`);
  }
  const { pins, aliases } = extractPins(lock);
  const lockedBun = lock.packages[""].dependencies.bun;
  if (bunVersion !== undefined && lockedBun !== undefined && lockedBun !== bunVersion)
    throw new Error("获验锁与服务端清单的 Bun 版本不一致");
  if (pins.length === 0) throw new Error("锁里没有任何可核对的直接依赖版本");
  const bytes = Buffer.from(lockText, "utf8");
  const lockSha256 = createHash("sha256").update(bytes).digest("hex");
  const blob = gzipSync(bytes, { level: 9 }).toString("base64");
  if (blob.length > maxB64Chars) throw new Error("获验锁超出传递上限");
  return {
    lockSha256,
    b64Chars: blob.length,
    blob,
    pins: pins.join(","),
    aliases,
    jsonBytes: bytes.length,
  };
};

const main = () => {
  const argv = process.argv.slice(2);
  const lockPath = argv[0];
  const outDir = argv[1];
  const manifestPath = argv[2];
  if (!lockPath || !outDir || !manifestPath || manifestPath.startsWith("--")) {
    console.error(
      "用法：node Server/scripts/StageNpmLock.mjs <lock.json> <outDir> <target-package.json> [--max-b64-chars N]"
    );
    process.exit(1);
  }
  const at = argv.indexOf("--max-b64-chars");
  const max = at === -1 ? DEFAULT_MAX_B64_CHARS : Number(argv[at + 1]);
  if (!Number.isFinite(max) || max <= 0) {
    console.error("--max-b64-chars 需要一个正整数");
    process.exit(1);
  }
  const bunVersion = extractBunVersion(JSON.parse(readFileSync(manifestPath, "utf8")));
  const result = stage(readFileSync(lockPath, "utf8"), max, bunVersion);
  mkdirSync(resolve(outDir), { recursive: true });
  writeFileSync(resolve(outDir, "npm-lock.sha256"), `${result.lockSha256}\n`, "utf8");
  writeFileSync(resolve(outDir, "npm-pins.txt"), result.pins, "utf8");
  writeFileSync(resolve(outDir, "npm-lock.b64"), result.blob, "utf8");
  if (result.aliases.length > 0)
    console.error(`⚠️ 跳过别名依赖（不纳入版本核对）：${result.aliases.join(", ")}`);
  // 摘要不回显 blob 本体：几百 KB 的 base64 进日志只会淹没真正的部署输出。
  const { blob, ...summary } = result;
  console.log(JSON.stringify({ ...summary, bunVersion, staged: blob !== null }));
};

if (import.meta.main) main();
