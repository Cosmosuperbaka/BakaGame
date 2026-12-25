import { useState, type ReactNode } from "react";
import { Download, MonitorSmartphone } from "lucide-react";
import { ClientDownloadDialog } from "@/components/ClientDownloadEntry";
import { Button } from "@/components/ui/Button";
import { useOriginTracker } from "@/hooks/UseOriginTracker";

/**
 * 网页里做不了、要到客户端里做的事：说明写在原处，旁边就是下载入口。
 * 下载走与首页同一个平台选择弹窗，手机上默认停在安卓档，不把人直接带去 Windows 安装包。
 */
export function ClientRequiredHint({ id, children }: { id?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { origin, capture } = useOriginTracker();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <p id={id} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <MonitorSmartphone className="size-3.5 shrink-0" aria-hidden="true" />
        {children}
      </p>
      {/* 手机宽度下说明与按钮放不进一行：按钮换到下一行铺满，不留半截空白 */}
      <Button
        variant="outline"
        size="sm"
        className="w-full sm:w-auto"
        onClick={(event) => {
          capture(event);
          setOpen(true);
        }}
      >
        <Download aria-hidden="true" />
        下载客户端
      </Button>
      <ClientDownloadDialog open={open} onOpenChange={setOpen} origin={origin} />
    </div>
  );
}
