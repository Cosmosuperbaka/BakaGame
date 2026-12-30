import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const formats = {
  windows: ["x64.exe", "application/octet-stream"],
  android: ["release.apk", "application/vnd.android.package-archive"],
  macos: ["universal.dmg", "application/x-apple-diskimage"],
};
const immutable = "public, max-age=31536000, immutable";
const revalidate = "public, max-age=0, must-revalidate";
const plain = "text/plain; charset=utf-8";
const updater = "universal.app.tar.gz";
const webBundle = /^BakaGame-web-([a-f0-9]{7})\.zip$/;
const webLatest = "BakaGame-web-latest.json";
const webPending = "releases/web/publishing.json";

function release(platform, version) {
  if (!Object.hasOwn(formats, platform) || !/^\d+(?:\.\d+){1,3}$/.test(version)) {
    throw new Error("安装包平台或版本无效");
  }
  const [suffix, type] = formats[platform];
  const versioned = `BakaGame-${version}-${suffix}`;
  return {
    suffix,
    type,
    versioned,
    archive: `releases/${platform}/${version}/batch.tar`,
    done: `releases/${platform}/${version}/complete`,
    publishingVersion: `releases/${platform}/publishing.version`,
  };
}

function publicationState(store, platform, version) {
  const { done, archive, versioned, suffix, publishingVersion } = release(platform, version);
  if (store.has(done)) return store.has(archive) ? "cleanup" : "complete";
  // 旧流程没有批次归档。保留已经发布的不可变对象与配套别名。
  if (!store.has(archive) && store.has(versioned)) return "complete";
  // 版本旁文件最后才更新。中断时，别名可能已属于另一份正在发布的批次。
  for (const current of [publishingVersion, `BakaGame-latest-${suffix}.version`]) {
    if (!store.has(current)) continue;
    const latest = store.text(current).trim();
    if (!/^\d+(?:\.\d+){1,3}$/.test(latest)) throw new Error("已发布版本旁文件无效");
    if (latest.localeCompare(version, "en", { numeric: true }) > 0) return "complete";
  }
  return "publish";
}

export function needsPublish(store, platform, version) {
  return publicationState(store, platform, version) !== "complete";
}

