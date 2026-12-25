import { useCallback, useEffect, useState } from "react";

/**
 * 保活面板里的弹窗：记着打开的是哪一条，面板被藏起来时一并关掉。
 *
 * 弹窗挂在页面顶层，面板藏了它也得走；回来时停在列表上，而不是突然冒出上次没关的弹窗。
 * `key` 要交给弹窗组件：藏起来的面板播不了退场动画，不换一个新的弹窗，重新显示时会闪出正在退场的旧弹窗。
 */
export function usePanelDialog<T>() {
  const [state, setState] = useState<{ value: T | null; key: number }>({ value: null, key: 0 });
  useEffect(
    () => () =>
      setState((current) =>
        current.value === null ? current : { value: null, key: current.key + 1 }
      ),
    []
  );
  const show = useCallback((value: T) => setState((current) => ({ ...current, value })), []);
  const close = useCallback(() => setState((current) => ({ ...current, value: null })), []);
  return { ...state, show, close };
}
