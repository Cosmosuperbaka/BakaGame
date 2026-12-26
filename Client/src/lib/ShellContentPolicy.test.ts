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

describe("静态外壳的脚本来源", () => {
  it("按浏览器解析后的脚本文本授权，运行时空壳不额外授权清空脚本", () => {
    const crlf = entry.replace(/\r?\n/g, "\r\n");
    const { page, runtime } = secureShellTemplates(crlf, template, clear);
    for (const [html, needsClear] of [
      [page, true],
      [runtime, false],
    ] as const) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const meta = doc.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
      expect(meta).toHaveLength(1);
      expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script"));
      const theme = doc.head.querySelector("script:not([src])")!.textContent!;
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

  it("新增内联脚本、给已登记脚本追加内容或删除脚本均中止构建", () => {
    for (const changed of [
      entry.replace("</head>", "<script>void 0</script></head>"),
      entry.replace("</script>", "\nvoid 0</script>"),
      entry.replace(/<script\b[^>]*>[\s\S]*?<\/script>/, ""),
    ]) {
      expect(() => secureShellTemplates(changed, template, clear)).toThrow(/脚本/);
    }
  });
});
