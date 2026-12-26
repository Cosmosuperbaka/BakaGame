import type { CreditLicenseDocument } from "@/lib/Credits";
import { LicenseReader } from "./LicenseReader";
import { reflowLicenseText } from "./LicenseText";

/**
 * 许可证原文的正文。只在折叠区展开时挂载，因此 `loadLicense` 也只在展开后才会被调用——
 * 关闭折叠即卸载，再次展开会重新走一遍加载（加载器按桶缓存，重复展开不会真的重复下载）。
 *
 * 原文可能很长，交给抽屉内容区统一滚动：这里不套内层滚动区，触屏不会卡在内层；
 * 长行折行显示，窄屏也能完整读到法律文本。
 */
export function DependencyLicense({
  packageName,
  loadLicense,
}: {
  packageName: string;
  loadLicense: (packageName: string) => Promise<CreditLicenseDocument | null>;
}) {
  return (
    <LicenseReader source={packageName} loadLicense={loadLicense}>
      {(document) => <DependencyFiles document={document} />}
    </LicenseReader>
  );
}

function DependencyFiles({ document }: { document: CreditLicenseDocument | null }) {
  const files = document?.files ?? [];
  if (files.length === 0) {
    // 抽屉上方已有项目主页与 npm 页面的跳转按钮，这里不再重复链接，只说明原文缺失。
    // 与同一抽屉里「无子依赖」同一种空状态：虚线凹块居中，而不是一行裸字。
    return (
      <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-center text-xs text-muted-foreground">
        该包未附带许可证原文。
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {files.map((file) => (
        <section key={file.name} className="space-y-1.5">
          <h4 className="font-mono text-xs text-muted-foreground">{file.name}</h4>
          <pre
            data-selectable=""
            className="rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-words"
          >
            {reflowLicenseText(file.text)}
          </pre>
        </section>
      ))}
    </div>
  );
}
