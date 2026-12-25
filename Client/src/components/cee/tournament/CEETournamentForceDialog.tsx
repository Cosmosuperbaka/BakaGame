import { useState } from "react";
import type { CEETournamentLoss } from "@bakagame/shared";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { useLastValue } from "@/hooks/UseLastValue";
import type { OriginPoint } from "@/lib/motion/Origin";
import { lossLines } from "@/lib/tournament/Loss";
import { useCEETournamentScope } from "./CEETournamentScope";

/**
 * 站点管理员强行改动已经定下的赛程：先把会跟着作废的逐条列出来，点头了才真的改。
 * 服务端给了损失清单就打开；没有别的损失也要再问一次，这一步撤不回来。
 */
export function CEETournamentForceDialog({
  loss,
  origin,
  title,
  description,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  loss: CEETournamentLoss | null;
  origin?: OriginPoint | null;
  title: string;
  /** 点名要改的这一处会怎样；清单里不再重复它。 */
  description: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { view } = useCEETournamentScope();
  // 点了头清单就撤下了：等回应的这一段弹窗还开着，操作的人才看得到有没有改成。
  const [sent, setSent] = useState(false);
  if (sent && !busy && loss === null) setSent(false);
  // 点头之后清单先没了，退场时还画着原来那一份。
  const shown = useLastValue(loss);
  const lines = shown ? lossLines(view, shown) : [];
  return (
    <ConfirmDialog
      open={loss !== null || (sent && busy)}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      origin={origin}
      title={title}
      description={
        lines.length
          ? `${description}下面这些也会一起作废，押在这些对局上的预测会退回。`
          : `${description}不影响其他已经定下的对阵与对局。`
      }
      confirmLabel={confirmLabel}
      busy={busy}
      onConfirm={() => {
        setSent(true);
        onConfirm();
      }}
    >
      {lines.length ? (
        <ul
          aria-label="会一起作废的"
          className="scrollbar-hidden max-h-64 divide-y overflow-y-auto rounded-md border text-sm"
        >
          {lines.map(({ key, title: name, status }) => (
            <li key={key} className="flex items-baseline gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 text-pretty">{name}</span>
              {status ? (
                <span className="shrink-0 text-xs text-muted-foreground">{status}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </ConfirmDialog>
  );
}
