import assert from "node:assert/strict";
import test from "node:test";
import { injectBridge } from "./bridge-entry.mjs";

const policy = `<meta http-equiv="Content-Security-Policy" content="script-src 'self'" />`;
const theme = '<script id="bakagame-theme">start()</script>';
const page = (head) => `<!doctype html><html><head><meta charset="UTF-8" />${head}</head></html>`;

test("策略先于桥接，桥接先于页面代码，深链也从根目录加载桥接", () => {
  const html = injectBridge(page(policy + theme));
  const bridge = '<script src="/baka-bridge.js"></script>';
  assert.ok(html.indexOf(policy) >= 0);
  assert.ok(html.indexOf(policy) < html.indexOf(bridge));
  assert.ok(html.indexOf(bridge) < html.indexOf(theme));
  assert.equal(injectBridge(html), html);
});

test("策略缺失、位于脚本后或不在 head 时不生成客户端入口", () => {
  for (const html of [page(theme), page(theme + policy), page("") + policy]) {
    assert.throws(() => injectBridge(html), /Content-Security-Policy/);
  }
});
