import type { ReactNode } from "react";

/**
 * 结算画面底部的去向：一到两枚按钮等宽并排，说明写在按钮下面。
 */
export function SettlementActions({
  note,
  children,
}: {
  /** 在等什么；没有按钮可点的人只看到这一句。 */
  note?: string;
  children?: ReactNode;
}) {
  if (!children && !note) return null;
  return (
    <div className="flex flex-col items-center gap-3">
      {children ? (
        <div className="grid auto-cols-fr grid-flow-col gap-2 max-sm:w-full max-sm:[&>button]:px-2">
          {children}
        </div>
      ) : null}
      {note ? <p className="text-center text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}
