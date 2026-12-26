// 与静态外壳共用同一份 CSP，不改动参与哈希的主题脚本或清空脚本。
export function injectBridge(html) {
  const policy = /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]+"\s*\/?>/i.exec(
    html
  );
  const start = html.search(/<head\b/i);
  const end = html.search(/<\/head>/i);
  const firstScript = html.search(/<script\b/i);
  if (
    !policy ||
    start < 0 ||
    policy.index <= start ||
    policy.index >= end ||
    (firstScript >= 0 && firstScript < policy.index)
  ) {
    throw new Error("[prepare-web] 入口缺少位于脚本之前的 Content-Security-Policy");
  }
  const offset = policy.index + policy[0].length;
  const tag = '<script src="/baka-bridge.js"></script>';
  if (html.slice(offset).trimStart().startsWith(tag)) return html;
  return html.slice(0, offset) + "\n    " + tag + html.slice(offset);
}
