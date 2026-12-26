#!/usr/bin/env node
// 打包前处理（Mobile → Client 单向只读，绝不写 Client/**）：
// 1. 把 Client 构建产物复制到 Mobile/dist-web；
// 2. 注入 baka-bridge.js（classic、置于所有 module 脚本之前，保证 window.__BAKA_CHANNEL__ 先于应用代码就绪）；
// 3. 把 Mobile/package.json 的 version 写入桥接层（单一版本源；android 工程的 versionName 与 versionCode
//    由 app/build.gradle 构建时直接读它推导，本脚本不再改写任何被追踪的源码）。
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { injectBridge } from "./bridge-entry.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(here, "..");
const clientDist = path.resolve(mobile, "../Client/dist");
const distWeb = path.resolve(mobile, "dist-web");

if (!fs.existsSync(path.join(clientDist, "index.html"))) {
  console.error("[prepare-web] 未找到 Client/dist，请先在仓库根执行：pnpm --filter client build");
  process.exit(1);
}

const entry = injectBridge(fs.readFileSync(path.join(clientDist, "index.html"), "utf8"));
fs.rmSync(distWeb, { recursive: true, force: true });
fs.cpSync(clientDist, distWeb, { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.resolve(mobile, "package.json"), "utf8"));

// 版本号占位符与桥接脚本落位
const bridgeSrc = fs
  .readFileSync(path.resolve(mobile, "bridge/baka-bridge.js"), "utf8")
  .replaceAll("__BAKA_CLIENT_VERSION__", pkg.version);
fs.writeFileSync(path.join(distWeb, "baka-bridge.js"), bridgeSrc);

fs.writeFileSync(path.join(distWeb, "index.html"), entry);

console.log(`[prepare-web] dist-web 就绪（版本 ${pkg.version}）。接下来执行 pnpm run sync。`);
