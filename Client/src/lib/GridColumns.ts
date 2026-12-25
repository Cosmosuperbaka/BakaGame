import type { CSSProperties } from "react";

/**
 * 只在一处用的列宽写成变量，由 `grid-cols-(--narrow)` 与 `sm:`、`md:grid-cols-(--columns)` 这几个共用的类去取。
 * 每处的列宽都不一样，逐个写成任意值类，会在所有玩家首屏都要等的那份样式表里各占一条。
 */
export const gridColumns = (narrow: string, columns = narrow) =>
  ({ "--narrow": narrow, "--columns": columns }) as CSSProperties;
