import test from "node:test";
import assert from "node:assert/strict";
import { conditionOf, evaluate, job, readRepoFile, stepsOf } from "./support/Workflow.mjs";

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  needsPublish,
  pruneInstallers,
  publishInstaller,
  publishWebBundle,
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

const latest = "BakaGame-web-latest.json";
const alias = "BakaGame-web-latest.zip";
const webName = (build) => `BakaGame-web-${build}.zip`;

function webFixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "web-publish-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // 这条合成历史从 aaaaaaa 到 fffffff，字母顺序仅用作可注入的祖先判据。
  const precedes = (from, to) => from < to.slice(0, 7);
  return (store, build, content = build, changes = {}) => {
    const manifest = path.join(dir, latest);
    const bundle = path.join(dir, webName(build));
    const data = {
      build,
      file: webName(build),
      sizeBytes: Buffer.byteLength(content),
      sha256: createHash("sha256").update(content).digest("hex"),
      minShellVersion: "1.2.3",
      ...changes,
    };
    writeFileSync(manifest, JSON.stringify(data));
    writeFileSync(bundle, content);
    return publishWebBundle(store, manifest, bundle, build.padEnd(40, "0"), precedes);
  };
}

test("同一修订重打或更旧的批次重跑，都不能重写热更新对象", (t) => {
  const publish = webFixture(t);
  const store = memoryStore();
  assert.equal(publish(store, "bbbbbbb"), "published");
  assert.ok(store.writes.indexOf(webName("bbbbbbb")) < store.writes.indexOf(alias));
  assert.equal(store.writes.at(-1), latest);
  const before = store.writes.length;
  assert.equal(publish(store, "bbbbbbb", "重打"), "complete");
  assert.equal(publish(store, "aaaaaaa"), "stale");
  assert.equal(store.writes.length, before);
  assert.equal(store.text(alias), "bbbbbbb");
  assert.equal(store.text(webName("bbbbbbb")), "bbbbbbb");
});

test("同一修订重跑会回读已发布的版本化包，缺包或损坏不报完成", (t) => {
  const publish = webFixture(t);
  const store = memoryStore();
  publish(store, "aaaaaaa");
  const before = store.writes.length;
  store.objects.set(webName("aaaaaaa"), Buffer.from("bbbbbbb"));
  assert.throws(() => publish(store, "aaaaaaa"), /不匹配/);
  store.objects.delete(webName("aaaaaaa"));
  assert.throws(() => publish(store, "aaaaaaa"), /缺失/);
  assert.equal(store.writes.length, before);
});

test("清单写入后回读不符或版本化包丢失，不报成功也不清旧包", (t) => {
  const publish = webFixture(t);
  for (const missing of [true, false]) {
    const store = memoryStore();
    publish(store, "aaaaaaa");
    const put = store.put;
    store.put = (src, key) => {
      put(src, key);
      if (key !== latest) return;
      if (missing) store.objects.delete(webName("ccccccc"));
      else {
        const manifest = JSON.parse(store.text(key));
        store.objects.set(key, Buffer.from(JSON.stringify({ ...manifest, sizeBytes: 1 })));
      }
    };
    store.objects.set(webName("bbbbbbb"), Buffer.from("孤包"));
    assert.throws(() => publish(store, "ccccccc"), /回读不符/);
    assert.ok(store.has(webName("bbbbbbb")));
    assert.ok(store.has(webName("aaaaaaa")));
  }
});

test("发布脚本直接运行拒绝未知命令，不能静默跳过入口", () => {
  const script = path.resolve(import.meta.dirname, "../../../scripts/PublishInstaller.mjs");
  const run = spawnSync(process.execPath, [script, "unknown"], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /未知发布命令/);
});

test("切换热更新别名或清单中断，保留原包和原清单，拦住更旧的重试", (t) => {
  const publish = webFixture(t);
  for (const failed of [alias, latest]) {
    const store = memoryStore(failed);
    assert.throws(() => publish(store, "ccccccc", "首批"), /中断写入/);
    const before = store.writes.length;
    assert.equal(publish(store, "bbbbbbb"), "stale");
    assert.equal(store.writes.length, before);
    assert.equal(publish(store, "ccccccc", "新字节", { minShellVersion: "2.0.0" }), "published");
    assert.equal(store.writes.filter((key) => key === webName("ccccccc")).length, 1);
    assert.equal(store.text(alias), "首批");
    assert.equal(JSON.parse(store.text(latest)).minShellVersion, "1.2.3");
  }
});

