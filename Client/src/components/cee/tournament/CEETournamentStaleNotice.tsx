import { RotateCw } from "lucide-react";
import { ConnectionIssue } from "@/components/common/room/ConnectionIssue";
import { Button } from "@/components/ui/Button";
import { CONNECTION_LOST_TEXT } from "@/lib/ConnectionCopy";
import type { ProtocolError } from "@/lib/WebsocketClient";
import { useCEEStore } from "@/stores/UseCEEStore";

/** 正文停在上一份内容时，顶栏说明原因：断线会自己恢复，只有提示；连上却没能重新打开的，给一个重试。 */
export function CEETournamentStaleNotice({
  stale,
  failure,
  onRetry,
}: {
  stale: boolean;
  failure?: ProtocolError | null;
  onRetry?: () => void;
}) {
  const connected = useCEEStore((store) => store.connected);
  // 断着线时重试没有意义，上一次没打开的原因也过时了。
  const failed = stale && connected ? (failure ?? null) : null;
  return (
    <>
      <ConnectionIssue
        text={stale && !connected ? CONNECTION_LOST_TEXT : (failed?.message ?? null)}
      />
      {failed ? (
        <Button variant="outline" size="sm" className="mr-1" onClick={onRetry}>
          <RotateCw aria-hidden="true" />
          重试
        </Button>
      ) : null}
    </>
  );
}
