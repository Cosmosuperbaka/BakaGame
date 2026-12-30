import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { secureShellTemplates } from "../../scripts/vite-plugins/ShellContentPolicy";
import { injectThemeRegistry } from "../../scripts/vite-plugins/ThemeRegistry";

const template = readFileSync(path.resolve(import.meta.dirname, "../../index.html"), "utf8");
const entry = injectThemeRegistry(template);
const clear = 'document.getElementById("root").replaceChildren()';
const hash = (code: string) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");

function editedEntry(edit: (doc: Document, theme: HTMLScriptElement) => void) {
  const doc = parse(entry);
  edit(doc, doc.head.querySelector<HTMLScriptElement>("script#bakagame-theme")!);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

describe("静态外壳的脚本来源", () => {
  it("按浏览器解析后的脚本文本授权，运行时空壳不额外授权清空脚本", () => {
    const crlf = entry.replace(/\r?\n/g, "\r\n");
    const { page, runtime } = secureShellTemplates(crlf, template, clear);
    for (const [html, needsClear] of [
      [page, true],
      [runtime, false],
    ] as const) {
      const doc = parse(html);
      const meta = doc.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
      expect(meta).toHaveLength(1);
      expect(meta[0].previousElementSibling).toBe(doc.head.querySelector("meta[charset]"));
      for (const script of doc.scripts) {
        expect(
          meta[0].compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
      }
      const theme = doc.head.querySelector("script#bakagame-theme")!.textContent!;
      const policies = meta[0].getAttribute("content")!.split("; ");
      expect(policies).toContain(
        ["script-src", "'self'", hash(theme), ...(needsClear ? [hash(clear)] : [])].join(" ")
      );
      expect(policies).toEqual(
        expect.arrayContaining([
          "worker-src 'self' blob:",
          "base-uri 'none'",
          "object-src 'none'",
          "frame-src 'none'",
        ])
      );
      expect(policies.join(";")).not.toMatch(/unsafe-|default-src|connect-src|style-src|media-src/);
    }
  });

  it("只插入策略标签并压缩首帧脚本，不改入口其余字节和换行", () => {
    const crlf = entry.replace(/\r?\n/g, "\r\n");
    const { page, runtime } = secureShellTemplates(crlf, template, clear);
    const charset = '<meta charset="UTF-8" />';
    const offset = crlf.indexOf(charset) + charset.length;
    const tag = '<script id="bakagame-theme">';
    const start = crlf.indexOf(tag) + tag.length;
    const end = crlf.indexOf("</script>", start);
    for (const html of [page, runtime]) {
      const head = parse(html).head;
      const content = head
        .querySelector('meta[http-equiv="Content-Security-Policy"]')!
        .getAttribute("content");
      const code = head.querySelector("script#bakagame-theme")!.textContent!;
      expect(code.length).toBeLessThan(end - start);
      expect(html).toBe(
        crlf.slice(0, offset) +
          `\n    <meta http-equiv="Content-Security-Policy" content="${content}" />` +
          crlf.slice(offset, start) +
          code +
          crlf.slice(end)
      );
    }
  });

  it("压缩前就拒绝对首帧脚本的改写，即使只是会被删去的注释", () => {
    const changed = editedEntry((_, theme) => theme.append("\n// altered"));
    expect(() => secureShellTemplates(changed, template, clear)).toThrow(/与源码不一致/);
  });

  it("构建后的外部模块可以移入 head，仍只授权源码里的首帧脚本", () => {
    const built = editedEntry((doc) => {
      const module = doc.querySelector("script[src]")!;
      module.setAttribute("crossorigin", "");
      module.setAttribute("src", "/assets/main.js");
      doc.head.append(module);
    });
    const policy = (html: string) =>
      parse(secureShellTemplates(html, template, clear).runtime)
        .head.querySelector('meta[http-equiv="Content-Security-Policy"]')!
        .getAttribute("content");
    expect(policy(built)).toBe(policy(entry));
  });

  it("缺少显式 head 或者 HTML 不完整时中止构建", () => {
    expect(() =>
      secureShellTemplates("<!doctype html><html><body></body></html>", template, clear)
    ).toThrow(/head/);
    expect(() =>
      secureShellTemplates(entry.slice(0, entry.indexOf('id="bakagame-theme"')), template, clear)
    ).toThrow(/解析失败/);
  });

  it("新增、改写、移走、重复或删除首帧脚本均中止构建", () => {
    for (const changed of [
      editedEntry((doc) => {
        const script = doc.createElement("script");
        script.textContent = "void 0";
        doc.head.append(script);
      }),
      editedEntry((_, theme) => theme.append("\nvoid 0")),
      editedEntry((doc, theme) => doc.body.append(theme)),
      editedEntry((doc, theme) => doc.head.append(theme.cloneNode(true))),
      editedEntry((_, theme) => theme.remove()),
      editedEntry((doc) => doc.querySelector("script[src]")!.append("void 0")),
      editedEntry((doc) => doc.querySelector("script[src]")!.removeAttribute("src")),
    ]) {
      expect(() => secureShellTemplates(changed, template, clear)).toThrow(/脚本/);
    }
  });
});
