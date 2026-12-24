import test from "node:test";
import assert from "node:assert/strict";
import { readRepoFile, stepsOf } from "./support/Workflow.mjs";

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  needsPublish,
  pruneInstallers,
  pruneWebBundles,
  publishInstaller,
  tidy,
} from "../../../scripts/PublishInstaller.mjs";

const runOf = (job, name) => {
  const found = stepsOf(job).find((entry) => entry.name === name);
  assert.ok(typeof found?.run === "string", `${job} 里没有带脚本的步骤 ${name}`);
  return found.run;
};
const stepOf = (job, name) => {
  const found = stepsOf(job).find((entry) => entry.name === name);
  assert.ok(found, `${job} 里没有步骤 ${name}（改名会让这张表失去意义）`);
  return found;
};

/** [作业, 步骤, 预热地址所在的环境变量] */
const WARMED = [
  ["client-publish", "Publish Windows installer", ["PUBLIC_URL"]],
  ["client-publish", "Publish Android APK", ["PUBLIC_URL"]],
  ["macos-publish", "Publish macOS installer and updater package", ["DMG_URL", "UPDATER_URL"]],
];

const platformCases = [
  ["windows", "x64.exe", true],
  ["windows", "x64.exe", false],
  ["android", "release.apk", false],
  ["macos", "universal.dmg", true],
  ["macos", "universal.dmg", false],
];

function memoryStore(failAt) {
  const objects = new Map();
  const writes = [];
  function record(key) {
    writes.push(key);
    if (key === failAt && writes.filter((item) => item === key).length === 1)
      throw new Error("中断写入");
  }
  return {
    objects,
    writes,
    has: (key) => objects.has(key),
    list: (prefix) =>
      [...objects]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, modified: value.toString() })),
    text: (key) => objects.get(key).toString(),
    download: (key, dest) => writeFileSync(dest, objects.get(key)),
    put(src, key) {
      record(key);
      objects.set(key, readFileSync(src));
    },
    remove(key) {
      record(key);
      objects.delete(key);
    },
  };
}

for (const [platform, suffix, signed] of platformCases) {
  test(`${platform} ${signed ? "签名" : "普通"}批次各写入点中断后用最初字节补齐`, (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "publish-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const installer = path.join(dir, "app");
    const updater = path.join(dir, "updater");
    const signature = platform === "windows" ? installer + ".sig" : updater + ".sig";
    function build(contents, sign) {
      writeFileSync(installer, contents + "安装包");
      writeFileSync(updater, contents + "更新包");
      if (sign) writeFileSync(signature, contents + "签名");
      else rmSync(signature, { force: true });
    }
    function publish(store) {
      return publishInstaller(store, platform, "1.2.0", installer, updater);
    }
    const normal = memoryStore();
    build("原", signed);
    const result = publish(normal);
    assert.equal(result, signed ? "signed" : "unsigned");
    assert.equal(normal.text(`BakaGame-latest-${suffix}`), "原安装包");
    assert.equal(normal.text(`BakaGame-latest-${suffix}.version`), "1.2.0\n");
    if (signed) {
      const signedSuffix = platform === "windows" ? suffix : "universal.app.tar.gz";
      assert.equal(normal.text(`BakaGame-latest-${signedSuffix}.sig`), "原签名");
    }
    assert.equal(needsPublish(normal, platform, "1.2.0"), false);
    const archive = `releases/${platform}/1.2.0/batch.tar`;
    const cleanup = memoryStore();
    const remove = cleanup.remove;
    cleanup.remove = (key) => {
      if (key === archive) throw new Error("归档清理中断");
      remove(key);
    };
    assert.throws(() => publish(cleanup), /归档清理中断/);
    assert.equal(needsPublish(cleanup, platform, "1.2.0"), true);
    cleanup.remove = remove;
    const writes = cleanup.writes.length;
    assert.equal(publish(cleanup), "complete");
    assert.deepEqual(cleanup.writes.slice(writes), [archive]);
    assert.deepEqual(cleanup.objects, normal.objects);
    for (const key of normal.writes.slice(1, -1)) {
      const interrupted = memoryStore(key);
      build("原", signed);
      assert.throws(() => publish(interrupted), /中断写入/);
      const before = new Map(interrupted.objects);
      build("新", !signed);
      assert.equal(publish(interrupted), result);
      assert.deepEqual(interrupted.objects, normal.objects);
      for (const name of before.keys()) {
        if (name.startsWith("BakaGame-1.2.0-"))
          assert.equal(interrupted.writes.filter((item) => item === name).length, 1);
      }
      assert.equal(publish(interrupted), "complete");
    }
    const legacy = memoryStore();
    legacy.objects.set(`BakaGame-1.2.0-${suffix}`, Buffer.from("旧流程发布"));
    assert.equal(publish(legacy), "complete");
    assert.deepEqual(legacy.writes, []);
    const newer = memoryStore();
    newer.objects.set(`BakaGame-latest-${suffix}.version`, Buffer.from("1.10.0"));
    assert.equal(publish(newer), "complete");
    assert.deepEqual(newer.writes, []);
  });
}

