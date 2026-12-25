import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * 同一个滚动容器里轮流显示几页内容（标签页）时，让每一页各自记住滚到了哪里：
 * 切回来停在原处，第一次打开的从头看起。返回的 ref 挂到滚动容器上，由渲染容器的那个组件调用。
 */
export function useScrollMemory<T extends HTMLElement>(page: string): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const scroller = ref.current;
    if (!scroller) return;
    // 旧内容藏起、新内容露出都在这次提交里完成了，这时设的位置不会先闪一下别处。
    scroller.scrollTop = positions.current.get(page) ?? 0;
    const remember = () => positions.current.set(page, scroller.scrollTop);
    scroller.addEventListener("scroll", remember, { passive: true });
    return () => scroller.removeEventListener("scroll", remember);
  }, [page]);
  return ref;
}
