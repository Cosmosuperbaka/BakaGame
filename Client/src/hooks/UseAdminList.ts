import { useEffect, useState } from "react";
import { useAdminQuery } from "@/hooks/UseAdminQuery";
import { IDLE_SEARCH_MS } from "@/hooks/UseIdleSearch";
import { dropQuery, type Query } from "@/lib/QueryCache";

/** 值稳定 `delay` 毫秒后才跟上：输入框连续敲字时，下游的查询不逐字触发。初值立即生效。 */
export function useDebouncedValue<T>(value: T, delay = IDLE_SEARCH_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(settled, value)) return;
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, settled, delay]);
  return settled;
}

interface Page<T> {
  items: T[];
  total: number;
}

/**
 * 后台分页列表：筛选条件变化时自动回到第一页，翻页只改偏移。
 * 偏移记着自己属于哪组筛选，筛选一变就不再生效，不需要在每个筛选控件里手写「回到第一页」，
 * 也不会有挂载后的计时器把刚翻到的页弹回去。`filters` 里没有值的项请不要放进去（用展开写法省略）。
 */
export function useAdminList<F extends object, T>({
  query: queryOf,
  filters,
  limit,
  fallback,
}: {
  /** `adminQueries` 里那个列表的定义，如 `adminQueries.users`。 */
  query: (input: F & { limit: number; offset: number }) => Query<Page<T>>;
  filters: F;
  limit: number;
  fallback: string;
}) {
  const filterKey = JSON.stringify(filters);
  const [paged, setPaged] = useState<{ filterKey: string; offset: number; emptied?: string }>({
    filterKey,
    offset: 0,
  });
  const offset = paged.filterKey === filterKey ? paged.offset : 0;
  const page = queryOf({ ...filters, limit, offset });
  const query = useAdminQuery(page, fallback);
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  // 处理完最后一页的最后一条，这一页就没了：退到现在的最后一页，不停在空页上。
  if (query.data && !query.switching && offset > 0 && offset >= total)
    setPaged({
      filterKey,
      offset: Math.max(0, Math.ceil(total / limit) - 1) * limit,
      emptied: page.key,
    });
  // 空页不留在缓存里：列表再长回来时，翻到那一页要重新去取，而不是照着旧的空页又退一次。
  const { emptied } = paged;
  useEffect(() => {
    if (emptied) dropQuery(emptied);
  }, [emptied]);
  return {
    query,
    items,
    total,
    /** 标题旁的总数，还没读到时为 null。 */
    count: query.data ? total : null,
    /** 分页器的全部属性，直接展开给 `Pager`。 */
    pager: {
      offset,
      limit,
      total,
      onChange: (next: number) => setPaged({ filterKey, offset: next }),
    },
  };
}
