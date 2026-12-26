import { createHash } from "node:crypto";
import { injectThemeRegistry } from "./ThemeRegistry.ts";

// HTML 解析器在计算脚本文本前会统一换行。空格和首尾空行仍是脚本内容的一部分。
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
const hash = (code: string) =>
  `'sha256-${createHash("sha256").update(normalize(code)).digest("base64")}'`;

/** 只从受控源码推导授权，不对构建产物里遇到的任意内联脚本签发许可。 */
export function secureShellTemplates(built: string, source: string, clearCode: string) {
  const html = normalize(built);
  const theme = normalize(injectThemeRegistry(source)).match(
    /<script id="bakagame-theme">([\s\S]*?)<\/script>/
  );
  if (!theme?.[1] || !html.includes("<head>")) throw new Error("静态外壳：缺少首帧脚本或 head");

  // 此时还没有插入 JSON-LD 与清空脚本，入口只应含一份首帧脚本和外部模块。
  let themeCount = 0;
  for (const [tag, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (tag === theme[0]) themeCount++;
    else if (body.trim() || !/\ssrc\s*=\s*["'][^"']+["']/i.test(attrs)) {
      throw new Error("静态外壳：入口含未登记的内联脚本");
    }
  }
  if (themeCount !== 1) throw new Error("静态外壳：首帧脚本必须且只能出现一次");

  const withPolicy = (scripts: string[]) => {
    const content = [
      `script-src 'self' ${scripts.map(hash).join(" ")}`,
      "worker-src 'self' blob:",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
    ].join("; ");
    const meta = `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    return html.replace(
      /<head>(?:\s*<meta charset="UTF-8"\s*\/?>)?/,
      (head) => `${head}\n    ${meta}`
    );
  };
  return { page: withPolicy([theme[1], clearCode]), runtime: withPolicy([theme[1]]) };
}
