import { useState } from "react";
import { motion } from "framer-motion";
import { ChevronRight, PenLine, Type } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { pressable } from "@/lib/motion/Feedback";
import { createPromiseCache } from "@/lib/PromiseCache";
import { LicenseReader } from "./LicenseReader";
import { reflowLicenseText } from "./LicenseText";

const FONT_LICENSES = [
  {
    family: "霞鹜新致宋 Plus 与新晰黑 Plus",
    title: "IPA 字体许可 1.0",
    note: "含原版字体替换说明",
    source: "/assets/fonts/lxgw-neo/IPA.txt",
    Icon: Type,
  },
  {
    family: "霞鹜文楷与文楷等宽",
    title: "SIL 开放字体许可 1.1",
    note: "含保留字体名与附加授权",
    source: "/assets/fonts/lxgw-wenkai/OFL.txt",
    Icon: PenLine,
  },
] as const;

// 与字体分片使用同一份站内原文。静态托管可能省略 charset，不让浏览器按本地编码猜测。
const documents = createPromiseCache<string, string>(async (source) => {
  const response = await fetch(source);
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
    throw new Error("无法读取字体许可");
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await response.arrayBuffer());
  if (!text.trim()) throw new Error("字体许可为空");
  return text.replaceAll("\r\n", "\n");
});

/** 按原文分段。替换字体用的 CSS 保留缩进，段落与网址可以在窄屏折行。 */
function FontLicenseText({ text }: { text: string }) {
  // OFL 的小标题和各家版权行紧挨正文，先分段，避免重排时和下一句连读。
  const blocks = text
    .trim()
    .replace(/\n(?=Copyright )/g, "\n\n")
    .replace(/^([A-Z][A-Z &]{2,})\n/gm, "$1\n\n")
    .split(/\n{2,}/);
  return (
    <article className="space-y-4 font-sans text-sm leading-relaxed wrap-anywhere">
      {blocks.map((block, index) => {
        if (block.startsWith("@font-face")) {
          return (
            <pre
              key={index}
              className="rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap"
            >
              <code>{block}</code>
            </pre>
          );
        }
        if (
          /^([A-Z][A-Z &]{2,}$|替换为原版字体|IPAフォント|IPA Font License|第\d+条|Article \d+)/.test(
            block
          )
        ) {
          return (
            <h3 key={index} className="border-t pt-4 font-semibold">
              {block}
            </h3>
          );
        }
        // 原文有单独成行的项目网址，保留这些换行，让相邻的两个链接各占一行。
        const paragraph = block.includes("\nhttps://") ? block : reflowLicenseText(block);
        return (
          <p key={index} className="whitespace-pre-wrap">
            {paragraph.split(/(https:\/\/[\w./-]+)/).map((part, i) =>
              part.startsWith("https://") ? (
                <a
                  key={i}
                  href={part}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-primary underline underline-offset-4"
                >
                  {part}
                </a>
              ) : (
                part
              )
            )}
          </p>
        );
      })}
    </article>
  );
}

export function CreditsFontLicenses() {
  const [selected, setSelected] = useState<(typeof FONT_LICENSES)[number] | null>(null);
  return (
    <section aria-labelledby="credits-fonts-heading">
      <h2 id="credits-fonts-heading" className="text-base font-semibold">
        字体许可
      </h2>
      <ul className="mt-3 grid gap-2 md:grid-cols-2">
        {FONT_LICENSES.map((license) => (
          <li key={license.source} className="min-w-0">
            <motion.button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setSelected(license)}
              {...pressable}
              className="group flex h-full w-full cursor-pointer items-center gap-3 rounded-md border bg-card p-3 text-left shadow-2xs transition-colors hover:bg-accent/40"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <license.Icon aria-hidden="true" className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-serif text-sm font-medium">{license.family}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {license.title} · {license.note}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
              />
            </motion.button>
          </li>
        ))}
      </ul>
      <Sheet
        title={selected?.title}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        {selected && (
          <LicenseReader key={selected.source} source={selected.source} loadLicense={documents.get}>
            {(text) => <FontLicenseText text={text} />}
          </LicenseReader>
        )}
      </Sheet>
    </section>
  );
}
