import { useRef } from "react";

/**
 * 弹窗由点击状态打开、没有 Radix 的 Trigger 可回时，焦点的去处：
 * 打开时记下焦点所在，关闭时还给它，键盘用户不会掉到页面顶层。两个回调都交给 `DialogContent`。
 *
 * `toWindow`：打开后焦点停在窗口本身，而不是里面第一个控件。以阅读为主的弹窗用它，
 * 免得一打开就弹出第一个图标按钮的悬停说明。
 */
export function useFocusReturn({ toWindow = false }: { toWindow?: boolean } = {}) {
  const origin = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement;
      origin.current = active instanceof HTMLElement ? active : null;
      if (!toWindow || !(event.target instanceof HTMLElement)) return;
      event.preventDefault();
      event.target.focus({ preventScroll: true });
    },
    onCloseAutoFocus: (event: Event) => {
      if (!origin.current?.isConnected) return;
      event.preventDefault();
      origin.current.focus();
    },
  };
}
