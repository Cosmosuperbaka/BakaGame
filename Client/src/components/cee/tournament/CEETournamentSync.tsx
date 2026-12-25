import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { SyncSlot } from "@/components/common/SyncSlot";
import { Button } from "@/components/ui/Button";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import type { ProtocolError } from "@/lib/WebsocketClient";
import { CEETournamentEmpty } from "./CEETournamentShell";

/** 赛事或对局还没取到时的占位：连接中、失败可重试；内容不在了就说清楚，并给返回的去处。 */
export function CEETournamentSync({
  error,
  gone,
  goneText,
  connectingText,
  placeholder,
  back,
  onRetry,
}: {
  error: ProtocolError | null;
  gone: boolean;
  /** 看着看着不在了时怎么说；打开时就被拒的，照服务端给的原因说。 */
  goneText: string;
  connectingText: string;
  placeholder?: ReactNode;
  back?: { label: string; to: string };
  onRetry: () => void;
}) {
  const navigate = usePageNavigate();
  if (!gone)
    return (
      <SyncSlot
        failure={error?.message ?? null}
        connectingText={connectingText}
        placeholder={placeholder}
        onRetry={onRetry}
      />
    );
  return (
    <CEETournamentEmpty
      icon={CircleAlert}
      action={
        back ? (
          <Button variant="outline" onClick={() => void navigate(back.to, { replace: true })}>
            {back.label}
          </Button>
        ) : null
      }
    >
      {error?.message ?? goneText}
    </CEETournamentEmpty>
  );
}
