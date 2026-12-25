import type { ReactNode } from "react";
import "../CEETournament.css";

/**
 * 主页的两栏：左边是正文，右边是要办的事与资料。窄屏排成一列，`before` 在正文前、`after` 在正文后；
 * 右边什么都没有时正文占满。
 */
export function CEETournamentColumns({
  before,
  after,
  children,
}: {
  before?: ReactNode;
  after?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="cee-home grid" data-split={before || after ? "" : undefined}>
      {before}
      <div className="cee-home-main min-w-0 space-y-9">{children}</div>
      {after}
    </div>
  );
}
