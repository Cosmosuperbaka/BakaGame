import test from "node:test";
import assert from "node:assert/strict";
import {
  SHELLS,
  changedSince,
  resolveBaseline,
  shellVersionViolations,
  versionAt,
} from "./support/ShellVersionBump.mjs";

/**
 * 壳版本号门禁：桌面壳与移动壳的源码有改动，对应的版本号文件就必须跟着抬。
 *
 * 规范（Server/docs/ClientChannel.md）要求原生侧的修复连同版本号一起发，否则修复前装的壳
 * 永远收不到「有新版本」。此前只有人记得，没有机器检查。
 */

const DESKTOP_SRC = "Desktop/src-tauri/src/Main.rs";
const ANDROID_SRC = "Mobile/android/app/src/main/java/Main.kt";
const versions = (map) => (file) => map[file];
const DESKTOP_VERSION = "Desktop/src-tauri/Cargo.toml";
const ANDROID_VERSION = "Mobile/package.json";
const platform = process.env.SHELL_VERSION_PLATFORM;
const selected = SHELLS.filter((shell) => !platform || shell.id === platform);
assert.ok(selected.length, "未知的壳版本检查平台");

test("整次推送和 PR 各用事件基线，缺少指定提交时不缩成最后一次提交", () => {
  const base = "a".repeat(40);
  for (const event of ["push", "pull_request"]) {
    const env = { GITHUB_EVENT_NAME: event, SHELL_VERSION_BASE: base };
    const calls = [];
    assert.deepEqual(
      resolveBaseline(env, (...args) => calls.push(args)),
      { base }
    );
    assert.deepEqual(calls, [["rev-parse", "--verify", base + "^{commit}"]]);
    assert.throws(
      () =>
        resolveBaseline(env, () => {
          throw new Error("浅克隆");
        }),
      /缺少壳版本比较基线/
    );
    assert.throws(() => resolveBaseline({ GITHUB_EVENT_NAME: event }), /没有有效/);
  }
  assert.match(
    resolveBaseline({ GITHUB_EVENT_NAME: "push", SHELL_VERSION_BASE: "0".repeat(40) }).reason,
    /首次推送/
  );
  assert.equal(resolveBaseline({}, () => "known").base, "HEAD^");
  const name = "Desktop/splash/启动页.html";
  assert.deepEqual(
    changedSince(base, (...args) => {
      assert.deepEqual(args.slice(0, 7), [
        "diff",
        "--name-only",
        "--no-renames",
        "-z",
        base,
        "HEAD",
        "--",
      ]);
      for (const shell of SHELLS) {
        assert.ok(args.includes(shell.versionFile));
        for (const prefix of shell.sourcePrefixes) assert.ok(args.includes(prefix));
      }
      return name + "\0" + ANDROID_SRC + "\0";
    }),
    [name, ANDROID_SRC]
  );
  assert.match(
    resolveBaseline({}, () => {
      throw new Error("新仓库");
    }).reason,
    /不可用|没有可用/
  );
});

test("版本必须按数字递增；允许首次创建版本和仅调整清单的其他字段", () => {
  const check = (before, after, files = [ANDROID_SRC]) =>
    shellVersionViolations(
      files,
      () => before,
      () => after
    );
  assert.deepEqual(check("0.9.9", "0.10.0"), []);
  assert.deepEqual(check("0.10.1", "1.0.0"), []);
  assert.equal(check("1.0.0", "0.9.9").length, 1);
  assert.equal(check("0.10.0", "0.9.9", [ANDROID_VERSION]).length, 1);
  assert.equal(check("0.9.0", "0.09.0").length, 1);
  assert.equal(check("0.9.0", "x.10.0").length, 1);
  assert.equal(check(undefined, "0.1.0").length, 1);
  assert.deepEqual(check(null, "0.1.0"), []);
  assert.deepEqual(check("0.1.0", "0.1.0", [ANDROID_VERSION]), []);
  const shell = SHELLS.find((item) => item.id === "android");
  assert.equal(
    versionAt("base", shell, () => ""),
    null
  );
  assert.equal(
    versionAt("base", shell, () => "bad json"),
    undefined
  );
});

