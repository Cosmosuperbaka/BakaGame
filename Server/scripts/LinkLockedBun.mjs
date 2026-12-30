/**
 * npm ci --ignore-scripts 后只从新树内取已经校验过的官方平台包。
 * 经 stdin 在依赖准备目录执行，不运行包的下载器，不改线上那棵树。
 */
import { chmodSync, linkSync, lstatSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const version = process.argv[2];
const lock = read("package-lock.json").packages;
const platform = process.platform === "win32" ? "windows" : process.platform;
const cpu = process.arch === "arm64" ? "aarch64" : process.arch;
const musl = platform === "linux" && !process.report.getReport().header.glibcVersionRuntime;
const name = `@oven/bun-${platform}-${cpu}${musl ? "-musl" : ""}`;
const dir = `node_modules/${name}`;
if (
  !/^\d+\.\d+\.\d+$/.test(version) ||
  lock[""].dependencies.bun !== version ||
  lock["node_modules/bun"]?.optionalDependencies?.[name] !== version ||
  lock[dir]?.version !== version ||
  !lock[dir].integrity ||
  read(`${dir}/package.json`).version !== version
)
  throw new Error(`Bun 平台包 ${name} 缺失或不符合获验锁`);

const source = join(dir, "bin", platform === "windows" ? "bun.exe" : "bun");
if (!lstatSync(source).isFile() || !lstatSync("node_modules/.bin").isDirectory())
  throw new Error("Bun 入口不是新树中的普通文件");
chmodSync(source, 0o755);
for (const command of ["bun", "bunx"]) {
  const target = join("node_modules/.bin", command);
  // 先创建同卷硬链接再替换 npm 的占位入口，不能顺着已有符号链接覆盖别的文件。
  linkSync(source, `${target}.next`);
  renameSync(`${target}.next`, target);
}
console.log(`使用获验平台包 ${name}@${version}`);
