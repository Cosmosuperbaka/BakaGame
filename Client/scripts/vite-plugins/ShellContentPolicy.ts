import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { minifySync } from "vite";
import { injectThemeRegistry } from "./ThemeRegistry.ts";

// HTML 解析器在计算脚本文本前会统一换行。空格和首尾空行仍是脚本内容的一部分。
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
const hash = (code: string) =>
  `'sha256-${createHash("sha256").update(normalize(code)).digest("base64")}'`;

function* elements(parent: Html.ParentNode): Generator<Html.Element> {
  for (const child of parent.childNodes) {
    if (!("tagName" in child)) continue;
    yield child;
    yield* elements("content" in child ? child.content : child);
  }
}

/** 按解析位置读取原文，不重排标签、转义脚本文本或改动入口的换行。 */
function inspectShell(html: string) {
  const doc = parse(html, {
    sourceCodeLocationInfo: true,
    onParseError: ({ code }) => {
      throw new Error(`静态外壳：入口 HTML 解析失败（${code}）`);
    },
  });
  const nodes = [...elements(doc)];
  const head = nodes.find((node) => node.tagName === "head");
  const headStart = head?.sourceCodeLocation?.startTag;
  if (!headStart || !head?.sourceCodeLocation?.endTag) throw new Error("静态外壳：缺少完整的 head");
  const first = head.childNodes.find((child) => "tagName" in child);
  const charset =
    first?.tagName === "meta" &&
    first.attrs.some(({ name, value }) => name === "charset" && value.toLowerCase() === "utf-8");
  const offset = (charset && first.sourceCodeLocation?.endOffset) || headStart.endOffset;

  // 此时还没有插入 JSON-LD 与清空脚本，入口只应含一份首帧脚本和外部模块。
  let theme: { code: string; start: number; end: number } | undefined;
  for (const node of nodes) {
    if (node.tagName !== "script") continue;
    const { startTag, endTag, attrs } = node.sourceCodeLocation ?? {};
    if (!startTag || !endTag) throw new Error("静态外壳：脚本标签不完整");
    const body = html.slice(startTag.endOffset, endTag.startOffset);
    const tag = html.slice(startTag.startOffset, endTag.endOffset);
    if (node.parentNode === head && tag === `<script id="bakagame-theme">${body}</script>`) {
      if (theme !== undefined) throw new Error("静态外壳：首帧脚本必须且只能出现一次");
      theme = { code: normalize(body), start: startTag.endOffset, end: endTag.startOffset };
      continue;
    }
    const src = attrs?.src;
    const attribute = src && html.slice(src.startOffset, src.endOffset);
    if (body.trim() || !attribute || !/^src\s*=\s*(?:"[^"]+"|'[^']+')$/i.test(attribute)) {
      throw new Error("静态外壳：入口含未登记的内联脚本");
    }
  }
  if (!theme?.code.trim()) throw new Error("静态外壳：缺少首帧脚本");
  return { theme, offset };
}

/** 只从受控源码推导授权，不对构建产物里遇到的任意内联脚本签发许可。 */
export function secureShellTemplates(built: string, source: string, clearCode: string) {
  const { theme } = inspectShell(injectThemeRegistry(source));
  const { theme: actual, offset } = inspectShell(built);
  if (actual.code !== theme.code) throw new Error("静态外壳：首帧脚本与源码不一致");

  // 同一份首帧脚本会出现在每个静态入口。先逐字核对，再只压缩受控源码并为实际输出计算哈希。
  const { code, errors } = minifySync("first-frame.js", theme.code, { module: false });
  if (errors.length || !code.trim() || /<\/script/i.test(code))
    throw new Error("静态外壳：首帧脚本压缩失败");
  const tail = built.slice(offset, actual.start) + code + built.slice(actual.end);

  const withPolicy = (scripts: string[]) => {
    const content = [
      `script-src 'self' ${scripts.map(hash).join(" ")}`,
      "worker-src 'self' blob:",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
    ].join("; ");
    const meta = `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    return `${built.slice(0, offset)}\n    ${meta}${tail}`;
  };
  return { page: withPolicy([code, clearCode]), runtime: withPolicy([code]) };
}
