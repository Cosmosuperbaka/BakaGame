import { useEffect, useRef, type PointerEvent, type RefObject } from "react";

const nodesOf = (root: Element, id: string) => {
  const safe = CSS.escape(id);
  return root.querySelectorAll(`[data-entrant="${safe}"], [data-entrants~="${safe}"]`);
};

function applySpotlight(root: Element, id: string | null) {
  for (const node of root.querySelectorAll("[data-lit]")) node.removeAttribute("data-lit");
  if (id) for (const node of nodesOf(root, id)) node.setAttribute("data-lit", "");
}

/**
 * 指着某一方时，同一张图里他出现过的场次与走过的连线一起亮起来（`data-[lit]:` 样式）。
 * 直接改属性：几百张卡片不跟着指针重渲染。把返回值铺在图的容器上，各处标上 `data-entrant` / `data-entrants`。
 * 传 `rootRef` 与 `pinned` 时可锁定一方供触屏或键盘查看，悬停别处临时预览，移开后恢复锁定方。
 */
export function useCEEEntrantSpotlight<T extends HTMLElement>({
  rootRef,
  pinned = null,
}: {
  rootRef?: RefObject<T | null>;
  pinned?: string | null;
} = {}) {
  const lit = useRef<string | null>(null);
  const pinnedRef = useRef<string | null>(pinned);

  useEffect(() => {
    pinnedRef.current = pinned;
    lit.current = pinned;
    if (rootRef?.current) applySpotlight(rootRef.current, pinned);
  }, [rootRef, pinned]);

  const light = (root: T, id: string | null) => {
    if (id === lit.current) return;
    applySpotlight(root, id);
    lit.current = id;
  };
  return {
    onPointerOver: ({ currentTarget, target }: PointerEvent<T>) => {
      const node = (target as Element).closest<HTMLElement>("[data-entrant]");
      light(currentTarget, node?.dataset.entrant ?? pinnedRef.current);
    },
    onPointerLeave: ({ currentTarget }: PointerEvent<T>) => light(currentTarget, pinnedRef.current),
  };
}
