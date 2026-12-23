import { useCallback } from "react";
import { useSearchParams } from "react-router";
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

/**
 * 写在地址栏里的筛选，如 `?tab=feedback&status=resolved`：从别处跳过来、刷新、后退都认它。
 * 别的标签开着时地址里的参数不归自己管，一律按缺省值；缺省值不写进地址。
 * 取值不在这里校验，由面板对着自己的选项认。
 */
export function useTabFilters<F extends Filters>(tab: AdminTab, defaults: F) {
  const [params, setParams] = useSearchParams();
  const mine = params.get("tab") === tab;
  const filters = Object.fromEntries(
    Object.entries(defaults).map(([name, fallback]) => [
      name,
      (mine ? params.get(name) : null) ?? fallback,
    ])
  ) as Record<keyof F, string>;
  const change = (patch: Partial<Record<keyof F, string>>) => {
    const changed = Object.entries({ ...filters, ...patch }).filter(
      ([name, value]) => value !== defaults[name]
    );
    setParams({ tab, ...Object.fromEntries(changed) }, { replace: true, flushSync: true });
  };
  return [filters, change] as const;
}
