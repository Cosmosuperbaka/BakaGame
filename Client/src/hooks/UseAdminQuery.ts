import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { apiErrorMessage } from "@/lib/Api";
import { ensureQuery, readQuery, refreshQuery, subscribeQuery, type Query } from "@/lib/QueryCache";

export interface AdminQuery<T> {
  /** 手上最新的一份；换了参数、新结果还没到时是上一组参数的那份（见 `switching`）。 */
  data: T | null;
  /** 一份数据都没有、正在取：该画骨架的时候。 */
  loading: boolean;
  /** 带着旧数据在后台重取。 */
  refreshing: boolean;
  /** `data` 还是上一组参数的结果：照常显示，但要压暗。 */
  switching: boolean;
  /** 写操作之后还没重取到新的：照着旧内容再改一次会盖掉刚才那次，依赖旧值的操作先禁用。 */
  outdated: boolean;
  /** 当前参数最近一次请求的失败文案；同时有 `data` 就是后台刷新失败。 */
  error: string | null;
  /** `data` 的读取时刻，没有数据时为 0。 */
  updatedAt: number;
  reload: () => void;
}

/**
 * 后台面板的读取，结果在 `lib/QueryCache` 里：先显示手上有的，过期了才在后台重取。
 * 查询取自 `lib/AdminQueries`。面板被藏起来时订阅随副作用停掉，重新显示时再核对一次新旧。
 */
export function useAdminQuery<T>(
  query: Query<T>,
  fallback = "加载失败，请稍后重试"
): AdminQuery<T> {
  const { key } = query;
  const subscribe = useCallback((listener: () => void) => subscribeQuery(key, listener), [key]);
  const snapshot = useSyncExternalStore(subscribe, () => readQuery<T>(key));
  // 取数函数每次渲染都是新的，只有键变了才算换查询。
  const ensure = useEffectEvent(() => ensureQuery(query));
  useEffect(() => {
    void ensure();
  }, [key]);

  // 换筛选、翻页时先留着上一份；同一个键被清空（换了账号）时不留。
  const [held, setHeld] = useState({ key, snapshot });
  if (snapshot.data !== null && held.snapshot !== snapshot) setHeld({ key, snapshot });
  const switching =
    snapshot.data === null &&
    snapshot.error === null &&
    held.key !== key &&
    held.snapshot.data !== null;
  const { data, updatedAt } = switching ? held.snapshot : snapshot;

  return {
    data,
    loading: data === null && snapshot.error === null,
    refreshing: data !== null && (snapshot.fetching || switching),
    switching,
    outdated: snapshot.outdated,
    error: snapshot.error === null ? null : apiErrorMessage(snapshot.error, fallback),
    updatedAt,
    reload: useCallback(() => refreshQuery(key), [key]),
  };
}

/** 缓存里有就给，没有也不为它发请求：导航上的待处理数跟着概览那一份走。 */
export function useCachedQuery<T>({ key }: Query<T>): T | null {
  const subscribe = useCallback((listener: () => void) => subscribeQuery(key, listener), [key]);
  return useSyncExternalStore(subscribe, () => readQuery<T>(key)).data;
}

export type AdminAction = ReturnType<typeof useAdminAction>;

/** 把写操作包成「进行中 / 失败文案」。 */
export function useAdminAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (name: string, action: () => Promise<unknown>, fallback = "操作失败，请稍后重试") => {
      setBusy(name);
      setError(null);
      try {
        await action();
        return true;
      } catch (cause) {
        setError(apiErrorMessage(cause, fallback));
        return false;
      } finally {
        setBusy(null);
      }
    },
    []
  );
  return { busy, error, run, clearError: () => setError(null) };
}
