import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCEEAction } from "@/hooks/UseCEEAction";

/** 准备与取消准备：等待页与原版房的结算页共用。房主没有准备态，不出现这枚按钮。 */
export function CEEReadyButton({ ready }: { ready: boolean }) {
  const { run, pending } = useCEEAction();
  const busy = pending.has("cee.player.ready");
  const Icon = ready ? X : Check;
  return (
    <Button
      variant={ready ? "outline" : "default"}
      size="lg"
      className="min-w-30 gap-2"
      disabled={busy}
      loading={busy}
      onClick={() => void run("cee.player.ready", { ready: !ready })}
      data-agent-control="cee.ready"
    >
      {busy ? null : <Icon className="h-4 w-4" />}
      {ready ? "取消准备" : "准备"}
    </Button>
  );
}
