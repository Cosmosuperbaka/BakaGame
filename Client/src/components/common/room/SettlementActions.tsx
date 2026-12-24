import type { ReactNode } from "react";

/**
 * 结算画面底部的去向：一到两枚按钮等宽并排，「看回放」是次要入口，说明写在按钮下面。
 * 宽屏排成一行、回放在前；窄屏放不下时主操作在上，回放单独落到下面一行。
 */
export function SettlementActions({
  replay,
  note,
  children,
}: {
  replay: ReactNode;
  /** 在等什么；没有按钮可点的人只看到这一句。 */
  note?: string;
  children?: ReactNode;
}) {
  const actions = children ? (
    <div className="flex flex-wrap-reverse justify-center gap-2 max-sm:w-full">
      {replay}
      <div className="grid auto-cols-fr grid-flow-col gap-2 max-sm:w-full max-sm:[&>button]:px-2">
        {children}
      </div>
    </div>
  ) : (
    replay
  );
  return (
    <div className="flex flex-col items-center gap-3">
      {actions}
      {note ? <p className="text-center text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}
