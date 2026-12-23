import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { useCopyFeedback } from "@/hooks/UseCopyFeedback";

/** 要拿去别处查的一小段号码（QQ 号、错误编号），后面跟一个复制钮。 */
export function CopyableValue({
  label,
  name = label,
  value,
  shown = value,
}: {
  label: string;
  /** 复制钮上的叫法，缺省与前面的标签相同。 */
  name?: string;
  value: string;
  /** 太长时只露开头，复制的仍是完整的。 */
  shown?: string;
}) {
  const { copied, copy } = useCopyFeedback();
  // 浏览器不给写剪贴板时不摆复制钮，号码本身可以选中。
  const copyable = Boolean(navigator.clipboard);
  return (
    <span className="inline-flex items-center gap-1">
      {label} <span className="font-mono">{shown}</span>
      {copyable ? (
        <Hint label={copied ? "已复制" : `复制${name}`}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-6 text-muted-foreground"
            aria-label={`复制${name}`}
            onClick={() => void copy(value)}
          >
            {copied ? <Check className="size-3.5!" /> : <Copy className="size-3.5!" />}
          </Button>
        </Hint>
      ) : null}
      <span role="status" className="sr-only">
        {copied ? "已复制" : ""}
      </span>
    </span>
  );
}
