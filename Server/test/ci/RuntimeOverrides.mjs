import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";

import {
  checkBunPackages,
  manifestOf,
  overridesDrift,
  overridesOf,
  pin,
} from "../../scripts/ExportNpmLock.mjs";
import { readRepoFile } from "./support/Workflow.mjs";

test("生产锁包含工作区实际运行的 Bun，不连带引入开发工具", () => {
  const server = JSON.parse(readRepoFile("Server", "package.json"));
  const runtime = manifestOf(server, JSON.parse(readRepoFile("package.json")));
  assert.equal(runtime.dependencies.bun, server.devDependencies.bun);
  assert.deepEqual(
    Object.keys(runtime.dependencies).sort(),
    [...Object.keys(server.dependencies), "bun"].sort()
  );
});

test("包装包和原生运行器都要与工作区的版本和摘要一致", () => {
  const cpu = "@oven/bun-linux-x64";
  const version = "1.2.3";
  const workspace = {
    packages: {
      [`bun@${version}`]: { resolution: { integrity: "wrapper" } },
      [`${cpu}@${version}`]: { resolution: { integrity: "runtime" } },
    },
  };
  const wrapper = { version, integrity: "wrapper", optionalDependencies: { [cpu]: version } };
  const native = { version, integrity: "runtime" };
  const check = (owner, platform) =>
    checkBunPackages(
      { packages: { "node_modules/bun": owner, [`node_modules/${cpu}`]: platform } },
      workspace,
      version
    );
  check(wrapper, native);
  assert.throws(() => check({ ...wrapper, optionalDependencies: {} }, native), /平台包/);
  assert.throws(() => check({ ...wrapper, integrity: "changed" }, native), /不一致/);
  assert.throws(
    () => check({ ...wrapper, optionalDependencies: { [cpu]: "*" } }, native),
    /不一致/
  );
  assert.throws(() => check(wrapper, { ...native, integrity: "changed" }), /不一致/);
  assert.throws(() => check(wrapper, { ...native, version: "1.2.2" }), /不一致/);
  assert.throws(() => check(wrapper, undefined), /不一致/);
});

test("运行时锁按完整声明范围核对实装版本，包括零主版本、下界、预发布与别名", () => {
  for (const [range, resolved] of [
    ["^0.34.1", "0.35.5"],
    ["^0.0.3", "0.0.4"],
    ["^4.99.99", "4.6.7"],
    ["~3.27.99", "3.27.0"],
    ["~1.1.3", "1.2.0"],
    ["^2.1.0", "2.2.0-beta.1"],
    ["1.0.1", "1.0.2"],
    ["npm:other@^0.1.0", "0.2.0"],
  ]) {
    assert.throws(() => pin("pkg", range, () => resolved), /与声明区间/);
  }
  for (const [range, resolved] of [
    ["^0.34.1", "0.34.9"],
    ["^1.2.0", "1.3.1"],
    ["~1.1.3", "1.1.3"],
    ["^2.1.0-beta.1", "2.1.0-beta.2"],
    ["1.0.1", "1.0.1"],
  ]) {
    assert.equal(
      pin("pkg", range, () => resolved),
      resolved
    );
  }
  const installed = (name) => (name === "pkg" ? "1.1.5" : "9.0.0");
  assert.equal(pin("pkg", "npm:@scope/other@^1.1.0", installed), "npm:@scope/other@1.1.5");
  assert.throws(() => pin("pkg", "1.x", installed), /形态未支持/);
  assert.throws(() => pin("pkg", "1.2.3-01", installed), /形态未支持/);
  assert.throws(() => pin("pkg", "^1.0.0", () => undefined), /找不到已安装版本/);
});

/**
 * 依赖覆写的两份声明必须一致，用 `node --test` 运行（`test:ci`）。
 *
 * 根 `pnpm-workspace.yaml` 的 `overrides` 只管 CI 那棵树；生产容器入口用 npm 按 `Server/package.json`
 * 安装，锁里装着覆写后的版本而清单没写覆写时，npm 会当成不满足依赖区间，重新解析回覆写前的版本，
 * 为漏洞抬的下限在线上就等于没抬。这里用隔离用例验证选择器翻译与清单一致性，
 * 导出运行时锁时也会在解析依赖前检查清单。
 */

test("Server/package.json 的 npm 覆写与根 pnpm 覆写逐条一致", () => {
  const server = JSON.parse(readRepoFile("Server", "package.json"));
  const workspace = parse(readRepoFile("pnpm-workspace.yaml"));
  assert.equal(overridesDrift(server, workspace.overrides), null);
});

test("pnpm 选择器按同一口径翻译成 npm 覆写", () => {
  const translated = overridesOf(
    {
      plain: ">=1.2.3",
      "ranged@>=2.0.0 <2.4.0": ">=2.4.0 <3",
      "@scope/parent>child": "^4.0.0",
      "@scope/parent": "^1.0.0",
      "parent@1>@scope/child>leaf": "2.0.0",
      direct: "npm:other@1",
    },
    new Set(["direct"])
  );
  assert.deepEqual(translated, {
    plain: ">=1.2.3",
    // 紧跟 `@` 的 `>` 是版本区间的一部分，不是父子分隔。
    "ranged@>=2.0.0 <2.4.0": ">=2.4.0 <3",
    // 同一父键既有子覆写又有自身覆写：自身那条进 `"."`。
    "@scope/parent": { child: "^4.0.0", ".": "^1.0.0" },
    "parent@1": { "@scope/child": { leaf: "2.0.0" } },
  });
});

test("认不出的覆写形态直接失败，不猜 npm 的理解", () => {
  for (const spec of ["-", "link:../x", "file:../x", "$x", ""])
    assert.throws(() => overridesOf({ pkg: spec }, new Set()), /覆写 pkg/);
});
