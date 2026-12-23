import { useCallback } from "react";
import { useSearchParams } from "react-router";
import { useLastValue } from "@/hooks/UseLastValue";
import type { AdminTab } from "@/lib/AdminQueries";

type Filters = Record<string, string>;

/**
 * 从一个后台面板跳到另一个，可以带上那边的筛选。
 * 留下历史，看完能退回来（在导航上切标签用的是替换）；是直接操作，当场就换，不排进过渡更新。
 */
export function useTabJump() {
  const [, setParams] = useSearchParams();
  return useCallback(
    (tab: AdminTab, filters: Filters = {}) => setParams({ tab, ...filters }, { flushSync: true }),
    [setParams]
  );
}

/** 地址里的取值对着选项认：认不出的（手改过、选项已经下线）当作没选。 */
export const knownOption = <T extends string>(
  options: ReadonlyArray<{ value: T }>,
  value: string,
  fallback: T
): T => options.find((option) => option.value === value)?.value ?? fallback;

/**
 * 写在地址栏里的筛选，如 `?tab=feedback&status=resolved`：从别处跳过来、刷新、后退都认它。
 * 别的标签开着时地址里的参数不归自己管：藏起来的面板停在离开时的筛选上，切回来不用重画。缺省值不写进地址。
 * 取值不在这里校验，由面板用 `knownOption` 对着自己的选项认。搜索框里敲的字不放进来，留在面板自己手里。
 */
export function useTabFilters<F extends Filters>(tab: AdminTab, defaults: F) {
  const [params, setParams] = useSearchParams();
  const own = useLastValue(params.get("tab") === tab ? params : null);
  const filters = Object.fromEntries(
    Object.entries(defaults).map(([name, fallback]) => [name, own?.get(name) ?? fallback])
  ) as Record<keyof F, string>;
  const change = (patch: Partial<Record<keyof F, string>>) => {
    const changed = Object.entries({ ...filters, ...patch }).filter(
      ([name, value]) => value !== defaults[name]
    );
    setParams({ tab, ...Object.fromEntries(changed) }, { replace: true, flushSync: true });
  };
  return [filters, change] as const;
}
