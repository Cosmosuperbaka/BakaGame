import { useEffect, useRef, type RefObject } from "react";

/**
 * 滚到底自动往前翻一页。哨兵放在列表末尾，快进入可视区时就取下一页；
 * `count` 随每翻一页变大（条数或页数），没有列表时给 `null`。
 */
export function useLoadMoreSentinel(
  scrollRef: RefObject<HTMLElement | null>,
  { count, hasMore, onLoadMore }: { count: number | null; hasMore: boolean; onLoadMore: () => void }
) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadMore = useRef(onLoadMore);
  useEffect(() => {
    loadMore.current = onLoadMore;
  });
  // 每拼上一页就重新观察：哨兵翻完一页仍在可视区（列表还没撑满面板）时，观察器的首次回调会接着翻。
  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (count === null || !hasMore || !root || !sentinel) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) loadMore.current();
      },
      { root, rootMargin: "0px 0px 120px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [scrollRef, count, hasMore]);
  return sentinelRef;
}
