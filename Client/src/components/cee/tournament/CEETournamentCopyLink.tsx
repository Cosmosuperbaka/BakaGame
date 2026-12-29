import { Check, Link2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCopyFeedback } from "@/hooks/UseCopyFeedback";
import { siteOrigin } from "@/lib/SiteOrigin";
import { useCEEStore } from "@/stores/UseCEEStore";

/** 复制站内某一处的链接；窄屏只留图标。 */
export function CEETournamentCopyLink({ path, label }: { path: string; label: string }) {
  const { copied, copy } = useCopyFeedback();
  const share = async () => {
    if (!(await copy(`${siteOrigin()}${path}`)))
      useCEEStore.getState().showToast("复制失败，请重试", "error");
  };
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground max-sm:size-8 max-sm:px-0"
      onClick={() => void share()}
    >
      {copied ? (
        <Check aria-hidden="true" className="text-success" />
      ) : (
        <Link2 aria-hidden="true" />
      )}
      <span aria-live="polite" className="max-sm:sr-only">
        {copied ? "已复制" : label}
      </span>
    </Button>
  );
}
