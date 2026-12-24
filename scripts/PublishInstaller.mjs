import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
const webBundle = /^BakaGame-web-(?!latest\.)[\w.-]+\.zip$/;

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

/**
 * 删掉旧的热更新包，除当前包外再留最近的一个：
 * 手机可能刚按旧清单开始下载，立刻删掉上一版会让它中途拿到 404。
 */
export function pruneWebBundles(store, current) {
  const bundles = store.list("BakaGame-web-").filter(({ key }) => webBundle.test(key));
  if (!bundles.some(({ key }) => key === current)) throw new Error(`桶里没有当前包 ${current}`);
  const stale = bundles
    .filter(({ key }) => key !== current)
    .sort((a, b) => Date.parse(b.modified) - Date.parse(a.modified))
    .slice(1);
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
  } else if (command === "prune-web") tidy(() => pruneWebBundles(store, target));
  else throw new Error("未知发布命令");
}
