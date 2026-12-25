import { gridColumns } from "@/components/admin/GridColumns";

/** 左侧一列放回合号、栏目名与时间，右侧全部内容从同一条竖线起头。类名与列宽要写在同一个元素上。 */
export const GUTTER = "grid grid-cols-(--narrow) gap-x-3 sm:grid-cols-(--columns)";
export const GUTTER_COLUMNS = gridColumns("2.75rem minmax(0,1fr)", "4.25rem minmax(0,1fr)");