export function publishInstaller(store, platform, version, installer, updateFile) {
  const state = publicationState(store, platform, version);
  if (state === "complete") return "complete";
  const { suffix, type, archive, done, publishingVersion } = release(platform, version);
  if (state === "cleanup") {
    store.remove(archive);
    return "complete";
  }
  const dir = mkdtempSync(path.join(tmpdir(), "installer-release-"));
  const local = (name) => path.join(dir, name);
  try {
    if (store.has(archive)) {
      store.download(archive, local("batch.tar"));
      execFileSync("tar", ["-xf", local("batch.tar"), "-C", dir]);
    } else {
      const members = ["installer"];
      copyFileSync(installer, local("installer"));
      const signed = platform === "windows" ? installer : updateFile;
      if (signed && existsSync(`${signed}.sig`)) {
        copyFileSync(`${signed}.sig`, local("signature"));
        members.push("signature");
        if (platform === "macos") {
          copyFileSync(signed, local("updater"));
          members.push("updater");
        }
      }
      execFileSync("tar", ["-cf", local("batch.tar"), "-C", dir, ...members]);
      store.put(local("batch.tar"), archive, "application/x-tar", "private, no-store");
    }

    const signed = existsSync(local("signature"));
    const files = [["installer", suffix, type]];
    if (signed && platform === "macos") files.push(["updater", updater, "application/gzip"]);
    const signedSuffix = platform === "macos" ? updater : suffix;
    if (signed) files.push(["signature", `${signedSuffix}.sig`, plain]);

    writeFileSync(local("version"), `${version}\n`);
    for (const [name, extension, mime] of files) {
      const key = `BakaGame-${version}-${extension}`;
      if (!store.has(key)) store.put(local(name), key, mime, immutable);
    }
    store.put(local("version"), publishingVersion, plain, "private, no-store");
    for (const [name, extension, mime] of files) {
      store.put(local(name), `BakaGame-latest-${extension}`, mime, revalidate);
    }
    if (!signed && platform !== "android") store.remove(`BakaGame-latest-${signedSuffix}.sig`);
    if (signed && platform === "macos") {
      store.put(local("version"), `BakaGame-latest-${updater}.version`, plain, revalidate);
    }
    store.put(local("version"), `BakaGame-latest-${suffix}.version`, plain, revalidate);
    store.put(local("version"), done, plain, immutable);
    store.remove(archive);
    return signed ? "signed" : "unsigned";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 删掉同平台更旧的版本化安装包。下载与自动更新只走 latest 别名，旧版本没有引用方。 */
export function pruneInstallers(store, platform, version) {
  const { suffix } = release(platform, version);
  const suffixes = [suffix, `${suffix}.sig`];
  if (platform === "macos") suffixes.push(updater, `${updater}.sig`);
  const stale = store.list("BakaGame-").filter(({ key }) => {
    const [, found, rest] = /^BakaGame-(\d+(?:\.\d+){1,3})-(.+)$/.exec(key) ?? [];
    return suffixes.includes(rest) && found.localeCompare(version, "en", { numeric: true }) < 0;
  });
  return removeAll(store, stale);
}

function webManifest(text) {
  const item = JSON.parse(text);
  if (
    typeof item?.build !== "string" ||
    typeof item.file !== "string" ||
    webBundle.exec(item.file)?.[1] !== item.build ||
    typeof item.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(item.sha256) ||
    !Number.isSafeInteger(item.sizeBytes) ||
    item.sizeBytes <= 0
  )
    throw new Error("热更新清单无效");
  return item;
}

function isAncestor(build, revision) {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", build, revision]);
  if (result.status === 0 || result.status === 1) return result.status === 0;
  throw new Error(`无法确认热更新修订 ${build} 的先后关系`);
}

/** 主分支发布串行执行。清单切换前先记下这批的元数据，中断后按原包恢复别名。 */
export function publishWebBundle(store, manifestPath, bundlePath, revision, precedes = isAncestor) {
  const incoming = webManifest(readFileSync(manifestPath, "utf8"));
  if (
    !/^[a-f0-9]{40}$/.test(revision) ||
    !revision.startsWith(incoming.build) ||
    path.basename(bundlePath) !== incoming.file
  )
    throw new Error("热更新产物与发布修订不符");
  const read = (key) => (store.has(key) ? webManifest(store.text(key)) : null);
  const current = read(webLatest);
  const pending = read(webPending);
  if (current?.build === incoming.build) return "complete";
  for (const item of [current, pending]) {
    if (item && item.build !== incoming.build && !precedes(item.build, revision)) return "stale";
  }

  const dir = mkdtempSync(path.join(tmpdir(), "web-release-"));
  try {
    const exists = store.has(incoming.file);
    const original = exists && pending?.build === incoming.build;
    const manifest = original ? pending : incoming;
    const source = exists ? path.join(dir, "bundle.zip") : bundlePath;
    if (exists) store.download(manifest.file, source);
    const bytes = readFileSync(source);
    if (
      bytes.length !== manifest.sizeBytes ||
      createHash("sha256").update(bytes).digest("hex") !== manifest.sha256
    )
      throw new Error("热更新包与清单不匹配，保留已上传的版本化对象");

    const file = path.join(dir, "manifest.json");
    writeFileSync(file, JSON.stringify(manifest) + "\n");
    const json = "application/json; charset=utf-8";
    store.put(file, webPending, json, "private, no-store");
    if (!exists) store.put(source, manifest.file, "application/zip", immutable);
    store.put(source, "BakaGame-web-latest.zip", "application/zip", revalidate);
    store.put(file, webLatest, json, revalidate);
    tidy(() => pruneWebBundles(store, manifest.file, current?.file, revision, precedes));
    return "published";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 只删当前修订的祖先包，保留切换前真实清单引用的文件，上传时间可能属于孤包。 */
function pruneWebBundles(store, current, previous, revision, precedes) {
  if (webManifest(store.text(webLatest)).file !== current || !store.has(current))
    throw new Error("热更新清单与当前包不符，跳过清理");
  const stale = store.list("BakaGame-web-").filter(({ key }) => {
    const build = webBundle.exec(key)?.[1];
    return build && key !== current && key !== previous && precedes(build, revision);
  });
  return removeAll(store, stale);
}

function removeAll(store, objects) {
  for (const { key } of objects) store.remove(key);
  return objects.map(({ key }) => key);
}

/** 新包此时已经发布完，清理失败只告警，下一次发布会接着清。标准输出留给发布结果。 */
export function tidy(prune, log = console.error) {
  try {
    for (const key of prune()) log(`已删除旧文件 ${key}`);
  } catch (error) {
    log(`::warning::清理旧文件失败：${error.message}`);
  }
}

function objectStore() {
  const endpoint = ["--endpoint-url", process.env.R2_S3_ENDPOINT];
  const uri = (key) => `s3://${process.env.R2_BUCKET}/${key}`;
  const aws = (...args) => execFileSync("aws", [...endpoint, ...args], { encoding: "utf8" });
  return {
    has(key) {
      const result = spawnSync(
        "aws",
        [...endpoint, "s3api", "head-object", "--bucket", process.env.R2_BUCKET, "--key", key],
        { encoding: "utf8" }
      );
      if (result.status === 0) return true;
      if (/\(404\)|\(NotFound\)|\(NoSuchKey\)/.test(result.stderr ?? "")) return false;
      throw result.error ?? new Error(result.stderr);
    },
    list(prefix) {
      const args = ["--bucket", process.env.R2_BUCKET, "--prefix", prefix, "--output", "json"];
      const { Contents = [] } = JSON.parse(aws("s3api", "list-objects-v2", ...args) || "{}");
      return Contents.map((item) => ({ key: item.Key, modified: item.LastModified }));
    },
    text: (key) => aws("s3", "cp", uri(key), "-"),
    download: (key, dest) => aws("s3", "cp", uri(key), dest, "--only-show-errors"),
    put: (src, key, mime, cache) =>
      aws(
        "s3",
        "cp",
        src,
        uri(key),
        "--content-type",
        mime,
        "--cache-control",
        cache,
        "--only-show-errors"
      ),
    remove: (key) => aws("s3api", "delete-object", "--bucket", process.env.R2_BUCKET, "--key", key),
  };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [command, target, version, installer, updateFile] = process.argv.slice(2);
  const store = objectStore();
  if (command === "plan") console.log(needsPublish(store, target, version));
  else if (command === "publish") {
    const result = publishInstaller(store, target, version, installer, updateFile);
    if (result !== "complete") tidy(() => pruneInstallers(store, target, version));
    console.log(result);
  } else if (command === "publish-web")
    console.log(publishWebBundle(store, target, version, process.env.GITHUB_SHA));
  else throw new Error("未知发布命令");
}