test("热更新清理保留原清单所指的上一版，不被孤包挤掉，也不动未来版本", (t) => {
  const publish = webFixture(t);
  const store = memoryStore();
  publish(store, "aaaaaaa");
  store.objects.delete("releases/web/publishing.json"); // 旧发布流程只有线上清单。
  const orphan = webName("bbbbbbb");
  const future = webName("eeeeeee");
  store.objects.set(orphan, Buffer.from("孤包"));
  store.objects.set(future, Buffer.from("未来批次"));
  publish(store, "ccccccc");
  assert.equal(store.has(orphan), false);
  assert.ok(store.writes.indexOf(orphan) > store.writes.lastIndexOf(latest));
  assert.ok(store.has(webName("aaaaaaa")));
  assert.ok(store.has(webName("ccccccc")));
  assert.ok(store.has(future));
  assert.equal(JSON.parse(store.text(latest)).build, "ccccccc");
  publish(store, "ddddddd");
  assert.equal(store.has(webName("aaaaaaa")), false);
  assert.ok(store.has(webName("ccccccc")));
});

test("清单错配、包损坏或同名旧包字节不同都在切换之前失败", (t) => {
  const publish = webFixture(t);
  const store = memoryStore();
  assert.throws(() => publish(store, "aaaaaaa", "错包", { sizeBytes: 1 }), /不匹配/);
  assert.throws(() => publish(store, "aaaaaaa", "错包", { file: alias }), /清单无效/);
  store.objects.set(webName("aaaaaaa"), Buffer.from("旧包"));
  assert.throws(() => publish(store, "aaaaaaa", "新包"), /不匹配/);
  store.objects.set(latest, Buffer.from("{}"));
  assert.throws(() => publish(store, "bbbbbbb"), /清单无效/);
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

test("热更新由同一发布脚本按提交历史判定，工作流不再直接覆盖清单", () => {
  const run = runOf("client-publish", "Publish hot-update web bundle");
  const checkout = stepOf(
    "client-publish",
    "Checkout installer publisher and public download addresses"
  );
  assert.equal(checkout.with["fetch-depth"], 0);
  assert.match(run, /PublishInstaller\.mjs publish-web "\$manifest" "\$bundle"/);
  assert.doesNotMatch(run, /\bs3 cp\b/);
});

test("客户端部署登记只在主线发布后运行，使用同批构建清单与发布回执", () => {
  const id = "record-client-deploy";
  const record = job(id);
  assert.deepEqual(record.needs, ["android", "client-publish"]);
  assert.equal(record["continue-on-error"], true);
  for (const [event, ref, onlyMac, cancelled, allowed] of [
    ["push", "refs/heads/main", false, false, true],
    ["workflow_dispatch", "refs/heads/main", false, false, true],
    ["workflow_dispatch", "refs/heads/main", true, false, false],
    ["push", "refs/heads/main", false, true, false],
    ["push", "refs/heads/other", false, false, false],
    ["pull_request", "refs/heads/main", false, false, false],
  ])
    assert.equal(
      evaluate(conditionOf(record).replace("cancelled()", String(cancelled)), {
        "github.ref": ref,
        "github.event_name": event,
        "inputs.publish_macos": onlyMac,
      }),
      allowed
    );
  const assets = stepOf("android", "Build client assets");
  const publish = stepOf("client-publish", "Publish hot-update web bundle");
  const step = stepOf(id, "Record confirmed client deployment");
  assert.match(assets.run, /Client\/dist\/version\.json/);
  assert.match(publish.run, /published\|complete\|stale/);
  assert.equal(
    job("android").outputs.version_manifest,
    "${{ steps." + assets.id + ".outputs.manifest }}"
  );
  assert.equal(
    job("client-publish").outputs.web_result,
    "${{ steps." + publish.id + ".outputs.result }}"
  );
  assert.equal(step.env.CLIENT_BUILD_MANIFEST, "${{ needs.android.outputs.version_manifest }}");
  assert.equal(step.env.WEB_PUBLISH_RESULT, "${{ needs.client-publish.outputs.web_result }}");
  assert.equal(step.run, "node Client/scripts/RecordDeployment.ts");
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