/** 每个对象的内容就是它的修改时间，供清理时排序。 */
function storeOf(entries) {
  const store = memoryStore();
  for (const [key, modified] of entries) store.objects.set(key, Buffer.from(modified));
  return store;
}

const versionedOf = {
  windows: ["x64.exe", "x64.exe.sig"],
  android: ["release.apk"],
  macos: ["universal.dmg", "universal.app.tar.gz", "universal.app.tar.gz.sig"],
};

for (const [platform, suffixes] of Object.entries(versionedOf)) {
  test(`${platform} 发布后只删本平台更旧的安装包`, () => {
    const time = "2026-01-01T00:00:00Z";
    const all = ["0.9.0", "0.10.0", "0.11.0"].flatMap((version) =>
      Object.values(versionedOf).flatMap((list) =>
        list.map((item) => `BakaGame-${version}-${item}`)
      )
    );
    const others = [
      ...suffixes.map((item) => `BakaGame-latest-${item}`),
      `BakaGame-latest-${suffixes[0]}.version`,
      `releases/${platform}/0.9.0/complete`,
      "BakaGame-web-0.9.0.zip",
      `BakaGame-0.9.0-notes-${suffixes[0]}`,
    ];
    const store = storeOf([...all, ...others].map((key) => [key, time]));
    // 0.9.0 按字典序排在 0.10.0 之后，按版本号才是更旧的那个；0.11.0 比当前新，不能动
    const stale = suffixes.map((item) => `BakaGame-0.9.0-${item}`);
    assert.deepEqual(pruneInstallers(store, platform, "0.10.0").sort(), [...stale].sort());
    assert.deepEqual(
      [...store.objects.keys()].sort(),
      [...all, ...others].filter((key) => !stale.includes(key)).sort()
    );
  });
}

test("热更新包只留当前与最近的上一版，别名和清单不动", () => {
  const entries = [
    ["BakaGame-web-aaaaaaa.zip", "2026-01-03T00:00:00Z"],
    ["BakaGame-web-bbbbbbb.zip", "2026-01-01T00:00:00Z"],
    ["BakaGame-web-ccccccc.zip", "2026-01-02T00:00:00Z"],
    ["BakaGame-web-ddddddd.zip", "2026-01-04T00:00:00Z"],
    ["BakaGame-web-latest.zip", "2026-01-01T00:00:00Z"],
    ["BakaGame-web-latest.json", "2026-01-01T00:00:00Z"],
    ["BakaGame-0.1.0-release.apk", "2026-01-01T00:00:00Z"],
  ];
  const store = storeOf(entries);
  assert.deepEqual(pruneWebBundles(store, "BakaGame-web-ddddddd.zip"), [
    "BakaGame-web-ccccccc.zip",
    "BakaGame-web-bbbbbbb.zip",
  ]);
  assert.equal(store.objects.size, entries.length - 2);
  // 重跑较早的一轮时，当前包未必是桶里最新的那个，仍以传入的为准
  const rerun = storeOf(entries);
  pruneWebBundles(rerun, "BakaGame-web-bbbbbbb.zip");
  assert.ok(rerun.has("BakaGame-web-bbbbbbb.zip"));
  assert.ok(rerun.has("BakaGame-web-ddddddd.zip"));
});