test("平台独立检查时只拦住未升版的那个壳", () => {
  for (const shell of SHELLS) {
    const files = [DESKTOP_SRC, ANDROID_SRC];
    const before = () => "1.0.0";
    const after = (file) => (file === shell.versionFile ? "1.0.1" : "1.0.0");
    assert.equal(shellVersionViolations(files, before, after).length, 1);
    assert.deepEqual(shellVersionViolations(files, before, after, [shell]), []);
  }
});

test("编入桌面壳的启动页也要求升壳版本", () => {
  const before = versions({ [DESKTOP_VERSION]: "0.2.3" });
  const files = ["Desktop/splash/index.html"];
  assert.equal(shellVersionViolations(files, before, before).length, 1);
  assert.deepEqual(
    shellVersionViolations(files, before, versions({ [DESKTOP_VERSION]: "0.2.4" })),
    []
  );
});

test("桌面壳源码有改动而版本没抬：报红并指明文件与自动发布后果", () => {
  const problems = shellVersionViolations(
    [DESKTOP_SRC],
    versions({ [DESKTOP_VERSION]: "0.1.3" }),
    versions({ [DESKTOP_VERSION]: "0.1.3" })
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Desktop\/src-tauri\/Cargo\.toml/);
  assert.match(problems[0], /自动构建并发布新安装包/);
});

test("移动壳源码有改动而版本没抬：报红", () => {
  const problems = shellVersionViolations(
    [ANDROID_SRC],
    versions({ [ANDROID_VERSION]: "0.1.3" }),
    versions({ [ANDROID_VERSION]: "0.1.3" })
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Mobile\/package\.json/);
});

test("版本已抬、或改动不在壳源码目录里：通过", () => {
  assert.deepEqual(
    shellVersionViolations(
      [DESKTOP_SRC, ANDROID_SRC],
      versions({ [DESKTOP_VERSION]: "0.1.3", [ANDROID_VERSION]: "0.1.3" }),
      versions({ [DESKTOP_VERSION]: "0.1.4", [ANDROID_VERSION]: "0.2.0" })
    ),
    []
  );
  assert.deepEqual(
    shellVersionViolations(
      ["Desktop/README.md", "Desktop/src-tauri/tests/Smoke.rs", "Client/src/App.tsx"],
      versions({}),
      versions({})
    ),
    []
  );
});

test("只抬了一个壳的版本：另一个壳仍然报红", () => {
  const problems = shellVersionViolations(
    [DESKTOP_SRC, ANDROID_SRC],
    versions({ [DESKTOP_VERSION]: "0.1.3", [ANDROID_VERSION]: "0.1.3" }),
    versions({ [DESKTOP_VERSION]: "0.1.4", [ANDROID_VERSION]: "0.1.3" })
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /移动壳/);
});

test("版本号读不出来时按没抬处理（不放水）", () => {
  const problems = shellVersionViolations(
    [DESKTOP_SRC],
    versions({ [DESKTOP_VERSION]: "0.1.3" }),
    versions({})
  );
  assert.equal(problems.length, 1);
});

test("版本号解析器能读出两个壳当前的版本（防声明形式变了而门禁空转）", () => {
  for (const shell of selected) {
    const found = versionAt("HEAD", shell);
    assert.match(found ?? "", /^\d+\.\d+\.\d+$/, `${shell.versionFile} 解析不到版本号`);
  }
});

test("本次完整变更里的壳源码改动必须伴随版本号抬升", (t) => {
  const baseline = resolveBaseline();
  if (!baseline.base) {
    const reason = `跳过壳版本号门禁：${baseline.reason}`;
    console.log(reason);
    t.skip(reason);
    return;
  }
  const changed = changedSince(baseline.base);
  const problems = shellVersionViolations(
    changed,
    (file) =>
      versionAt(
        baseline.base,
        SHELLS.find((shell) => shell.versionFile === file)
      ),
    (file) =>
      versionAt(
        "HEAD",
        SHELLS.find((shell) => shell.versionFile === file)
      ),
    selected
  );
  assert.deepEqual(problems, []);
});
