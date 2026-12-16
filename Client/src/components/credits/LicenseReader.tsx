import { useEffect, useState, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

/** 包许可与字体许可共用加载和重试流程。切换文件时由调用方按来源重新挂载。 */
type LicenseLoad<T> =
  { status: "loading" } | { status: "ready"; document: T } | { status: "error" };

export function LicenseReader<T>({
  source,
  loadLicense,
  children,
}: {
  source: string;
  loadLicense: (source: string) => Promise<T>;
  children: (document: T) => ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LicenseLoad<T>>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    loadLicense(source)
      .then((document) => {
        if (!cancelled) setLoad({ status: "ready", document });
      })
      .catch(() => {
        if (!cancelled) setLoad({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [source, loadLicense, attempt]);

  const retry = () => {
    setLoad({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  if (load.status === "loading") {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        正在读取许可证原文…
      </p>
    );
  }

  if (load.status === "error") {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-destructive">许可证原文加载失败，请检查网络后重试。</p>
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          <RotateCw aria-hidden="true" />
          重试
        </Button>
      </div>
    );
  }

  return children(load.document);
}