test("桶里找不到当前热更新包时一个都不删", () => {
  const store = storeOf([["BakaGame-web-aaaaaaa.zip", "2026-01-03T00:00:00Z"]]);
  assert.throws(() => pruneWebBundles(store, "BakaGame-web-ddddddd.zip"), /没有当前包/);
  assert.deepEqual(store.writes, []);
});

test("清理失败只告警，不让已经完成的发布失败", () => {
  const lines = [];
  tidy(
    () => {
      throw new Error("没有列举权限");
    },
    (line) => lines.push(line)
  );
  assert.deepEqual(lines, ["::warning::清理旧文件失败：没有列举权限"]);
});

test("热更新清单切到新包之后才清理旧包", () => {
  const run = runOf("client-publish", "Publish hot-update web bundle");
  const manifest = run.lastIndexOf('BakaGame-web-latest.json" \\');
  assert.ok(manifest > 0);
  assert.ok(run.indexOf('PublishInstaller.mjs prune-web "$bundle_name"') > manifest);
});

test("macOS 构建计划与发布共用完整批次判据", () => {
  assert.match(
    runOf("macos-release-plan", "Decide whether this version needs publishing"),
    /PublishInstaller.mjs plan macos/
  );
});

test("两轮都在切换别名时中断，旧轮重试不能覆盖新轮的下载", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "publish-overlap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const installer = path.join(dir, "installer");
  const alias = "BakaGame-latest-x64.exe";
  const store = memoryStore();
  const put = store.put;
  let interrupted = true;
  store.put = (src, key) => {
    if (interrupted && key === alias + ".version") throw new Error("中断写入");
    put(src, key);
  };
  const publish = (version) => publishInstaller(store, "windows", version, installer);
  for (const version of ["1.2.0", "1.3.0"]) {
    writeFileSync(installer, version);
    assert.throws(() => publish(version), /中断写入/);
    assert.equal(store.text(alias), version);
  }
  interrupted = false;
  assert.equal(publish("1.2.0"), "complete");
  assert.equal(store.text(alias), "1.3.0");
  assert.equal(publish("1.3.0"), "unsigned");
  assert.equal(store.text(alias + ".version").trim(), "1.3.0");
});

test("三端发布完都预热 CDN：排在写版本旁文件之后，失败只警告", () => {
  for (const [job, name, vars] of WARMED) {
    const run = runOf(job, name);
    // curl 失败由 || 接住，只打警告；地址为空时跳过而不是报错
    assert.match(
      run,
      /curl -fsS[^\n]*\\\n\s*\|\| echo "::warning::/,
      `${name} 的预热失败必须只警告`
    );
    assert.match(run, /\[ -n "\$base" \] \|\| \{ echo "::warning::[^"]*"; return 0; \}/);
    assert.ok(run.indexOf("PublishInstaller.mjs publish") >= 0);
    assert.ok(run.search(/^\s*warm "\$/m) > run.indexOf("PublishInstaller.mjs publish"));
    const env = stepOf(job, name).env ?? {};
    for (const variable of vars) {
      assert.match(
        String(env[variable]),
        /steps\.cdn\.outputs\./,
        `${name} 的 ${variable} 要取读地址那一步的输出`
      );
      assert.match(run, new RegExp(`warm "\\$${variable}"`), `${name} 没有预热 ${variable}`);
    }
  }
});

test("预热地址取自服务端的下载地址默认值，常量名对得上", () => {
  const defaults = readRepoFile("Server/src/config/env/ClientChannel.ts");
  for (const job of ["client-publish", "macos-publish"]) {
    const checkout = stepOf(job, "Checkout installer publisher and public download addresses");
    assert.match(checkout.with["sparse-checkout"], /Server\/src\/config\/env\/ClientChannel.ts/);
    assert.match(checkout.with["sparse-checkout"], /scripts\/PublishInstaller.mjs/);
    const run = runOf(job, "Read public download addresses");
    const names = [...run.matchAll(/url_of (DEFAULT_[A-Z_]+_URL)/g)].map((match) => match[1]);
    assert.ok(names.length >= 2, `${job} 读地址那一步没有点名任何常量`);
    for (const name of names)
      assert.match(
        defaults,
        new RegExp(`const ${name} =\\s*"https://[^"]+"`),
        `服务端配置里没有 ${name}：改名会让预热静默失效`
      );
  }
});
